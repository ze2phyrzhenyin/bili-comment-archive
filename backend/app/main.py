from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

from fastapi import BackgroundTasks, Body, Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.batching import parse_batch_inputs
from app.bili_client import BiliAPIError, BiliClient, BiliComplianceStop, PUBLIC_STOP_MESSAGE, parse_bvid
from app.crawler import refresh_batch_counts, run_batch, run_crawl_task
from app.database import get_db, init_db
from app.exporter import (
    export_batch_comments_csv,
    export_batch_comments_json,
    export_comments_csv,
    export_comments_json,
)
from app.models import Batch, Comment, CrawlTask, Video, utc_now
from app.repository import get_or_create_placeholder_video, upsert_video_info
from app.runtime_settings import (
    clear_runtime_bili_cookie,
    get_bili_cookie,
    get_bili_cookie_status,
    set_runtime_bili_cookie,
    validate_bili_cookie,
)
from app.schemas import (
    BatchDetailOut,
    BatchOut,
    BiliCookieTestOut,
    CommentPageOut,
    CreateBatchRequest,
    CreateTaskRequest,
    ExportFormat,
    SetBiliCookieRequest,
    SettingsOut,
    TaskOut,
    TestBiliCookieRequest,
)


app = FastAPI(title="哔评录（Bili Comment Archive）", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def _settings_response() -> SettingsOut:
    status = get_bili_cookie_status()
    return SettingsOut(bili_cookie_configured=status.configured, bili_cookie_source=status.source)


def _comment_order_by() -> tuple[object, object, object]:
    return (Comment.ctime.is_(None).asc(), Comment.ctime.desc(), Comment.id.desc())


@app.get("/api/settings", response_model=SettingsOut)
def get_settings() -> SettingsOut:
    return _settings_response()


@app.post("/api/settings/bili-cookie", response_model=SettingsOut)
def set_bili_cookie(payload: SetBiliCookieRequest) -> SettingsOut:
    try:
        set_runtime_bili_cookie(payload.cookie)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _settings_response()


@app.delete("/api/settings/bili-cookie", response_model=SettingsOut)
def delete_bili_cookie() -> SettingsOut:
    clear_runtime_bili_cookie()
    return _settings_response()


@app.post("/api/settings/bili-cookie/test", response_model=BiliCookieTestOut)
async def test_bili_cookie(payload: TestBiliCookieRequest | None = Body(default=None)) -> BiliCookieTestOut:
    if payload and payload.cookie is not None:
        try:
            cookie = validate_bili_cookie(payload.cookie)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        cookie = get_bili_cookie()
    if not cookie:
        raise HTTPException(status_code=400, detail="尚未配置 Cookie")

    try:
        async with BiliClient(cookie=cookie) as client:
            status = await client.get_nav_status()
    except BiliComplianceStop as exc:
        raise HTTPException(status_code=503, detail=PUBLIC_STOP_MESSAGE) from exc
    except BiliAPIError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if status.is_login is True:
        message = "Cookie 可访问接口，当前处于登录状态"
    elif status.is_login is False:
        message = "Cookie 可访问接口，但未确认登录状态"
    else:
        message = "Cookie 可访问接口"
    return BiliCookieTestOut(ok=True, message=message, is_login=status.is_login)


@app.post("/api/tasks", response_model=TaskOut)
async def create_task(
    payload: CreateTaskRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> CrawlTask:
    try:
        bvid = parse_bvid(payload.video_url_or_bvid)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    cookie = get_bili_cookie()
    try:
        async with BiliClient(cookie=cookie) as client:
            video_info = await client.get_video_info(bvid)
    except BiliComplianceStop as exc:
        raise HTTPException(status_code=503, detail=PUBLIC_STOP_MESSAGE) from exc
    except BiliAPIError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    video = upsert_video_info(db, video_info)
    db.commit()
    db.refresh(video)

    task = CrawlTask(
        batch_id=None,
        video_id=video.id,
        status="pending",
        max_comments=payload.max_comments,
        sort_mode=payload.sort_mode,
        comment_api_strategy=payload.comment_api_strategy,
        request_interval_seconds=payload.request_interval_seconds,
        anonymize_author=payload.anonymize_author,
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    task.video = video

    background_tasks.add_task(run_crawl_task, task.id, cookie=cookie)
    return task


@app.get("/api/tasks", response_model=list[TaskOut])
def list_tasks(
    batch_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
) -> Sequence[CrawlTask]:
    stmt = (
        select(CrawlTask)
        .options(selectinload(CrawlTask.video))
        .order_by(CrawlTask.created_at.desc(), CrawlTask.id.desc())
    )
    if batch_id is not None:
        stmt = stmt.where(CrawlTask.batch_id == batch_id)
    result = db.execute(stmt)
    return result.scalars().all()


@app.post("/api/batches", response_model=BatchDetailOut)
def create_batch(
    payload: CreateBatchRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> Batch:
    parsed = parse_batch_inputs(payload.video_url_or_bvids)
    if parsed.errors:
        first_error = parsed.errors[0]
        raise HTTPException(
            status_code=400,
            detail=f"第 {first_error.line_number} 行输入无效：{first_error.value}",
        )
    if not parsed.bvids:
        raise HTTPException(status_code=400, detail="请至少输入一个有效的 BV 号或视频 URL")

    name = payload.name.strip() if payload.name and payload.name.strip() else f"批次 {utc_now().strftime('%Y%m%d-%H%M%S')}"
    cookie = get_bili_cookie()
    batch = Batch(
        name=name,
        status="pending",
        total_count=len(parsed.bvids),
        batch_interval_seconds=payload.batch_interval_seconds,
        max_concurrency=min(max(payload.max_concurrency, 1), 2),
    )
    db.add(batch)
    db.flush()

    for bvid in parsed.bvids:
        video = get_or_create_placeholder_video(db, bvid)
        db.add(
            CrawlTask(
                batch_id=batch.id,
                video_id=video.id,
                status="pending",
                max_comments=payload.max_comments,
                sort_mode=payload.sort_mode,
                comment_api_strategy=payload.comment_api_strategy,
                request_interval_seconds=payload.request_interval_seconds,
                anonymize_author=payload.anonymize_author,
            )
        )

    db.commit()
    background_tasks.add_task(run_batch, batch.id, cookie=cookie)
    return _get_batch_or_404(db, batch.id)


@app.get("/api/batches", response_model=list[BatchOut])
def list_batches(db: Session = Depends(get_db)) -> Sequence[Batch]:
    result = db.execute(select(Batch).order_by(Batch.created_at.desc(), Batch.id.desc()))
    return result.scalars().all()


@app.get("/api/batches/{batch_id}", response_model=BatchDetailOut)
def get_batch(batch_id: int, db: Session = Depends(get_db)) -> Batch:
    return _get_batch_or_404(db, batch_id)


@app.post("/api/batches/{batch_id}/stop", response_model=BatchDetailOut)
def stop_batch(batch_id: int, db: Session = Depends(get_db)) -> Batch:
    batch = db.get(Batch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="批次不存在")

    now = utc_now()
    batch.status = "stopped"
    batch.finished_at = now
    tasks = db.scalars(
        select(CrawlTask).where(CrawlTask.batch_id == batch_id, CrawlTask.status.in_(("pending", "running")))
    ).all()
    for task in tasks:
        task.status = "stopped"
        task.error_message = task.error_message or "用户停止批次"
        task.error_source = task.error_source or "batch"
        task.finished_at = task.finished_at or now
    db.commit()
    refresh_batch_counts(db, batch_id, finalize=True)
    return _get_batch_or_404(db, batch_id)


@app.get("/api/batches/{batch_id}/export")
def export_batch_comments(
    batch_id: int,
    format: ExportFormat = Query(default="csv"),
    db: Session = Depends(get_db),
) -> Response:
    batch = _ensure_batch_exists(db, batch_id)
    filename = f"bili_comments_batch_{batch.id}.{format}"

    if format == "json":
        tasks = db.execute(
            select(CrawlTask)
            .where(CrawlTask.batch_id == batch_id)
            .options(selectinload(CrawlTask.video), selectinload(CrawlTask.comments))
            .order_by(CrawlTask.id)
        ).scalars().all()
        content = export_batch_comments_json(tasks)
        return Response(
            content=content,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    comments = db.execute(
        select(Comment)
        .join(CrawlTask, Comment.task_id == CrawlTask.id)
        .where(CrawlTask.batch_id == batch_id)
        .options(selectinload(Comment.task), selectinload(Comment.video))
        .order_by(Comment.task_id, *_comment_order_by())
    ).scalars().all()
    content = export_batch_comments_csv(comments)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/tasks/{task_id}", response_model=TaskOut)
def get_task(task_id: int, db: Session = Depends(get_db)) -> CrawlTask:
    task = db.scalar(
        select(CrawlTask)
        .options(selectinload(CrawlTask.video))
        .where(CrawlTask.id == task_id)
    )
    if task is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task


@app.get("/api/tasks/{task_id}/comments", response_model=CommentPageOut)
def list_comments(
    task_id: int,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=200),
    search: str | None = Query(default=None, max_length=200),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    _ensure_task_exists(db, task_id)
    stmt = select(Comment).where(Comment.task_id == task_id)
    count_stmt = select(func.count()).select_from(Comment).where(Comment.task_id == task_id)

    if search:
        keyword = f"%{search.strip()}%"
        stmt = stmt.where(Comment.message.like(keyword))
        count_stmt = count_stmt.where(Comment.message.like(keyword))

    total = int(db.scalar(count_stmt) or 0)
    items = db.execute(
        stmt.order_by(*_comment_order_by())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).scalars().all()

    return {"total": total, "page": page, "page_size": page_size, "items": items}


@app.get("/api/tasks/{task_id}/export")
def export_task_comments(
    task_id: int,
    format: ExportFormat = Query(default="csv"),
    db: Session = Depends(get_db),
) -> Response:
    task = _ensure_task_exists(db, task_id)
    comments = db.execute(
        select(Comment).where(Comment.task_id == task_id).order_by(*_comment_order_by())
    ).scalars().all()

    filename = f"bili_comments_task_{task.id}.{format}"
    if format == "json":
        content = export_comments_json(comments)
        return Response(
            content=content,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    content = export_comments_csv(comments)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _ensure_task_exists(db: Session, task_id: int) -> CrawlTask:
    task = db.get(CrawlTask, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task


def _ensure_batch_exists(db: Session, batch_id: int) -> Batch:
    batch = db.get(Batch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="批次不存在")
    return batch


def _get_batch_or_404(db: Session, batch_id: int) -> Batch:
    batch = db.scalar(
        select(Batch)
        .options(selectinload(Batch.tasks).selectinload(CrawlTask.video))
        .where(Batch.id == batch_id)
    )
    if batch is None:
        raise HTTPException(status_code=404, detail="批次不存在")
    return batch


def _mount_frontend_if_available() -> None:
    frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if frontend_dist.exists():
        app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")


_mount_frontend_if_available()
