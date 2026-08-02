from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


SortMode = Literal["time", "hot"]
CommentApiStrategy = Literal["auto", "legacy_first"]
TaskStatus = Literal["pending", "running", "success", "failed", "stopped"]
BatchStatus = TaskStatus
ExportFormat = Literal["csv", "json"]
CookieSource = Literal["none", "runtime", "env"]


class CreateTaskRequest(BaseModel):
    video_url_or_bvid: str = Field(..., min_length=1, max_length=512)
    max_comments: int = Field(default=200, ge=0)
    sort_mode: SortMode = "time"
    comment_api_strategy: CommentApiStrategy = "auto"
    request_interval_seconds: int = Field(default=2, ge=1)
    anonymize_author: bool = True


class CreateBatchRequest(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    video_url_or_bvids: list[str] = Field(..., min_length=1, max_length=100)
    max_comments: int = Field(default=200, ge=0)
    sort_mode: SortMode = "time"
    comment_api_strategy: CommentApiStrategy = "auto"
    request_interval_seconds: int = Field(default=2, ge=1)
    anonymize_author: bool = True
    batch_interval_seconds: int = Field(default=3, ge=2)
    max_concurrency: int = Field(default=1, ge=1, le=2)


class SettingsOut(BaseModel):
    bili_cookie_configured: bool
    bili_cookie_source: CookieSource


class SetBiliCookieRequest(BaseModel):
    cookie: str = Field(..., min_length=1, max_length=8192)


class TestBiliCookieRequest(BaseModel):
    cookie: str | None = Field(default=None, min_length=1, max_length=8192)


class BiliCookieTestOut(BaseModel):
    ok: bool
    message: str
    is_login: bool | None = None


class VideoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    bvid: str
    aid: int
    title: str
    owner_name: str | None = None
    created_at: datetime


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    batch_id: int | None = None
    video_id: int
    status: TaskStatus
    max_comments: int
    fetched_count: int
    error_message: str | None = None
    error_source: str | None = None
    sort_mode: SortMode
    comment_api_strategy: CommentApiStrategy
    request_interval_seconds: int
    anonymize_author: bool
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    video: VideoOut | None = None


class BatchOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    status: BatchStatus
    total_count: int
    success_count: int
    failed_count: int
    stopped_count: int
    batch_interval_seconds: int
    max_concurrency: int
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None


class BatchDetailOut(BatchOut):
    tasks: list[TaskOut] = Field(default_factory=list)


class CommentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    task_id: int
    video_id: int
    rpid: int
    oid: int
    root: int
    parent: int
    message: str
    like_count: int
    reply_count: int
    ctime: int | None = None
    author_name: str | None = None
    author_mid_hash: str | None = None
    created_at: datetime


class CommentPageOut(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[CommentOut]
