from collections.abc import Generator
from pathlib import Path
import os

from sqlalchemy import create_engine
from sqlalchemy import inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


DEFAULT_DB_PATH = Path(__file__).resolve().parents[1] / "bcomment.db"
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DB_PATH}")

connect_args: dict[str, object] = {}
if DATABASE_URL.startswith("sqlite"):
    connect_args["check_same_thread"] = False

engine = create_engine(DATABASE_URL, connect_args=connect_args, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    _run_lightweight_migrations()


def _run_lightweight_migrations() -> None:
    if not DATABASE_URL.startswith("sqlite"):
        return

    inspector = inspect(engine)
    table_names = inspector.get_table_names()
    if "crawl_tasks" not in table_names:
        return

    column_names = {column["name"] for column in inspector.get_columns("crawl_tasks")}
    with engine.begin() as connection:
        if "batch_id" not in column_names:
            connection.execute(text("ALTER TABLE crawl_tasks ADD COLUMN batch_id INTEGER"))
        if "error_source" not in column_names:
            connection.execute(text("ALTER TABLE crawl_tasks ADD COLUMN error_source VARCHAR(64)"))
        if "comment_api_strategy" not in column_names:
            connection.execute(
                text("ALTER TABLE crawl_tasks ADD COLUMN comment_api_strategy VARCHAR(32) NOT NULL DEFAULT 'auto'")
            )
