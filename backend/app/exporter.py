from __future__ import annotations

import csv
import io
import json
from typing import Any, Iterable


EXPORT_FIELDS = [
    "rpid",
    "oid",
    "root",
    "parent",
    "message",
    "like_count",
    "reply_count",
    "ctime",
    "author_name",
    "author_mid_hash",
    "created_at",
]

BATCH_EXPORT_FIELDS = [
    "batch_id",
    "task_id",
    "bvid",
    "title",
    *EXPORT_FIELDS,
]


def _serialize_value(value: Any) -> Any:
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def comment_to_export_dict(comment: Any) -> dict[str, Any]:
    return {field: _serialize_value(getattr(comment, field, None)) for field in EXPORT_FIELDS}


def batch_comment_to_export_dict(comment: Any) -> dict[str, Any]:
    task = getattr(comment, "task", None)
    video = getattr(comment, "video", None)
    payload = {
        "batch_id": getattr(task, "batch_id", None),
        "task_id": getattr(comment, "task_id", None),
        "bvid": getattr(video, "bvid", None),
        "title": getattr(video, "title", None),
    }
    payload.update(comment_to_export_dict(comment))
    return payload


def export_comments_csv(comments: Iterable[Any]) -> str:
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=EXPORT_FIELDS)
    writer.writeheader()
    for comment in comments:
        writer.writerow(comment_to_export_dict(comment))
    return output.getvalue()


def export_comments_json(comments: Iterable[Any]) -> str:
    payload = [comment_to_export_dict(comment) for comment in comments]
    return json.dumps(payload, ensure_ascii=False, indent=2)


def export_batch_comments_csv(comments: Iterable[Any]) -> str:
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=BATCH_EXPORT_FIELDS)
    writer.writeheader()
    for comment in comments:
        writer.writerow(batch_comment_to_export_dict(comment))
    return output.getvalue()


def export_batch_comments_json(tasks: Iterable[Any]) -> str:
    payload = []
    for task in tasks:
        video = getattr(task, "video", None)
        payload.append(
            {
                "task_id": getattr(task, "id", None),
                "batch_id": getattr(task, "batch_id", None),
                "status": getattr(task, "status", None),
                "comment_api_strategy": getattr(task, "comment_api_strategy", None),
                "fetched_count": getattr(task, "fetched_count", None),
                "error_message": getattr(task, "error_message", None),
                "error_source": getattr(task, "error_source", None),
                "bvid": getattr(video, "bvid", None),
                "title": getattr(video, "title", None),
                "comments": [comment_to_export_dict(comment) for comment in getattr(task, "comments", [])],
            }
        )
    return json.dumps(payload, ensure_ascii=False, indent=2)
