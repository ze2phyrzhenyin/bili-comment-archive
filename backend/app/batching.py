from __future__ import annotations

from dataclasses import dataclass
from collections.abc import Sequence

from app.bili_client import parse_bvid


@dataclass(frozen=True)
class BatchInputError:
    line_number: int
    value: str
    error: str


@dataclass(frozen=True)
class ParsedBatchInputs:
    bvids: list[str]
    errors: list[BatchInputError]
    duplicates: list[str]


def parse_batch_inputs(values: str | Sequence[str]) -> ParsedBatchInputs:
    lines = values.splitlines() if isinstance(values, str) else list(values)
    bvids: list[str] = []
    errors: list[BatchInputError] = []
    duplicates: list[str] = []
    seen: set[str] = set()

    for line_number, raw_value in enumerate(lines, start=1):
        value = raw_value.strip()
        if not value:
            continue
        try:
            bvid = parse_bvid(value)
        except ValueError as exc:
            errors.append(BatchInputError(line_number=line_number, value=value, error=str(exc)))
            continue

        if bvid in seen:
            duplicates.append(bvid)
            continue
        seen.add(bvid)
        bvids.append(bvid)

    return ParsedBatchInputs(bvids=bvids, errors=errors, duplicates=duplicates)

