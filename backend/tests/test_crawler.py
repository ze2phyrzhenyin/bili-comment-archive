from app.crawler import filter_top_level_comments


def test_filter_top_level_comments_keeps_only_root_parent_zero() -> None:
    replies = [
        {"rpid": 1, "root": 0, "parent": 0, "message": "top", "replies": [{"rpid": 11}]},
        {"rpid": 2, "root": 1, "parent": 0, "message": "nested root"},
        {"rpid": 3, "root": 0, "parent": 1, "message": "nested parent"},
    ]

    result = filter_top_level_comments(replies)

    assert [item["rpid"] for item in result] == [1]
    assert "replies" not in result[0]


def test_filter_top_level_comments_handles_empty_input() -> None:
    assert filter_top_level_comments([]) == []
    assert filter_top_level_comments(None) == []

