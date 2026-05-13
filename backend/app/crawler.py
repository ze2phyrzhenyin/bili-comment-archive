from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from hashlib import sha256
import os
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.bili_client import BiliAPIError, BiliClient, BiliComplianceStop, CommentPage, PUBLIC_STOP_MESSAGE
from app.database import SessionLocal
from app.models import Batch, Comment, CrawlTask, Video, utc_now
from app.repository import upsert_video_info


SortMode = Literal["time", "hot"]
TERMINAL_TASK_STATUSES = {"success", "failed", "stopped"}


class CrawlStepError(Exception):
    def __init__(self, source: str, original: Exception) -> None:
        super().__init__(str(original))
        self.source = source
        self.original = original


def _to_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def filter_top_level_comments(replies: Sequence[Mapping[str, Any]] | None) -> list[dict[str, Any]]:
    if not replies:
        return []

    result: list[dict[str, Any]] = []
    for reply in replies:
        if _to_int(reply.get("root")) == 0 and _to_int(reply.get("parent")) == 0:
            item = dict(reply)
            item.pop("replies", None)
            result.append(item)
    return result


def _hash_author_mid(mid: Any) -> str | None:
    if mid is None:
        return None
    value = str(mid).strip()
    if not value:
        return None
    salt = os.getenv("AUTHOR_HASH_SALT", "bcomment-author-hash")
    return sha256(f"{salt}:{value}".encode("utf-8")).hexdigest()


def _extract_comment_values(
    reply: Mapping[str, Any],
    *,
    task_id: int,
    video_id: int,
    anonymize_author: bool,
) -> dict[str, Any] | None:
    rpid = _to_int(reply.get("rpid"), default=0)
    oid = _to_int(reply.get("oid"), default=0)
    if rpid <= 0 or oid <= 0:
        return None

    content = reply.get("content") if isinstance(reply.get("content"), Mapping) else {}
    member = reply.get("member") if isinstance(reply.get("member"), Mapping) else {}
    author_name = None if anonymize_author else member.get("uname")

    return {
        "task_id": task_id,
        "video_id": video_id,
        "rpid": rpid,
        "oid": oid,
        "root": _to_int(reply.get("root")),
        "parent": _to_int(reply.get("parent")),
        "message": str(content.get("message") or ""),
        "like_count": _to_int(reply.get("like")),
        "reply_count": _to_int(reply.get("rcount", reply.get("count"))),
        "ctime": _to_int(reply.get("ctime")) or None,
        "author_name": str(author_name) if author_name else None,
        "author_mid_hash": _hash_author_mid(member.get("mid")),
        "raw_json": None,
    }


def _persist_comments(
    db: Session,
    *,
    task: CrawlTask,
    replies: Sequence[Mapping[str, Any]],
    remaining: int,
) -> int:
    inserted = 0
    for reply in filter_top_level_comments(replies):
        if inserted >= remaining:
            break
        values = _extract_comment_values(
            reply,
            task_id=task.id,
            video_id=task.video_id,
            anonymize_author=task.anonymize_author,
        )
        if values is None:
            continue
        exists = db.scalar(select(Comment.id).where(Comment.rpid == values["rpid"]).limit(1))
        if exists:
            continue
        db.add(Comment(**values))
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            task = db.get(CrawlTask, task.id)
            if task is None:
                return inserted
            continue
        inserted += 1

    if inserted:
        task.fetched_count += inserted
    db.commit()
    return inserted


def _is_unlimited(task: CrawlTask) -> bool:
    return task.max_comments == 0


def _can_fetch_more(task: CrawlTask) -> bool:
    return _is_unlimited(task) or task.fetched_count < task.max_comments


def _remaining_capacity(task: CrawlTask, replies: Sequence[Mapping[str, Any]]) -> int:
    if _is_unlimited(task):
        return len(filter_top_level_comments(replies))
    return max(task.max_comments - task.fetched_count, 0)


