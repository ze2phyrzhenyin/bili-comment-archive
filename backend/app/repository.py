from __future__ import annotations

from hashlib import sha256

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bili_client import VideoInfo
from app.models import Video


def placeholder_aid_for_bvid(bvid: str) -> int:
    digest = sha256(bvid.encode("utf-8")).hexdigest()
    return -(int(digest[:10], 16) % 2_000_000_000 + 1)


def get_or_create_placeholder_video(db: Session, bvid: str) -> Video:
    video = db.scalar(select(Video).where(Video.bvid == bvid))
    if video is not None:
        return video

    video = Video(
        bvid=bvid,
        aid=placeholder_aid_for_bvid(bvid),
        title=bvid,
        owner_name=None,
    )
    db.add(video)
    db.flush()
    return video


def upsert_video_info(db: Session, info: VideoInfo) -> Video:
    video = db.scalar(select(Video).where(Video.bvid == info.bvid))
    if video is None:
        video = Video(
            bvid=info.bvid,
            aid=info.aid,
            title=info.title,
            owner_name=info.owner_name,
        )
        db.add(video)
        db.flush()
        return video

    video.aid = info.aid
    video.title = info.title
    video.owner_name = info.owner_name
    db.flush()
    return video

