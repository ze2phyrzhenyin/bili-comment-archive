from collections.abc import Generator

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.bili_client import NavStatus, VideoInfo
from app.database import Base, get_db
from app.main import app
from app.runtime_settings import clear_runtime_bili_cookie
import app.main as main_module


def test_settings_cookie_lifecycle_does_not_return_secret(monkeypatch) -> None:
    monkeypatch.delenv("BILI_COOKIE", raising=False)
    clear_runtime_bili_cookie()
    cookie = "SESSDATA=runtime-secret; bili_jct=csrf"

    try:
        with TestClient(app) as client:
            response = client.get("/api/settings")
            assert response.status_code == 200
            assert response.json() == {"bili_cookie_configured": False, "bili_cookie_source": "none"}

            response = client.post("/api/settings/bili-cookie", json={"cookie": cookie})
            assert response.status_code == 200
            assert response.json() == {"bili_cookie_configured": True, "bili_cookie_source": "runtime"}
            assert "runtime-secret" not in response.text

            response = client.delete("/api/settings/bili-cookie")
            assert response.status_code == 200
            assert response.json() == {"bili_cookie_configured": False, "bili_cookie_source": "none"}
    finally:
        clear_runtime_bili_cookie()


def test_settings_reports_env_cookie(monkeypatch) -> None:
    clear_runtime_bili_cookie()
    monkeypatch.setenv("BILI_COOKIE", "SESSDATA=env-secret")

    try:
        with TestClient(app) as client:
            response = client.get("/api/settings")
            assert response.status_code == 200
            assert response.json() == {"bili_cookie_configured": True, "bili_cookie_source": "env"}
            assert "env-secret" not in response.text
    finally:
        clear_runtime_bili_cookie()


def test_settings_rejects_cookie_with_newline(monkeypatch) -> None:
    monkeypatch.delenv("BILI_COOKIE", raising=False)
    clear_runtime_bili_cookie()

    try:
        with TestClient(app) as client:
            response = client.post("/api/settings/bili-cookie", json={"cookie": "SESSDATA=abc\nbili_jct=def"})
            assert response.status_code == 400
    finally:
        clear_runtime_bili_cookie()


def test_candidate_cookie_test_does_not_persist(monkeypatch) -> None:
    monkeypatch.delenv("BILI_COOKIE", raising=False)
    clear_runtime_bili_cookie()
    seen_cookies: list[str | None] = []

    class FakeBiliClient:
        def __init__(self, cookie: str | None = None) -> None:
            seen_cookies.append(cookie)

        async def __aenter__(self) -> "FakeBiliClient":
            return self

        async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
            return None

        async def get_nav_status(self) -> NavStatus:
            return NavStatus(is_login=True, uname="tester")

    monkeypatch.setattr(main_module, "BiliClient", FakeBiliClient)

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/settings/bili-cookie/test",
                json={"cookie": "SESSDATA=candidate; bili_jct=csrf; DedeUserID=123"},
            )
            assert response.status_code == 200
            assert response.json() == {
                "ok": True,
                "message": "Cookie 可访问接口，当前处于登录状态",
                "is_login": True,
            }

            response = client.get("/api/settings")
            assert response.status_code == 200
            assert response.json() == {"bili_cookie_configured": False, "bili_cookie_source": "none"}
    finally:
        clear_runtime_bili_cookie()

    assert seen_cookies == ["SESSDATA=candidate; bili_jct=csrf; DedeUserID=123"]


def test_create_task_uses_runtime_cookie_snapshot(monkeypatch, tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'settings-task.db'}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)
    clear_runtime_bili_cookie()
    monkeypatch.delenv("BILI_COOKIE", raising=False)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    seen_client_cookies: list[str | None] = []
    seen_task_cookies: list[str | None] = []

    class FakeBiliClient:
        def __init__(self, cookie: str | None = None) -> None:
            seen_client_cookies.append(cookie)

        async def __aenter__(self) -> "FakeBiliClient":
            return self

        async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
            return None

        async def get_video_info(self, bvid: str) -> VideoInfo:
            return VideoInfo(bvid=bvid, aid=1, title="title", owner_name="owner")

    async def fake_run_crawl_task(task_id: int, *, resolve_video: bool = False, cookie: str | None = None) -> None:
        seen_task_cookies.append(cookie)

    monkeypatch.setattr(main_module, "BiliClient", FakeBiliClient)
    monkeypatch.setattr(main_module, "run_crawl_task", fake_run_crawl_task)
    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(app) as client:
            response = client.post("/api/settings/bili-cookie", json={"cookie": "SESSDATA=runtime; bili_jct=csrf"})
            assert response.status_code == 200

            response = client.post(
                "/api/tasks",
                json={
                    "video_url_or_bvid": "BV1xx411c7mD",
                    "max_comments": 20,
                    "sort_mode": "time",
                    "request_interval_seconds": 1,
                    "anonymize_author": True,
                },
            )
            assert response.status_code == 200
    finally:
        app.dependency_overrides.clear()
        clear_runtime_bili_cookie()

    assert seen_client_cookies == ["SESSDATA=runtime; bili_jct=csrf"]
    assert seen_task_cookies == ["SESSDATA=runtime; bili_jct=csrf"]
