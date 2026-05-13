from datetime import datetime, timezone
from types import SimpleNamespace

from app.exporter import export_comments_csv


def test_export_comments_csv() -> None:
    comment = SimpleNamespace(
        rpid=1001,
        oid=2002,
        root=0,
        parent=0,
        message="hello, world",
        like_count=3,
        reply_count=0,
        ctime=1710000000,
        author_name=None,
        author_mid_hash="abc123",
        created_at=datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc),
    )

    csv_text = export_comments_csv([comment])

    assert "rpid,oid,root,parent,message,like_count,reply_count,ctime,author_name,author_mid_hash,created_at" in csv_text
    assert '1001,2002,0,0,"hello, world",3,0,1710000000,,abc123,2024-01-02T03:04:05+00:00' in csv_text