async def run_crawl_task(task_id: int, *, resolve_video: bool = False, cookie: str | None = None) -> None:
    db = SessionLocal()
    try:
        task = db.get(CrawlTask, task_id)
        if task is None:
            return
        if task.status in TERMINAL_TASK_STATUSES:
            return

        video = db.get(Video, task.video_id)
        if video is None:
            task.status = "failed"
            task.error_message = "视频记录不存在"
            task.error_source = "video_record"
            task.finished_at = utc_now()
            db.commit()
            return

        if _task_stop_requested(db, task):
            _finish_task(db, task_id, status="stopped", error_message="用户停止批次", error_source="batch")
            return

        task.status = "running"
        task.started_at = utc_now()
        task.error_message = None
        task.error_source = None
        db.commit()

        try:
            client_kwargs = {"cookie": cookie} if cookie is not None else {}
            async with BiliClient(**client_kwargs) as client:
                if resolve_video:
                    try:
                        info = await client.get_video_info(video.bvid)
                    except (BiliComplianceStop, BiliAPIError) as exc:
                        raise CrawlStepError("video_info", exc) from exc
                    video = upsert_video_info(db, info)
                    task.video_id = video.id
                    db.commit()
                    db.refresh(task)
                    db.refresh(video)
                    if _task_stop_requested(db, task):
                        _finish_task(db, task_id, status="stopped", error_message="用户停止批次", error_source="batch")
                        return
                await _crawl_with_adapters(db, client=client, task=task, video=video)
        except CrawlStepError as exc:
            if isinstance(exc.original, BiliComplianceStop):
                _finish_task(db, task_id, status="stopped", error_message=PUBLIC_STOP_MESSAGE, error_source=exc.source)
            elif isinstance(exc.original, BiliAPIError):
                _finish_task(db, task_id, status="failed", error_message=str(exc.original), error_source=exc.source)
            else:
                _finish_task(db, task_id, status="failed", error_message=str(exc.original), error_source=exc.source)
        except Exception as exc:  # noqa: BLE001
            _finish_task(db, task_id, status="failed", error_message=f"任务执行失败：{exc}", error_source="task")
    finally:
        db.close()


async def run_batch(batch_id: int, *, cookie: str | None = None) -> None:
    db = SessionLocal()
    try:
        batch = db.get(Batch, batch_id)
        if batch is None or batch.status in TERMINAL_TASK_STATUSES:
            return

        batch.status = "running"
        batch.started_at = batch.started_at or utc_now()
        batch.finished_at = None
        db.commit()

        task_ids = list(
            db.scalars(
                select(CrawlTask.id)
                .where(CrawlTask.batch_id == batch_id, CrawlTask.status == "pending")
                .order_by(CrawlTask.id)
            )
        )
        interval = batch.batch_interval_seconds
        max_concurrency = min(max(batch.max_concurrency, 1), 2)
    finally:
        db.close()

    if max_concurrency <= 1:
        await _run_batch_serial(batch_id=batch_id, task_ids=task_ids, interval=interval, cookie=cookie)
    else:
        await _run_batch_concurrent(
            batch_id=batch_id,
            task_ids=task_ids,
            interval=interval,
            max_concurrency=max_concurrency,
            cookie=cookie,
        )

    _finalize_batch(batch_id)


async def _run_batch_serial(*, batch_id: int, task_ids: list[int], interval: int, cookie: str | None) -> None:
    for index, task_id in enumerate(task_ids):
        if _batch_stop_requested(batch_id):
            _stop_pending_batch_tasks(batch_id)
            break

        crawl_kwargs = {"cookie": cookie} if cookie is not None else {}
        await run_crawl_task(task_id, resolve_video=True, **crawl_kwargs)
        _refresh_batch_counts_by_id(batch_id)

        if index < len(task_ids) - 1 and not _batch_stop_requested(batch_id):
            await asyncio.sleep(interval)


