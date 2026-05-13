import asyncio

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.crawler as crawler
from app.bili_client import BiliComplianceStop, CommentPage, PUBLIC_STOP_MESSAGE
from app.database import Base
from app.models import CrawlTask, Video


def _create_task(TestingSessionLocal: sessionmaker, *, strategy: str) -> int:
    with TestingSessionLocal() as db:
        video = Video(bvid="BV1xx411c7mD", aid=1, title="title")
        db.add(video)
        db.flush()
        task = CrawlTask(
            video_id=video.id,
            max_comments=10,
            sort_mode="time",
            comment_api_strategy=strategy,
            request_interval_seconds=1,
        )
        db.add(task)
        db.commit()
        return task.id


def test_legacy_first_uses_only_legacy_adapter(monkeypatch, tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'strategy.db'}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)
    task_id = _create_task(TestingSessionLocal, strategy="legacy_first")

    class FakeClient:
        wbi_calls = 0
        legacy_calls = 0

        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
            return None

        async def fetch_wbi_main_comments(self, **kwargs: object) -> CommentPage:
            FakeClient.wbi_calls += 1
            raise AssertionError("wbi adapter should not be called")

        async def fetch_legacy_comments(self, **kwargs: object) -> CommentPage:
            FakeClient.legacy_calls += 1
            return CommentPage(replies=[], has_more=False)

    monkeypatch.setattr(crawler, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(crawler, "BiliClient", FakeClient)

    asyncio.run(crawler.run_crawl_task(task_id))

    assert FakeClient.wbi_calls == 0
    assert FakeClient.legacy_calls == 1
    with TestingSessionLocal() as db:
        task = db.get(CrawlTask, task_id)
        assert task is not None
        assert task.status == "success"
        assert task.error_source == "comment_area"


def test_legacy_first_records_legacy_stop_source(monkeypatch, tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'strategy-stop.db'}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)
    task_id = _create_task(TestingSessionLocal, strategy="legacy_first")

    class FakeClient:
        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
            return None

        async def fetch_legacy_comments(self, **kwargs: object) -> CommentPage:
            raise BiliComplianceStop()

    monkeypatch.setattr(crawler, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(crawler, "BiliClient", FakeClient)

    asyncio.run(crawler.run_crawl_task(task_id))

    with TestingSessionLocal() as db:
        task = db.get(CrawlTask, task_id)
        assert task is not None
        assert task.status == "stopped"
        assert task.error_message == PUBLIC_STOP_MESSAGE
        assert task.error_source == "legacy"

