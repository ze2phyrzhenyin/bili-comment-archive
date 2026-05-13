from app.batching import parse_batch_inputs


def test_parse_batch_inputs_dedupes_and_reports_errors() -> None:
    parsed = parse_batch_inputs(
        "\n".join(
            [
                "BV1xx411c7mD",
                "https://www.bilibili.com/video/BV1xx411c7mD/?share_source=copy_web",
                "not-a-video",
                "BV1yy411c7mD",
            ]
        )
    )

    assert parsed.bvids == ["BV1xx411c7mD", "BV1yy411c7mD"]
    assert parsed.duplicates == ["BV1xx411c7mD"]
    assert len(parsed.errors) == 1
    assert parsed.errors[0].line_number == 3

