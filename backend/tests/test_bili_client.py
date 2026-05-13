import pytest

from app.bili_client import parse_bvid


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("BV1xx411c7mD", "BV1xx411c7mD"),
        ("https://www.bilibili.com/video/BV1xx411c7mD", "BV1xx411c7mD"),
        ("https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333", "BV1xx411c7mD"),
    ],
)
def test_parse_bvid(value: str, expected: str) -> None:
    assert parse_bvid(value) == expected


def test_parse_bvid_rejects_invalid_input() -> None:
    with pytest.raises(ValueError):
        parse_bvid("https://example.com/video/123")

