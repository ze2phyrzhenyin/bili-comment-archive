from collections.abc import Generator

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.database import Base, get_db
from app.main import app
from app.models import Comment, CrawlTask, Video


def test_comment_list_and_export_use_sqlite_compatible_null_sorting(tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'comments-api.db'}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    with TestingSessionLocal() as db:
        video = Video(bvid="BV1xx411c7mD", aid=1, title="title")
        db.add(video)
        db.flush()
        task = CrawlTask(video_id=video.id, status="success", max_comments=2, fetched_count=2)
        db.add(task)
        db.flush()
        db.add_all(
            [
                Comment(
                    task_id=task.id,
                    video_id=video.id,
                    rpid=1001,
                    oid=video.aid,
                    root=0,
                    parent=0,
                    message="has time",
                    like_count=0,
                    reply_count=0,
                    ctime=100,
                ),
                Comment(
                    task_id=task.id,
                    video_id=video.id,
                    rpid=1002,
                    oid=video.aid,
                    root=0,
                    parent=0,
                    message="no time",
                    like_count=0,
                    reply_count=0,
                    ctime=None,
                ),
            ]
        )
        db.commit()
        task_id = task.id

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            response = client.get(f"/api/tasks/{task_id}/comments")
            assert response.status_code == 200
            body = response.json()
            assert body["total"] == 2
            assert [item["message"] for item in body["items"]] == ["has time", "no time"]

            response = client.get(f"/api/tasks/{task_id}/export?format=csv")
            assert response.status_code == 200
            assert "has time" in response.text
            assert "no time" in response.text
    finally:
        app.dependency_overrides.clear()