async def _run_batch_concurrent(
    *,
    batch_id: int,
    task_ids: list[int],
    interval: int,
    max_concurrency: int,
    cookie: str | None,
) -> None:
    queue: asyncio.Queue[int] = asyncio.Queue()
    for task_id in task_ids:
        queue.put_nowait(task_id)

    start_lock = asyncio.Lock()
    last_start_at = 0.0

    async def wait_for_start_slot() -> None:
        nonlocal last_start_at
        async with start_lock:
            loop = asyncio.get_running_loop()
            now = loop.time()
            wait_seconds = max(0.0, last_start_at + interval - now)
            if wait_seconds:
                await asyncio.sleep(wait_seconds)
            last_start_at = loop.time()

    async def worker() -> None:
        while True:
            if _batch_stop_requested(batch_id):
                _stop_pending_batch_tasks(batch_id)
                return
            try:
                task_id = queue.get_nowait()
            except asyncio.QueueEmpty:
                return
            try:
                await wait_for_start_slot()
                if not _batch_stop_requested(batch_id):
                    crawl_kwargs = {"cookie": cookie} if cookie is not None else {}
                    await run_crawl_task(task_id, resolve_video=True, **crawl_kwargs)
                _refresh_batch_counts_by_id(batch_id)
            finally:
                queue.task_done()

    workers = [asyncio.create_task(worker()) for _ in range(min(max_concurrency, len(task_ids)))]
    if workers:
        await asyncio.gather(*workers)


async def _crawl_with_adapters(db: Session, *, client: BiliClient, task: CrawlTask, video: Video) -> None:
    if task.comment_api_strategy == "legacy_first":
        await _crawl_legacy(db, client=client, task=task, video=video)
        return

    try:
        await _crawl_wbi(db, client=client, task=task, video=video)
    except CrawlStepError as first_error:
        if isinstance(first_error.original, BiliComplianceStop):
            raise
        if task.fetched_count > 0:
            raise
        try:
            await _crawl_legacy(db, client=client, task=task, video=video)
        except CrawlStepError as second_error:
            if isinstance(second_error.original, BiliComplianceStop):
                raise
            combined = BiliAPIError(f"{first_error.original}；旧翻页接口也不可用：{second_error.original}")
            raise CrawlStepError(second_error.source, combined) from second_error


async def _crawl_wbi(db: Session, *, client: BiliClient, task: CrawlTask, video: Video) -> None:
    next_offset: str | None = None
    saw_any_reply = False

    while _can_fetch_more(task):
        if _task_stop_requested(db, task):
            _finish_task(db, task.id, status="stopped", error_message="用户停止批次", error_source="batch")
            return

        try:
            page = await client.fetch_wbi_main_comments(
                aid=video.aid,
                bvid=video.bvid,
                sort_mode=task.sort_mode,  # type: ignore[arg-type]
                pagination_str=next_offset,
            )
        except (BiliComplianceStop, BiliAPIError) as exc:
            raise CrawlStepError("wbi_main", exc) from exc
        if _task_stop_requested(db, task):
            _finish_task(db, task.id, status="stopped", error_message="用户停止批次", error_source="batch")
            return
        saw_any_reply = saw_any_reply or bool(page.replies)
        _store_page(db, task=task, page=page)

        if not _can_fetch_more(task) or not page.has_more:
            break
        next_offset = page.next_offset
        await asyncio.sleep(task.request_interval_seconds)

    info = "评论区为空或已关闭" if task.fetched_count == 0 and not saw_any_reply else None
    _finish_task(db, task.id, status="success", error_message=info, error_source="comment_area" if info else None)


