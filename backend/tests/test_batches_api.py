from collections.abc import Generator

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.database import Base, get_db
from app.main import app
import app.main as main_module


def test_create_batch_api_dedupes_inputs(monkeypatch, tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    async def noop_run_batch(batch_id: int, *, cookie: str | None = None) -> None:
        return None

    monkeypatch.setattr(main_module, "run_batch", noop_run_batch)
    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/batches",
                json={
                    "name": "测试批次",
                    "video_url_or_bvids": [
                        "BV1xx411c7mD",
                        "https://www.bilibili.com/video/BV1xx411c7mD",
                    ],
                    "max_comments": 20,
                    "sort_mode": "time",
                    "request_interval_seconds": 1,
                    "anonymize_author": True,
                    "batch_interval_seconds": 2,
                    "max_concurrency": 1,
                },
            )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    payload = response.json()
    assert payload["name"] == "测试批次"
    assert payload["total_count"] == 1
    assert len(payload["tasks"]) == 1
    assert payload["tasks"][0]["video"]["bvid"] == "BV1xx411c7mD"
