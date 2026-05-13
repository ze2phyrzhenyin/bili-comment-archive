from __future__ import annotations

from dataclasses import dataclass
import asyncio
import json
import os
import re
from typing import Any, Literal

import httpx


PUBLIC_STOP_MESSAGE = "需要合法授权或接口不可用"
NAV_URL = "https://api.bilibili.com/x/web-interface/nav"
VIEW_URL = "https://api.bilibili.com/x/web-interface/view"
WBI_MAIN_REPLY_URL = "https://api.bilibili.com/x/v2/reply/wbi/main"
LEGACY_REPLY_URL = "https://api.bilibili.com/x/v2/reply"

BV_PATTERN = re.compile(r"(BV[0-9A-Za-z]{10})")
NETWORK_MAX_ATTEMPTS = 3


class BiliClientError(Exception):
    pass


class BiliComplianceStop(BiliClientError):
    def __init__(self, message: str = PUBLIC_STOP_MESSAGE) -> None:
        super().__init__(message)


class BiliAPIError(BiliClientError):
    pass


@dataclass(frozen=True)
class VideoInfo:
    bvid: str
    aid: int
    title: str
    owner_name: str | None


@dataclass(frozen=True)
class CommentPage:
    replies: list[dict[str, Any]]
    has_more: bool
    next_offset: str | None = None


@dataclass(frozen=True)
class NavStatus:
    is_login: bool | None
    uname: str | None


def parse_bvid(value: str) -> str:
    match = BV_PATTERN.search(value.strip())
    if not match:
        raise ValueError("请输入有效的 B 站视频 URL 或 BV 号")
    return match.group(1)


def video_referer(bvid: str) -> str:
    return f"https://www.bilibili.com/video/{bvid}"


def _text_contains_stop_signal(text: str) -> bool:
    lowered = text.lower()
    keywords = (
        "v_voucher",
        "captcha",
        "risk",
        "403",
        "-403",
        "验证码",
        "风控",
        "账号异常",
        "访问异常",
        "鉴权",
        "权限",
        "请先登录",
        "需要登录",
        "尚未登录",
        "登录后",
        "请求被拦截",
        "访问被拒绝",
        "频繁",
    )
    return any(keyword in lowered for keyword in keywords)


def _payload_has_voucher(payload: Any) -> bool:
    if isinstance(payload, dict):
        return any(key == "v_voucher" or _payload_has_voucher(value) for key, value in payload.items())
    if isinstance(payload, list):
        return any(_payload_has_voucher(item) for item in payload)
    return False


def _raise_for_bili_payload(payload: dict[str, Any]) -> None:
    code = payload.get("code")
    message = str(payload.get("message") or payload.get("msg") or "")
    stop_codes = {-403, -401, -352, -101, -412, -509}

    if code in stop_codes or _payload_has_voucher(payload) or _text_contains_stop_signal(message):
        raise BiliComplianceStop()

    if code not in (0, None):
        raise BiliAPIError(f"B站接口返回错误：{message or code}")


