from __future__ import annotations

from dataclasses import dataclass
import os
import re
from threading import RLock
from typing import Literal


CookieSource = Literal["none", "runtime", "env"]

_COOKIE_NAME_PATTERN = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")
_ENV_COOKIE_NAME = "BILI_COOKIE"
_MAX_COOKIE_LENGTH = 8192

_lock = RLock()
_runtime_bili_cookie: str | None = None


@dataclass(frozen=True)
class BiliCookieStatus:
    configured: bool
    source: CookieSource


def validate_bili_cookie(cookie: str) -> str:
    normalized = cookie.strip()
    if not normalized:
        raise ValueError("Cookie 不能为空")
    if "\r" in normalized or "\n" in normalized:
        raise ValueError("Cookie 不能包含换行")
    if len(normalized) > _MAX_COOKIE_LENGTH:
        raise ValueError("Cookie 过长")

    parts = [part.strip() for part in normalized.split(";") if part.strip()]
    if not parts:
        raise ValueError("Cookie 格式无效")

    for part in parts:
        name, sep, value = part.partition("=")
        if not sep or not name.strip() or value == "":
            raise ValueError("Cookie 格式无效，请使用 name=value; name2=value2")
        if not _COOKIE_NAME_PATTERN.fullmatch(name.strip()):
            raise ValueError("Cookie 名称格式无效")

    return "; ".join(parts)


def set_runtime_bili_cookie(cookie: str) -> None:
    global _runtime_bili_cookie
    normalized = validate_bili_cookie(cookie)
    with _lock:
        _runtime_bili_cookie = normalized


def clear_runtime_bili_cookie() -> None:
    global _runtime_bili_cookie
    with _lock:
        _runtime_bili_cookie = None


def get_bili_cookie() -> str | None:
    with _lock:
        runtime_cookie = _runtime_bili_cookie
    if runtime_cookie:
        return runtime_cookie

    env_cookie = os.getenv(_ENV_COOKIE_NAME)
    if env_cookie and env_cookie.strip():
        return env_cookie.strip()
    return None


def get_bili_cookie_status() -> BiliCookieStatus:
    with _lock:
        if _runtime_bili_cookie:
            return BiliCookieStatus(configured=True, source="runtime")

    env_cookie = os.getenv(_ENV_COOKIE_NAME)
    if env_cookie and env_cookie.strip():
        return BiliCookieStatus(configured=True, source="env")
    return BiliCookieStatus(configured=False, source="none")