async def _crawl_legacy(db: Session, *, client: BiliClient, task: CrawlTask, video: Video) -> None:
    page_number = 1
    saw_any_reply = False

    while _can_fetch_more(task):
        if _task_stop_requested(db, task):
            _finish_task(db, task.id, status="stopped", error_message="用户停止批次", error_source="batch")
            return

        try:
            page = await client.fetch_legacy_comments(
                aid=video.aid,
                bvid=video.bvid,
                sort_mode=task.sort_mode,  # type: ignore[arg-type]
                page=page_number,
            )
        except (BiliComplianceStop, BiliAPIError) as exc:
            raise CrawlStepError("legacy", exc) from exc
        if _task_stop_requested(db, task):
            _finish_task(db, task.id, status="stopped", error_message="用户停止批次", error_source="batch")
            return
        saw_any_reply = saw_any_reply or bool(page.replies)
        _store_page(db, task=task, page=page)

        if not _can_fetch_more(task) or not page.has_more:
            break
        page_number += 1
        await asyncio.sleep(task.request_interval_seconds)

    info = "评论区为空或已关闭" if task.fetched_count == 0 and not saw_any_reply else None
    _finish_task(db, task.id, status="success", error_message=info, error_source="comment_area" if info else None)


def _store_page(db: Session, *, task: CrawlTask, page: CommentPage) -> None:
    remaining = _remaining_capacity(task, page.replies)
    if remaining <= 0:
        return
    _persist_comments(db, task=task, replies=page.replies, remaining=remaining)
    db.refresh(task)


def _finish_task(
    db: Session,
    task_id: int,
    *,
    status: str,
    error_message: str | None,
    error_source: str | None,
) -> None:
    task = db.get(CrawlTask, task_id)
    if task is None:
        return
    task.status = status
    task.error_message = error_message or task.error_message
    task.error_source = error_source
    task.finished_at = utc_now()
    db.commit()


def _task_stop_requested(db: Session, task: CrawlTask) -> bool:
    db.refresh(task)
    if task.status == "stopped":
        return True
    if task.batch_id is None:
        return False

    batch = db.get(Batch, task.batch_id)
    return bool(batch and batch.status == "stopped")


def _batch_stop_requested(batch_id: int) -> bool:
    db = SessionLocal()
    try:
        batch = db.get(Batch, batch_id)
        return bool(batch and batch.status == "stopped")
    finally:
        db.close()


def _stop_pending_batch_tasks(batch_id: int) -> None:
    db = SessionLocal()
    try:
        now = utc_now()
        tasks = db.scalars(
            select(CrawlTask).where(CrawlTask.batch_id == batch_id, CrawlTask.status.in_(("pending", "running")))
        ).all()
        for task in tasks:
            task.status = "stopped"
            task.error_message = task.error_message or "用户停止批次"
            task.error_source = task.error_source or "batch"
            task.finished_at = task.finished_at or now
        db.commit()
        refresh_batch_counts(db, batch_id)
    finally:
        db.close()


def refresh_batch_counts(db: Session, batch_id: int, *, finalize: bool = False) -> None:
    batch = db.get(Batch, batch_id)
    if batch is None:
        return

    rows = db.execute(
        select(CrawlTask.status, func.count())
        .where(CrawlTask.batch_id == batch_id)
        .group_by(CrawlTask.status)
    ).all()
    counts = {str(status): int(count) for status, count in rows}
    batch.success_count = counts.get("success", 0)
    batch.failed_count = counts.get("failed", 0)
    batch.stopped_count = counts.get("stopped", 0)

    pending_count = counts.get("pending", 0)
    running_count = counts.get("running", 0)
    finished_count = batch.success_count + batch.failed_count + batch.stopped_count

    if finalize or finished_count >= batch.total_count:
        batch.finished_at = batch.finished_at or utc_now()
        if batch.stopped_count:
            batch.status = "stopped"
        elif batch.failed_count:
            batch.status = "failed"
        else:
            batch.status = "success"
    elif batch.status != "stopped":
        batch.status = "running" if running_count or pending_count else "pending"
    db.commit()


def _refresh_batch_counts_by_id(batch_id: int) -> None:
    db = SessionLocal()
    try:
        refresh_batch_counts(db, batch_id)
    finally:
        db.close()


def _finalize_batch(batch_id: int) -> None:
    db = SessionLocal()
    try:
        refresh_batch_counts(db, batch_id, finalize=True)
    finally:
        db.close()