class BiliClient:
    def __init__(self, cookie: str | None = None) -> None:
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            "Accept": "application/json, text/plain, */*",
        }
        cookie_header = cookie if cookie is not None else os.getenv("BILI_COOKIE")
        if cookie_header:
            headers["Cookie"] = cookie_header
        self._client = httpx.AsyncClient(headers=headers, timeout=15.0)

    async def __aenter__(self) -> "BiliClient":
        return self

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _get_json(
        self,
        url: str,
        *,
        params: dict[str, Any],
        referer: str,
    ) -> dict[str, Any]:
        last_error: Exception | None = None
        headers = {"Referer": referer}

        for attempt in range(1, NETWORK_MAX_ATTEMPTS + 1):
            try:
                response = await self._client.get(url, params=params, headers=headers)
            except (httpx.TimeoutException, httpx.NetworkError, httpx.TransportError) as exc:
                last_error = exc
                if attempt >= NETWORK_MAX_ATTEMPTS:
                    break
                await asyncio.sleep(2 ** (attempt - 1))
                continue

            if response.status_code in {403, 412, 429}:
                raise BiliComplianceStop()
            if response.status_code >= 500:
                last_error = BiliAPIError(f"B站接口暂时不可用：HTTP {response.status_code}")
                if attempt >= NETWORK_MAX_ATTEMPTS:
                    break
                await asyncio.sleep(2 ** (attempt - 1))
                continue
            if response.status_code >= 400:
                raise BiliAPIError(f"B站接口返回 HTTP {response.status_code}")

            try:
                payload = response.json()
            except json.JSONDecodeError as exc:
                raise BiliAPIError("B站接口返回了非 JSON 数据") from exc

            if not isinstance(payload, dict):
                raise BiliAPIError("B站接口返回格式异常")
            _raise_for_bili_payload(payload)
            return payload

        raise BiliAPIError(f"网络请求失败，已重试 {NETWORK_MAX_ATTEMPTS} 次") from last_error

    async def get_video_info(self, bvid: str) -> VideoInfo:
        payload = await self._get_json(
            VIEW_URL,
            params={"bvid": bvid},
            referer=video_referer(bvid),
        )
        data = payload.get("data")
        if not isinstance(data, dict):
            raise BiliAPIError("视频不存在或无法访问")

        aid = data.get("aid")
        title = data.get("title")
        if not aid or not title:
            raise BiliAPIError("视频不存在或无法访问")

        owner = data.get("owner")
        owner_name = owner.get("name") if isinstance(owner, dict) else None
        return VideoInfo(bvid=bvid, aid=int(aid), title=str(title), owner_name=owner_name)

    async def get_nav_status(self) -> NavStatus:
        payload = await self._get_json(NAV_URL, params={}, referer="https://www.bilibili.com/")
        data = payload.get("data")
        if not isinstance(data, dict):
            raise BiliAPIError("账号状态接口返回格式异常")

        is_login_raw = data.get("isLogin")
        is_login = bool(is_login_raw) if is_login_raw is not None else None
        uname = data.get("uname")
        return NavStatus(is_login=is_login, uname=str(uname) if uname else None)

    async def fetch_wbi_main_comments(
        self,
        *,
        aid: int,
        bvid: str,
        sort_mode: Literal["time", "hot"],
        pagination_str: str | None,
    ) -> CommentPage:
        params: dict[str, Any] = {
            "oid": aid,
            "type": 1,
            "mode": 2 if sort_mode == "time" else 3,
        }
        if pagination_str:
            params["pagination_str"] = pagination_str

        payload = await self._get_json(WBI_MAIN_REPLY_URL, params=params, referer=video_referer(bvid))
        data = payload.get("data")
        if not isinstance(data, dict):
            raise BiliAPIError("评论接口返回格式异常")

        replies = data.get("replies") or []
        if not isinstance(replies, list):
            raise BiliAPIError("评论列表返回格式异常")

        cursor = data.get("cursor") if isinstance(data.get("cursor"), dict) else {}
        pagination_reply = cursor.get("pagination_reply") if isinstance(cursor, dict) else {}
        next_offset_raw = None
        if isinstance(pagination_reply, dict):
            next_offset_raw = pagination_reply.get("next_offset")

        next_offset = _stringify_next_offset(next_offset_raw)
        is_end = bool(cursor.get("is_end")) if isinstance(cursor, dict) else False
        return CommentPage(
            replies=[reply for reply in replies if isinstance(reply, dict)],
            next_offset=next_offset,
            has_more=bool(next_offset) and not is_end,
        )

    async def fetch_legacy_comments(
        self,
        *,
        aid: int,
        bvid: str,
        sort_mode: Literal["time", "hot"],
        page: int,
    ) -> CommentPage:
        params = {
            "type": 1,
            "oid": aid,
            "pn": page,
            "ps": 20,
            "sort": 2 if sort_mode == "time" else 0,
        }
        payload = await self._get_json(LEGACY_REPLY_URL, params=params, referer=video_referer(bvid))
        data = payload.get("data")
        if not isinstance(data, dict):
            raise BiliAPIError("旧评论接口返回格式异常")

        replies = data.get("replies") or []
        if not isinstance(replies, list):
            raise BiliAPIError("旧评论列表返回格式异常")

        cursor = data.get("cursor") if isinstance(data.get("cursor"), dict) else {}
        is_end = bool(cursor.get("is_end")) if isinstance(cursor, dict) else False
        return CommentPage(
            replies=[reply for reply in replies if isinstance(reply, dict)],
            has_more=bool(replies) and not is_end,
        )


def _stringify_next_offset(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
