import asyncio

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.crawler as crawler
from app.database import Base
from app.models import Batch, CrawlTask, Video, utc_now


def test_run_batch_serial_updates_counts(monkeypatch, tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'queue.db'}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)

    with TestingSessionLocal() as db:
        batch = Batch(name="串行测试", status="pending", total_count=2, batch_interval_seconds=2, max_concurrency=1)
        video_1 = Video(bvid="BV1xx411c7mD", aid=1, title="one")
        video_2 = Video(bvid="BV1yy411c7mD", aid=2, title="two")
        db.add_all([batch, video_1, video_2])
        db.flush()
        task_1 = CrawlTask(batch_id=batch.id, video_id=video_1.id, max_comments=10)
        task_2 = CrawlTask(batch_id=batch.id, video_id=video_2.id, max_comments=10)
        db.add_all([task_1, task_2])
        db.commit()
        batch_id = batch.id
        task_ids = [task_1.id, task_2.id]

    order: list[int | str] = []

    async def fake_run_crawl_task(task_id: int, *, resolve_video: bool = False) -> None:
        order.append(task_id)
        with TestingSessionLocal() as db:
            task = db.get(CrawlTask, task_id)
            assert task is not None
            task.status = "success"
            task.fetched_count = 1
            task.started_at = utc_now()
            task.finished_at = utc_now()
            db.commit()

    async def fake_sleep(seconds: int) -> None:
        order.append(f"sleep:{seconds}")

    monkeypatch.setattr(crawler, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(crawler, "run_crawl_task", fake_run_crawl_task)
    monkeypatch.setattr(crawler.asyncio, "sleep", fake_sleep)

    asyncio.run(crawler.run_batch(batch_id))

    assert order == [task_ids[0], "sleep:2", task_ids[1]]
    with TestingSessionLocal() as db:
        batch = db.get(Batch, batch_id)
        assert batch is not None
        assert batch.status == "success"
        assert batch.success_count == 2
        assert batch.failed_count == 0
        assert batch.stopped_count == 0

