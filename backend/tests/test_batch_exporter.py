import json
from datetime import datetime, timezone
from types import SimpleNamespace

from app.exporter import export_batch_comments_csv, export_batch_comments_json


def _comment() -> SimpleNamespace:
    task = SimpleNamespace(id=9, batch_id=7)
    video = SimpleNamespace(bvid="BV1xx411c7mD", title="title")
    return SimpleNamespace(
        task=task,
        video=video,
        task_id=9,
        rpid=1001,
        oid=2002,
        root=0,
        parent=0,
        message="hello",
        like_count=3,
        reply_count=0,
        ctime=1710000000,
        author_name=None,
        author_mid_hash="abc123",
        created_at=datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc),
    )


def test_export_batch_comments_csv_includes_batch_and_video_fields() -> None:
    csv_text = export_batch_comments_csv([_comment()])

    assert "batch_id,task_id,bvid,title,rpid,oid" in csv_text
    assert "7,9,BV1xx411c7mD,title,1001,2002" in csv_text


def test_export_batch_comments_json_groups_by_task() -> None:
    comment = _comment()
    task = SimpleNamespace(
        id=9,
        batch_id=7,
        status="success",
        fetched_count=1,
        error_message=None,
        video=comment.video,
        comments=[comment],
    )

    payload = json.loads(export_batch_comments_json([task]))

    assert payload[0]["task_id"] == 9
    assert payload[0]["bvid"] == "BV1xx411c7mD"
    assert payload[0]["comments"][0]["message"] == "hello"

