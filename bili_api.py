"""Bilibili Mobile App API client (天马推荐流 + 竖屏短视频 Story Mode + App/TV 扫码登录)."""

from __future__ import annotations

import concurrent.futures
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zlib
from collections import OrderedDict
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter

# Android App credentials (for app.bilibili.com feed / story / dislike)
APP_KEY = "1d8b6e7d45233436"
APP_SEC = "560c52ccd288fed045859ed18bffd973"

# TV / Android-TV credentials (for QR login that yields BOTH access_key and Web cookies)
TV_APP_KEY = "4409e2ce8ffd12b8"
TV_APP_SEC = "59b43e04ad6965f34319062b478f83dd"

ANDROID_UA = (
    "Mozilla/5.0 BiliDroid/7.80.0 (bbcallen@gmail.com) os/android model/Mi 10 "
    "mobi_app/android build/7800300 channel/bili innerVer/7800310 osVer/13 network/2"
)
WEB_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)

def get_data_dir() -> Path:
    if getattr(sys, "frozen", False):
        d = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "BiliPC"
        d.mkdir(parents=True, exist_ok=True)
        return d
    return Path(__file__).resolve().parent


SESSION_FILE = get_data_dir() / "session.json"


def sign_params(
    params: dict[str, Any],
    appkey: str = APP_KEY,
    appsec: str = APP_SEC,
) -> str:
    clean = {k: str(v) for k, v in params.items() if v is not None}
    clean["appkey"] = appkey
    clean["ts"] = str(int(time.time()))
    query = urllib.parse.urlencode(sorted(clean.items()))
    sign = hashlib.md5((query + appsec).encode("utf-8")).hexdigest()
    return f"{query}&sign={sign}"


# WBI (Web Bilibili Interface) signing. Several Web APIs (e.g. polymer dynamics)
# return HTTP 412 / code -352 unless the request carries a valid `w_rid` + `wts`
# signature (and a buvid3/buvid4 cookie pair).
_WBI_MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]


def _wbi_mixin_key(raw: str) -> str:
    return "".join(raw[i] for i in _WBI_MIXIN_KEY_ENC_TAB if i < len(raw))[:32]


class BiliClient:
    def __init__(self, session_path: Path = SESSION_FILE) -> None:
        self.session_path = session_path
        self.access_key: str = ""
        self.refresh_token: str = ""
        self.mid: int = 0
        self.cookies: dict[str, str] = {}
        self.user_info: dict[str, Any] = {}
        self._http = requests.Session()
        self._http.trust_env = True  # Respect user's system network/proxy with persistent Keep-Alive pool
        _adapter = HTTPAdapter(pool_connections=24, pool_maxsize=48)
        self._http.mount("https://", _adapter)
        self._http.mount("http://", _adapter)
        self._http_direct = requests.Session()
        self._http_direct.trust_env = False
        _direct_adapter = HTTPAdapter(pool_connections=12, pool_maxsize=24)
        self._http_direct.mount("https://", _direct_adapter)
        self._http_direct.mount("http://", _direct_adapter)
        self._wbi_keys: tuple[str, str] = ("", "")
        self._wbi_keys_ts: float = 0.0
        self._wbi_lock = threading.Lock()
        self._buvid_lock = threading.Lock()
        self._load_session()

    def _load_session(self) -> None:
        if not self.session_path.exists():
            return
        try:
            data = json.loads(self.session_path.read_text(encoding="utf-8"))
            self.access_key = data.get("access_key", "")
            self.refresh_token = data.get("refresh_token", "")
            self.mid = int(data.get("mid", 0) or 0)
            self.cookies = data.get("cookies", {}) or {}
            self.user_info = data.get("user_info", {}) or {}
        except Exception:
            pass

    def _save_session(self) -> None:
        data = {
            "access_key": self.access_key,
            "refresh_token": self.refresh_token,
            "mid": self.mid,
            "cookies": self.cookies,
            "user_info": self.user_info,
        }
        self.session_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def logout(self) -> None:
        self.access_key = ""
        self.refresh_token = ""
        self.mid = 0
        self.cookies = {}
        self.user_info = {}
        if self.session_path.exists():
            try:
                self.session_path.unlink()
            except Exception:
                pass

    @property
    def is_logged_in(self) -> bool:
        return bool(self.access_key)

    @property
    def cookie_header(self) -> str:
        return "; ".join(f"{k}={v}" for k, v in self.cookies.items() if v)

    def _request_json(
        self,
        url: str,
        params: dict[str, Any] | None = None,
        method: str = "GET",
        signed: bool = False,
        use_wbi: bool = False,
        appkey: str = APP_KEY,
        appsec: str = APP_SEC,
        use_web_ua: bool = False,
        use_cookie: bool = False,
        timeout: int = 12,
    ) -> dict[str, Any]:
        params = dict(params or {})
        if use_wbi:
            # Signed Web requests need a buvid3/buvid4 pair or Bilibili rejects
            # them with -352/412 even when the WBI signature is correct.
            self._ensure_buvid_cookies()
        headers = {
            "User-Agent": WEB_UA if use_web_ua else ANDROID_UA,
            "Accept": "application/json, text/plain, */*",
        }
        if use_web_ua:
            headers["Referer"] = "https://www.bilibili.com/"
        if use_cookie and self.cookie_header:
            headers["Cookie"] = self.cookie_header

        if signed:
            query_str = sign_params(params, appkey=appkey, appsec=appsec)
        elif use_wbi:
            query_str = urllib.parse.urlencode(self._wbi_sign_params(params))
        else:
            query_str = urllib.parse.urlencode(
                {k: str(v) for k, v in params.items() if v is not None}
            )

        if method.upper() == "POST":
            headers["Content-Type"] = "application/x-www-form-urlencoded"
            full_url = url
            post_data: bytes | None = query_str.encode("utf-8")
        else:
            full_url = f"{url}?{query_str}" if query_str else url
            post_data = None

        last_err: dict[str, Any] = {"code": -1, "message": "请求失败"}
        req_timeout = (min(4.0, float(timeout)), float(timeout))
        for attempt in range(2):
            sess = self._http if attempt == 0 else self._http_direct
            try:
                if method.upper() == "POST":
                    resp = sess.post(full_url, data=post_data, headers=headers, timeout=req_timeout)
                else:
                    resp = sess.get(full_url, headers=headers, timeout=req_timeout)
                if resp.status_code >= 400:
                    last_err = {"code": resp.status_code, "message": f"HTTP {resp.status_code}: {resp.text[:200]}"}
                    if resp.status_code >= 500 and attempt == 0:
                        time.sleep(0.25)
                        continue
                    return last_err
                data = resp.json()
                if data.get("code") in (-509, -500) and attempt == 0:
                    time.sleep(0.35)
                    continue
                return data
            except (requests.exceptions.ProxyError, requests.exceptions.ConnectionError) as e:
                last_err = {"code": -1, "message": str(e)}
                if attempt == 0:
                    # Fallback once direct if local proxy is unavailable
                    try:
                        if method.upper() == "POST":
                            resp2 = self._http_direct.post(full_url, data=post_data, headers=headers, timeout=req_timeout)
                        else:
                            resp2 = self._http_direct.get(full_url, headers=headers, timeout=req_timeout)
                        if resp2.status_code < 400:
                            return resp2.json()
                    except Exception:
                        pass
                    time.sleep(0.2)
                    continue
            except Exception as e:
                last_err = {"code": -1, "message": str(e)}
                if attempt == 0:
                    time.sleep(0.2)
                    continue
        return last_err

    def _ensure_buvid_cookies(self) -> None:
        """Fetch the anonymous buvid3/buvid4 device cookies required by signed Web APIs."""
        if self.cookies.get("buvid3"):
            return
        with self._buvid_lock:
            if self.cookies.get("buvid3"):
                return
            spi = self._request_json(
                "https://api.bilibili.com/x/frontend/finger/spi",
                use_web_ua=True,
                use_cookie=True,
                timeout=6,
            )
            data = (spi.get("data") or {}) if isinstance(spi, dict) else {}
            b3 = str(data.get("b_3") or "").strip()
            b4 = str(data.get("b_4") or "").strip()
            if b3:
                self.cookies["buvid3"] = b3
            if b4:
                self.cookies["buvid4"] = b4
            if b3 or b4:
                self.cookies.setdefault("b_nut", str(int(time.time())))

    def _get_wbi_keys(self) -> tuple[str, str]:
        """Return (mixin_key) for WBI signing, cached for 30 minutes."""
        now = time.time()
        if self._wbi_keys[1] and now - self._wbi_keys_ts < 1800:
            return self._wbi_keys
        with self._wbi_lock:
            if self._wbi_keys[1] and time.time() - self._wbi_keys_ts < 1800:
                return self._wbi_keys
            res = self._request_json(
                "https://api.bilibili.com/x/web-interface/nav",
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )
            data = (res.get("data") or {}) if isinstance(res, dict) else {}
            wbi_img = data.get("wbi_img") or {}

            def _filename(u: str) -> str:
                return str(u or "").rsplit("/", 1)[-1].split(".")[0]

            raw = _filename(wbi_img.get("img_url")) + _filename(wbi_img.get("sub_url"))
            if len(raw) >= 64:
                self._wbi_keys = (raw, _wbi_mixin_key(raw))
                self._wbi_keys_ts = time.time()
            return self._wbi_keys

    def _wbi_sign_params(self, params: dict[str, Any]) -> dict[str, str]:
        clean = {k: str(v) for k, v in params.items() if v is not None}
        clean.pop("w_rid", None)
        clean["wts"] = str(int(time.time()))
        _, mixin_key = self._get_wbi_keys()
        if not mixin_key:
            return clean
        filtered = {
            k: "".join(ch for ch in v if ch not in "!'()*")
            for k, v in sorted(clean.items())
        }
        query = urllib.parse.urlencode(filtered)
        clean["w_rid"] = hashlib.md5((query + mixin_key).encode("utf-8")).hexdigest()
        return clean

    # ------------------------------------------------------------------
    # Authentication (TV/App QR Login -> returns access_key + Web cookies)
    # ------------------------------------------------------------------
    def qr_generate(self) -> dict[str, Any]:
        res = self._request_json(
            "https://passport.bilibili.com/x/passport-tv-login/qrcode/auth_code",
            params={
                "local_id": "0",
                "mobi_app": "android_tv_yst",
                "platform": "android",
            },
            method="POST",
            signed=True,
            appkey=TV_APP_KEY,
            appsec=TV_APP_SEC,
        )
        return res

    def qr_poll(self, auth_code: str) -> dict[str, Any]:
        res = self._request_json(
            "https://passport.bilibili.com/x/passport-tv-login/qrcode/poll",
            params={
                "auth_code": auth_code,
                "local_id": "0",
                "mobi_app": "android_tv_yst",
                "platform": "android",
            },
            method="POST",
            signed=True,
            appkey=TV_APP_KEY,
            appsec=TV_APP_SEC,
        )
        if res.get("code") == 0 and res.get("data"):
            data = res["data"]
            self.access_key = data.get("access_token", "")
            self.refresh_token = data.get("refresh_token", "")
            self.mid = int(data.get("mid", 0) or 0)
            cookie_list = (data.get("cookie_info") or {}).get("cookies") or []
            self.cookies = {
                c["name"]: c["value"]
                for c in cookie_list
                if c.get("name") and c.get("value")
            }
            self.refresh_user_info()
            self._save_session()
        return res

    def refresh_user_info(self) -> dict[str, Any]:
        if not self.is_logged_in:
            return {}
        res = self._request_json(
            "https://api.bilibili.com/x/web-interface/nav",
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") == 0 and res.get("data"):
            d = res["data"]
            self.user_info = {
                "mid": d.get("mid", self.mid),
                "uname": d.get("uname", "B站用户"),
                "face": d.get("face", ""),
                "level": (d.get("level_info") or {}).get("current_level", 0),
                "vip": d.get("vipStatus", 0) == 1,
                "vip_label": (d.get("vip_label") or {}).get("text", ""),
                "coins": d.get("money", 0),
            }
            self._save_session()
            return self.user_info
        return self.user_info

    def _app_keys(self) -> tuple[str, str]:
        """Use the matching appkey/appsec that issued access_key when logged in so Pegasus/Story personalize properly."""
        if self.access_key:
            return TV_APP_KEY, TV_APP_SEC
        return APP_KEY, APP_SEC

    # ------------------------------------------------------------------
    # Mobile App Home Recommendation Algorithm (天马推荐流)
    # ------------------------------------------------------------------
    def get_app_feed(
        self, idx: int = 0, pull: bool = True, flush: int = 0, login_event: int = 2
    ) -> dict[str, Any]:
        ak, asec = self._app_keys()
        # Fetch 2 pages in parallel on initial load/refresh so we get ~14-18 cards in 1 RTT!
        batch_specs = (
            [(idx, True, flush, login_event), (idx, False, flush + 1, 2)]
            if pull
            else [(idx, False, flush, 2)]
        )

        def fetch_one(spec: tuple[int, bool, int, int]) -> dict[str, Any]:
            s_idx, s_pull, s_flush, s_le = spec
            params: dict[str, Any] = {
                "build": "7800300",
                "mobi_app": "android",
                "platform": "android",
                "c_locale": "zh_CN",
                "s_locale": "zh_CN",
                "idx": str(s_idx),
                "pull": "true" if s_pull else "false",
                "column": "4",
                "flush": str(s_flush),
                "login_event": str(s_le),
                "fnval": "464",
                "fnver": "0",
                "fourk": "1",
            }
            if self.access_key:
                params["access_key"] = self.access_key
            return self._request_json(
                "https://app.bilibili.com/x/v2/feed/index",
                params=params,
                signed=True,
                appkey=ak,
                appsec=asec,
                use_cookie=bool(self.cookie_header),
            )

        if len(batch_specs) > 1:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(fetch_one, batch_specs))
        else:
            results = [fetch_one(batch_specs[0])]

        cards: list[dict[str, Any]] = []
        seen_aids: set[str] = set()
        last_idx = idx
        first_err: dict[str, Any] | None = None

        for res in results:
            if res.get("code") != 0:
                if first_err is None:
                    first_err = res
                continue
            raw_items = (res.get("data") or {}).get("items") or []
            for it in raw_items:
                if it.get("idx"):
                    last_idx = int(it["idx"])
                card_goto = it.get("card_goto", "")
                if card_goto not in ("av", "vertical_av", "inline_av", "inline_av_v2"):
                    continue

                args = it.get("args") or {}
                player_args = it.get("player_args") or {}
                aid = str(player_args.get("aid") or args.get("aid") or it.get("param") or "")
                if not aid.isdigit() or aid in seen_aids:
                    continue
                seen_aids.add(aid)

                dislike_reasons = []
                feedback_reasons = []
                for tp in it.get("three_point_v2") or []:
                    t_type = tp.get("type")
                    if t_type == "dislike":
                        for r in tp.get("reasons") or []:
                            dislike_reasons.append(
                                {
                                    "id": r.get("id"),
                                    "name": r.get("name", ""),
                                    "toast": r.get("toast", "将减少相似内容推荐"),
                                }
                            )
                    elif t_type == "feedback":
                        for r in tp.get("reasons") or []:
                            feedback_reasons.append(
                                {
                                    "id": r.get("id"),
                                    "name": r.get("name", ""),
                                    "toast": r.get("toast", "将优化首页此类内容"),
                                }
                            )

                rcmd_reason = ""
                if isinstance(it.get("rcmd_reason"), str):
                    rcmd_reason = it["rcmd_reason"]
                elif isinstance(it.get("rcmd_reason_style"), dict):
                    rcmd_reason = it["rcmd_reason_style"].get("text", "")

                uri_str = str(it.get("uri") or "")
                is_vertical = (
                    card_goto == "vertical_av"
                    or "竖屏" in rcmd_reason
                    or uri_str.startswith("bilibili://story/")
                )

                cards.append(
                    {
                        "aid": aid,
                        "cid": str(player_args.get("cid") or ""),
                        "goto": card_goto,
                        "is_vertical": is_vertical,
                        "title": it.get("title", ""),
                        "cover": it.get("cover", ""),
                        "views": it.get("cover_left_text_1", ""),
                        "danmaku": it.get("cover_left_text_2", ""),
                        "duration": it.get("cover_right_text", ""),
                        "duration_sec": int(player_args.get("duration") or 0),
                        "up_id": args.get("up_id", 0),
                        "up_name": args.get("up_name", "") or (it.get("desc") or ""),
                        "tname": args.get("tname", ""),
                        "tid": args.get("tid", 0),
                        "rcmd_reason": rcmd_reason,
                        "idx": it.get("idx", 0),
                        "track_id": it.get("track_id", ""),
                        "dislike_reasons": dislike_reasons,
                        "feedback_reasons": feedback_reasons,
                    }
                )

        if not cards and first_err:
            return first_err

        self._enrich_pubdates(cards)
        return {
            "code": 0,
            "data": {
                "items": cards,
                "next_idx": last_idx,
                "personalized": self.is_logged_in,
            },
        }

    def _enrich_pubdates(self, items: list[dict[str, Any]]) -> None:
        """Batch-fetch video publish timestamps in 1 lightweight API call for lists lacking pubdate."""
        missing = [
            it for it in items
            if it.get("goto") != "live"
            and not int(it.get("pubdate") or 0)
            and str(it.get("aid") or "").isdigit()
        ]
        if not missing:
            return
        # Batch up to 40 at a time
        for start in range(0, len(missing), 40):
            chunk = missing[start : start + 40]
            res_param = ",".join(f"{it['aid']}:2" for it in chunk)
            try:
                res = self._request_json(
                    "https://api.bilibili.com/medialist/gateway/base/resource/infos",
                    params={"resources": res_param},
                    use_web_ua=True,
                    use_cookie=True,
                    timeout=5,
                )
            except Exception:
                continue
            if res.get("code") != 0:
                continue
            ts_map: dict[str, int] = {}
            for row in res.get("data") or []:
                rid = str(row.get("id") or "")
                pt = int(row.get("pubtime") or row.get("ctime") or 0)
                if rid and pt > 0:
                    ts_map[rid] = pt
            for it in chunk:
                pt = ts_map.get(str(it["aid"]), 0)
                if pt > 0:
                    it["pubdate"] = pt

    def dislike_item(
        self,
        goto: str,
        item_id: str,
        reason_id: int = 0,
        feedback_id: int = 0,
        mid: int = 0,
        rid: int = 0,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "build": "7800300",
            "mobi_app": "android",
            "platform": "android",
            "goto": goto or "av",
            "id": str(item_id),
            "mid": str(mid or 0),
            "rid": str(rid or 0),
            "pull": "false",
        }
        if reason_id:
            params["reason_id"] = str(reason_id)
        if feedback_id:
            params["feedback_id"] = str(feedback_id)
        if self.access_key:
            params["access_key"] = self.access_key

        ak, asec = self._app_keys()
        return self._request_json(
            "https://app.bilibili.com/x/feed/dislike",
            params=params,
            signed=True,
            appkey=ak,
            appsec=asec,
        )

    # ------------------------------------------------------------------
    # Mobile App Short Video Stream (竖屏短视频 Story Mode)
    # ------------------------------------------------------------------
    def get_story_feed(
        self, aid: str = "0", display_id: int = 1, pull: int = 1
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "build": "7800300",
            "mobi_app": "android",
            "platform": "android",
            "c_locale": "zh_CN",
            "s_locale": "zh_CN",
            "pull": str(pull),
            "display_id": str(display_id),
            "aid": str(aid or "0"),
            "qn": "80",
            "fnval": "464",
            "fnver": "0",
            "fourk": "1",
        }
        if self.access_key:
            params["access_key"] = self.access_key

        ak, asec = self._app_keys()
        res = self._request_json(
            "https://app.bilibili.com/x/v2/feed/index/story",
            params=params,
            signed=True,
            appkey=ak,
            appsec=asec,
            use_cookie=bool(self.cookie_header),
        )
        if res.get("code") != 0:
            return res

        raw_items = (res.get("data") or {}).get("items") or []
        stories: list[dict[str, Any]] = []
        for it in raw_items:
            goto = it.get("goto", "")
            if goto not in ("vertical_av", "av"):
                continue
            player_args = it.get("player_args") or {}
            args = it.get("args") or {}
            owner = it.get("owner") or {}
            stat = it.get("stat") or {}
            item_aid = str(player_args.get("aid") or args.get("aid") or it.get("param") or "")
            if not item_aid.isdigit():
                continue

            stories.append(
                {
                    "aid": item_aid,
                    "cid": str(player_args.get("cid") or ""),
                    "goto": goto,
                    "title": it.get("title", ""),
                    "desc": it.get("desc", ""),
                    "cover": it.get("cover", ""),
                    "duration_sec": int(player_args.get("duration") or 0),
                    "pubdate": int(it.get("pubdate") or it.get("ctime") or 0),
                    "owner": {
                        "mid": owner.get("mid", args.get("up_id", 0)),
                        "name": owner.get("name", args.get("up_name", "UP主")),
                        "face": owner.get("face", ""),
                        "fans": owner.get("fans", 0),
                    },
                    "stat": {
                        "like": stat.get("like", 0),
                        "coin": stat.get("coin", 0),
                        "favorite": stat.get("favorite", 0),
                        "reply": stat.get("reply", 0),
                        "share": stat.get("share", 0),
                        "view": stat.get("view", 0),
                        "danmaku": stat.get("danmaku", 0),
                    },
                    "tname": args.get("tname", ""),
                }
            )

        return {
            "code": 0,
            "data": {
                "items": stories,
                "personalized": self.is_logged_in,
            },
        }

    # ------------------------------------------------------------------
    # Video Detail, PlayURL, Comments, Popular, Search, User Actions
    # ------------------------------------------------------------------
    def get_video_tags(self, aid: str) -> list[dict[str, Any]]:
        aid_s = str(aid or "").strip()
        if not aid_s:
            return []
        cache = getattr(self, "_video_tags_cache", None)
        if cache is None:
            cache = {}
            self._video_tags_cache = cache
        if aid_s in cache:
            return list(cache[aid_s])
        res = self._request_json(
            "https://api.bilibili.com/x/tag/archive/tags",
            params={"aid": aid_s},
            use_web_ua=True,
            use_cookie=True,
            timeout=6,
        )
        tags: list[dict[str, Any]] = []
        if res.get("code") == 0 and isinstance(res.get("data"), list):
            seen: set[str] = set()
            for t in res["data"]:
                name = str(t.get("tag_name") or "").strip()
                if not name or name in seen:
                    continue
                seen.add(name)
                tags.append(
                    {
                        "tag_id": int(t.get("tag_id") or 0),
                        "tag_name": name,
                        "tag_type": str(t.get("tag_type") or ""),
                    }
                )
        if tags:
            if len(cache) >= 512:
                cache.pop(next(iter(cache)), None)
            cache[aid_s] = tags
        return list(tags)

    def get_video_detail(self, aid: str = "", bvid: str = "") -> dict[str, Any]:
        params: dict[str, Any] = {}
        if bvid:
            params["bvid"] = bvid
        else:
            params["aid"] = str(aid)

        res = self._request_json(
            "https://api.bilibili.com/x/web-interface/view",
            params=params,
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0 or not res.get("data"):
            return res

        d = res["data"]
        aid_str = str(d.get("aid", ""))
        dim = d.get("dimension") or {}
        is_vertical_dim = bool(
            dim.get("height") and dim.get("width") and int(dim.get("height", 0)) > int(dim.get("width", 0))
        )
        related = []
        tags: list[dict[str, Any]] = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            tags_fut = pool.submit(self.get_video_tags, aid_str)
            rel_fut = (
                pool.submit(
                    self._request_json,
                    "https://api.bilibili.com/x/web-interface/archive/related",
                    params={"aid": aid_str},
                    use_web_ua=True,
                    use_cookie=True,
                )
                if not is_vertical_dim
                else None
            )
            try:
                tags = tags_fut.result(timeout=5)
            except Exception:
                tags = []
            if rel_fut is not None:
                try:
                    rel_res = rel_fut.result(timeout=8)
                except Exception:
                    rel_res = {}
                for r in (rel_res.get("data") or [])[:16]:
                    related.append(
                        {
                            "aid": str(r.get("aid", "")),
                            "bvid": r.get("bvid", ""),
                            "cid": str(r.get("cid", "")),
                            "title": r.get("title", ""),
                            "cover": r.get("pic", ""),
                            "duration_sec": r.get("duration", 0),
                            "up_id": str((r.get("owner") or {}).get("mid", "")),
                            "up_name": (r.get("owner") or {}).get("name", ""),
                            "tname": r.get("tname", ""),
                            "views": (r.get("stat") or {}).get("view", 0),
                            "danmaku": (r.get("stat") or {}).get("danmaku", 0),
                            "pubdate": int(r.get("pubdate") or r.get("ctime") or 0),
                        }
                    )

        pages = [
            {
                "cid": str(p.get("cid", "")),
                "page": p.get("page", 1),
                "part": p.get("part", f"P{p.get('page', 1)}"),
                "duration": p.get("duration", 0),
            }
            for p in (d.get("pages") or [])
        ]

        is_interactive = bool((d.get("rights") or {}).get("is_stein_gate") == 1)
        graph_version = 0
        if is_interactive:
            pv2 = self._request_json(
                "https://api.bilibili.com/x/player/v2",
                params={"aid": str(d.get("aid", "")), "cid": str(d.get("cid", ""))},
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )
            if pv2.get("code") == 0:
                inter = (pv2.get("data") or {}).get("interaction") or {}
                graph_version = int(inter.get("graph_version") or 0)

        return {
            "code": 0,
            "data": {
                "aid": str(d.get("aid", "")),
                "bvid": d.get("bvid", ""),
                "cid": str(d.get("cid", "")),
                "title": d.get("title", ""),
                "desc": d.get("desc", ""),
                "pic": d.get("pic", ""),
                "tname": d.get("tname", ""),
                "pubdate": d.get("pubdate", 0),
                "pub_location": str(d.get("pub_location") or "").strip(),
                "duration": d.get("duration", 0),
                "owner": d.get("owner") or {},
                "stat": d.get("stat") or {},
                "dimension": d.get("dimension") or {},
                "is_interactive": is_interactive,
                "graph_version": graph_version,
                "tags": tags,
                "pages": pages,
                "related": related,
            },
        }

    def get_stein_edgeinfo(
        self, aid: str, graph_version: str, edge_id: str = ""
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "aid": str(aid),
            "graph_version": str(graph_version),
        }
        if edge_id:
            params["edge_id"] = str(edge_id)
        res = self._request_json(
            "https://api.bilibili.com/x/stein/edgeinfo_v2",
            params=params,
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0 or not res.get("data"):
            return res
        d = res["data"]
        edges = d.get("edges") or {}
        questions = edges.get("questions") or []
        story_list = []
        for s in d.get("story_list") or []:
            cover = str(s.get("cover") or "")
            if cover.startswith("http://"):
                cover = "https://" + cover[7:]
            elif cover.startswith("//"):
                cover = "https:" + cover
            story_list.append(
                {
                    "node_id": s.get("node_id", 0),
                    "edge_id": s.get("edge_id", 0),
                    "title": str(s.get("title") or "剧情节点"),
                    "cid": str(s.get("cid") or ""),
                    "start_pos": int(s.get("start_pos") or 0),
                    "cover": cover,
                    "is_current": bool(s.get("is_current")),
                }
            )
        return {
            "code": 0,
            "data": {
                "title": str(d.get("title") or ""),
                "edge_id": int(d.get("edge_id") or 0),
                "is_leaf": bool(d.get("is_leaf")) or (len(questions) == 0),
                "story_list": story_list,
                "hidden_vars": d.get("hidden_vars") or [],
                "dimension": edges.get("dimension") or {},
                "questions": questions,
            },
        }

    def get_play_url(
        self,
        aid: str,
        cid: str = "",
        qn: int = 80,
        force_mp4: bool = False,
        prefer_codecs: str = "",
        exclude_codecs: str = "",
        aqn: int = 0,
        audio_caps: str = "",
        ep_id: str = "",
    ) -> dict[str, Any]:
        is_pgc = bool(str(ep_id or "").strip())
        if not cid and not is_pgc:
            detail = self._request_json(
                "https://api.bilibili.com/x/web-interface/view",
                params={"aid": str(aid)},
                use_web_ua=True,
                use_cookie=True,
            )
            if detail.get("code") == 0 and detail.get("data"):
                cid = str(detail["data"].get("cid", ""))
        if not cid and not is_pgc:
            return {"code": -400, "message": "无法获取视频 cid"}

        if force_mp4:
            if is_pgc:
                mp4_res = self._request_json(
                    "https://api.bilibili.com/pgc/player/web/playurl",
                    params={
                        "ep_id": str(ep_id),
                        "cid": str(cid),
                        "qn": str(min(qn, 80)),
                        "fnval": "1",
                    },
                    use_web_ua=True,
                    use_cookie=True,
                )
                mp4_dd = mp4_res.get("result") or mp4_res.get("data") or {}
            else:
                mp4_res = self._request_json(
                    "https://api.bilibili.com/x/player/playurl",
                    params={
                        "avid": str(aid),
                        "cid": str(cid),
                        "qn": str(min(qn, 80)),
                        "fnval": "1",
                        "platform": "html5",
                        "high_quality": "1",
                    },
                    use_web_ua=True,
                    use_cookie=True,
                )
                mp4_dd = mp4_res.get("data") or {}
            durl = mp4_dd.get("durl") or []
            if mp4_res.get("code") == 0 and durl and durl[0].get("url"):
                q_val = int(mp4_dd.get("quality", 64) or 64)
                mp4_urls = _pick_fast_cdn_urls(durl[0]) or [durl[0]["url"]]
                mp4_key = ""
                mp4_proxy = ""
                if len(mp4_urls) > 1:
                    self._dash_tracks = getattr(self, "_dash_tracks", {})
                    self._mpd_seq = getattr(self, "_mpd_seq", 0) + 1
                    mp4_key = f"{aid}_{cid}_{q_val}_mp4_v{self._mpd_seq}"
                    self._dash_tracks[mp4_key] = (mp4_urls, [], [])
                    if len(self._dash_tracks) > 64:
                        self._dash_tracks.pop(next(iter(self._dash_tracks)), None)
                    mp4_proxy = f"/proxy/dash/{urllib.parse.quote(mp4_key)}/video.m4s"
                return {
                    "code": 0,
                    "data": {
                        "aid": str(aid),
                        "cid": str(cid),
                        "ep_id": str(ep_id or ""),
                        "quality": q_val,
                        "accept_quality": mp4_dd.get("accept_quality", [q_val]),
                        "accept_description": mp4_dd.get("accept_description", [f"{q_val}P"]),
                        "available_qualities": [q_val],
                        "mode": "mp4",
                        "mpd_url": "",
                        "mpd_key": mp4_key,
                        "proxy_url": mp4_proxy,
                        "url": mp4_urls[0],
                        "audio_url": "",
                        "is_preview": bool(mp4_dd.get("is_preview")),
                    },
                }
            return mp4_res

        # 1. Request full DASH (fnval=4048 + fourk=1) for all mobile/PC qualities (up to 4K/8K/HDR/1080P60/1080P+)
        if is_pgc:
            pgc_params: dict[str, Any] = {
                "ep_id": str(ep_id),
                "qn": str(qn),
                "fnval": "4048",
                "fnver": "0",
                "fourk": "1",
            }
            if cid:
                pgc_params["cid"] = str(cid)
            if aid:
                pgc_params["avid"] = str(aid)
            dash_res = self._request_json(
                "https://api.bilibili.com/pgc/player/web/playurl",
                params=pgc_params,
                use_web_ua=True,
                use_cookie=True,
            )
            dash_dd = dash_res.get("result") or dash_res.get("data")
        else:
            dash_res = self._request_json(
                "https://api.bilibili.com/x/player/playurl",
                params={
                    "avid": str(aid),
                    "cid": str(cid),
                    "qn": str(qn),
                    "fnval": "4048",
                    "fnver": "0",
                    "fourk": "1",
                },
                use_web_ua=True,
                use_cookie=True,
            )
            dash_dd = dash_res.get("data")

        accept_q = []
        accept_desc = []
        dash_video_url = ""
        dash_audio_url = ""
        dash_actual_qn = 0
        available_qns: list[int] = []
        quality_fps: dict[str, int] = {}
        chosen_v: dict[str, Any] | None = None
        chosen_a: dict[str, Any] | None = None
        available_audios: list[dict[str, Any]] = []
        audio_cap_set = {c.strip().lower() for c in str(audio_caps or "").split(",") if c.strip()}

        AUDIO_META: dict[int, tuple[str, int]] = {
            30251: ("Hi-Res 无损", 5),
            30250: ("杜比全景声", 4),
            30280: ("192K 极高", 3),
            30232: ("132K 高品", 2),
            30216: ("64K 标准", 1),
        }

        prefer_list = [int(x) for x in str(prefer_codecs or "").split(",") if x.strip().isdigit()]
        exclude_set = {int(x) for x in str(exclude_codecs or "").split(",") if x.strip().isdigit()}

        def _parse_fps_num(raw_fps: Any) -> float:
            s = str(raw_fps or "").strip()
            if "/" in s:
                try:
                    n, d = s.split("/", 1)
                    return float(n) / max(float(d), 1.0)
                except Exception:
                    return 0.0
            try:
                return float(s)
            except Exception:
                return 0.0

        def _fps_bucket(fps_val: float) -> int:
            if fps_val >= 90.0:
                return 120
            if fps_val >= 48.0:
                return 60
            return 30

        if dash_res.get("code") == 0 and dash_dd:
            dd = dash_dd
            accept_q = dd.get("accept_quality") or []
            accept_desc = dd.get("accept_description") or []
            dash = dd.get("dash") or {}
            vids = dash.get("video") or []
            auds = dash.get("audio") or []
            available_qns = sorted({int(v.get("id", 0)) for v in vids if v.get("id")}, reverse=True)

            # Record highest FPS available per quality tier (so UI can label 4K 120帧 / 4K 60帧 / HDR 120帧)
            for v in vids:
                vid_id = int(v.get("id", 0) or 0)
                if not vid_id:
                    continue
                bkt = _fps_bucket(_parse_fps_num(v.get("frameRate") or v.get("frame_rate")))
                k = str(vid_id)
                if bkt > quality_fps.get(k, 0):
                    quality_fps[k] = bkt

            if vids:
                # Pick matching quality:
                # - Always prioritize highest FPS tier (120fps > 60fps > 30fps)
                # - For 4K/8K/HDR/120fps, follow browser's HW-accelerated codec order (e.g. AV1/HEVC before AVC)
                # - For <=1080P60, prefer universal HW-decoded AVC (7) unless excluded
                def pick_video(target_qn: int) -> dict[str, Any] | None:
                    exact = [v for v in vids if int(v.get("id", 0)) == target_qn]
                    if not exact:
                        return None
                    filtered = [v for v in exact if int(v.get("codecid", 0) or 0) not in exclude_set]
                    pool = filtered if filtered else exact
                    max_fps = max((_parse_fps_num(v.get("frameRate") or v.get("frame_rate")) for v in pool), default=30.0)
                    max_w = max((int(v.get("width", 0) or 0) for v in pool), default=0)
                    is_hi_spec = target_qn >= 120 or max_fps >= 90.0 or max_w >= 2560
                    codec_order = prefer_list if (is_hi_spec and prefer_list) else [7, 13, 12]

                    def codec_rank(cid_val: int) -> int:
                        try:
                            return codec_order.index(cid_val)
                        except ValueError:
                            return len(codec_order) + 1

                    pool.sort(
                        key=lambda v: (
                            -_fps_bucket(_parse_fps_num(v.get("frameRate") or v.get("frame_rate"))),
                            codec_rank(int(v.get("codecid", 0) or 0)),
                            -int(v.get("bandwidth", 0)),
                        )
                    )
                    return pool[0]

                chosen_v = pick_video(qn)
                if not chosen_v:
                    # Pick highest available <= qn, else highest available overall
                    le = [q for q in available_qns if q <= qn]
                    fallback_qn = le[0] if le else available_qns[0]
                    chosen_v = pick_video(fallback_qn)

                if chosen_v:
                    dash_video_urls = _pick_fast_cdn_urls(chosen_v)
                    dash_video_url = dash_video_urls[0] if dash_video_urls else ""
                    dash_actual_qn = int(chosen_v.get("id", 0))

            # Collect all DASH audio streams: standard AAC + Hi-Res Lossless FLAC + Dolby Atmos
            audio_pool: list[dict[str, Any]] = []
            flac_obj = dash.get("flac")
            if isinstance(flac_obj, dict) and isinstance(flac_obj.get("audio"), dict):
                fa = dict(flac_obj["audio"])
                fa["_id"] = int(fa.get("id") or 30251)
                if "flac" in audio_cap_set:
                    audio_pool.append(fa)

            dolby_obj = dash.get("dolby")
            if isinstance(dolby_obj, dict) and isinstance(dolby_obj.get("audio"), list):
                for da_raw in dolby_obj["audio"]:
                    if isinstance(da_raw, dict):
                        da = dict(da_raw)
                        da["_id"] = int(da.get("id") or 30250)
                        if "ec-3" in audio_cap_set or "dolby" in audio_cap_set:
                            audio_pool.append(da)
                        break

            for aa_raw in auds:
                if isinstance(aa_raw, dict):
                    aa = dict(aa_raw)
                    aa["_id"] = int(aa.get("id") or 30280)
                    audio_pool.append(aa)

            # Deduplicate by audio id keeping highest bandwidth per tier
            dedup_audio: dict[int, dict[str, Any]] = {}
            for a_item in audio_pool:
                aid_num = int(a_item.get("_id") or a_item.get("id") or 0)
                if not aid_num:
                    continue
                prev = dedup_audio.get(aid_num)
                if not prev or int(a_item.get("bandwidth") or 0) > int(prev.get("bandwidth") or 0):
                    dedup_audio[aid_num] = a_item

            def _audio_rank(a_item: dict[str, Any]) -> tuple[int, int]:
                aid_num = int(a_item.get("_id") or a_item.get("id") or 0)
                tier = AUDIO_META.get(aid_num, ("标准", 0))[1]
                return (tier, int(a_item.get("bandwidth") or 0))

            auds_sorted = sorted(dedup_audio.values(), key=_audio_rank, reverse=True)
            for a_item in auds_sorted:
                aid_num = int(a_item.get("_id") or a_item.get("id") or 0)
                bw = int(a_item.get("bandwidth") or 0)
                base_label = AUDIO_META.get(aid_num, (f"{max(32, bw // 1000)}K", 0))[0]
                available_audios.append(
                    {
                        "id": aid_num,
                        "label": base_label,
                        "codecs": str(a_item.get("codecs") or ""),
                        "bandwidth": bw,
                        "is_hires": aid_num == 30251,
                        "is_dolby": aid_num == 30250,
                    }
                )

            if auds_sorted:
                if aqn and aqn in dedup_audio:
                    chosen_a = dedup_audio[aqn]
                elif aqn:
                    target_tier = AUDIO_META.get(aqn, ("", 3))[1]
                    le_auds = [a for a in auds_sorted if AUDIO_META.get(int(a.get("_id") or 0), ("", 0))[1] <= target_tier]
                    chosen_a = le_auds[0] if le_auds else auds_sorted[0]
                else:
                    chosen_a = auds_sorted[0]
                dash_audio_urls = _pick_fast_cdn_urls(chosen_a)
                dash_audio_url = dash_audio_urls[0] if dash_audio_urls else ""

            # Pick a lightweight Web-Audio-decodable AAC track (prefer 132K > 192K > 64K AAC, never EC-3/FLAC)
            recog_a: dict[str, Any] | None = None
            for pref_id in (30232, 30280, 30216):
                if pref_id in dedup_audio:
                    recog_a = dedup_audio[pref_id]
                    break
            if not recog_a:
                for a_item in auds_sorted:
                    codec_l = str(a_item.get("codecs") or "").lower()
                    if "mp4a" in codec_l or int(a_item.get("_id") or 0) in (30280, 30232, 30216):
                        recog_a = a_item
                        break
            if not recog_a:
                recog_a = chosen_a

        # Cache DASH manifest XML in memory if DASH is selected
        mpd_url = ""
        mpd_key = ""
        chosen_codecid = int((chosen_v or {}).get("codecid", 0) or 0)
        chosen_audio_id = int((chosen_a or {}).get("_id") or (chosen_a or {}).get("id") or 0)
        if chosen_v and chosen_a and dash_video_url and dash_res.get("code") == 0 and dash_dd:
            dd = dash_dd
            dash = dd.get("dash") or {}
            dur = float(dash.get("duration") or (dd.get("timelength", 0) / 1000.0) or 60)
            ep_part = f"ep{ep_id}_" if is_pgc else ""
            ver = getattr(self, "_mpd_ver", 0) + 1
            self._mpd_ver = ver
            mpd_key = f"{ep_part}{aid}_{cid}_{dash_actual_qn}_{chosen_codecid}_{chosen_audio_id}_v{ver}"
            self._mpd_cache = getattr(self, "_mpd_cache", {})
            self._dash_tracks = getattr(self, "_dash_tracks", {})
            recog_urls = _pick_fast_cdn_urls(recog_a) if recog_a else _pick_fast_cdn_urls(chosen_a)
            self._dash_tracks[mpd_key] = (
                _pick_fast_cdn_urls(chosen_v),
                _pick_fast_cdn_urls(chosen_a),
                recog_urls,
            )
            self._mpd_cache[mpd_key] = _build_mpd_xml(dur, chosen_v, chosen_a, mpd_key)
            if len(self._mpd_cache) > 80:
                old_k = next(iter(self._mpd_cache))
                self._mpd_cache.pop(old_k, None)
                self._dash_tracks.pop(old_k, None)
            mpd_url = f"/api/mpd?key={urllib.parse.quote(mpd_key)}"

        # 2. If guest mode caused DASH to cap at <= 32 while user wants >= 64, try HTML5 progressive MP4 (often gives 720P)
        if (not is_pgc) and (not self.cookie_header) and qn >= 64 and dash_actual_qn < 64:
            mp4_res = self._request_json(
                "https://api.bilibili.com/x/player/playurl",
                params={
                    "avid": str(aid),
                    "cid": str(cid),
                    "qn": str(qn),
                    "fnval": "1",
                    "platform": "html5",
                    "high_quality": "1",
                },
                use_web_ua=True,
                use_cookie=True,
            )
            durl = (mp4_res.get("data") or {}).get("durl") or []
            mp4_qn = int((mp4_res.get("data") or {}).get("quality", 0) or 0)
            if mp4_res.get("code") == 0 and durl and durl[0].get("url") and mp4_qn > dash_actual_qn:
                avail = sorted(set(available_qns + [mp4_qn]), reverse=True)
                mp4_urls = _pick_fast_cdn_urls(durl[0]) or [durl[0]["url"]]
                mp4_key = ""
                mp4_proxy = ""
                if len(mp4_urls) > 1:
                    self._dash_tracks = getattr(self, "_dash_tracks", {})
                    self._mpd_seq = getattr(self, "_mpd_seq", 0) + 1
                    mp4_key = f"{aid}_{cid}_{mp4_qn}_mp4_v{self._mpd_seq}"
                    self._dash_tracks[mp4_key] = (mp4_urls, [], [])
                    if len(self._dash_tracks) > 64:
                        self._dash_tracks.pop(next(iter(self._dash_tracks)), None)
                    mp4_proxy = f"/proxy/dash/{urllib.parse.quote(mp4_key)}/video.m4s"
                return {
                    "code": 0,
                    "data": {
                        "aid": str(aid),
                        "cid": str(cid),
                        "quality": mp4_qn,
                        "accept_quality": accept_q or (mp4_res["data"].get("accept_quality") or [mp4_qn]),
                        "accept_description": accept_desc or (mp4_res["data"].get("accept_description") or [f"{mp4_qn}P"]),
                        "available_qualities": avail,
                        # Keep the already resolved guest DASH track for a stalled
                        # single-host MP4. No second metadata lookup is needed.
                        "dash_fallback": {
                            "aid": str(aid), "cid": str(cid), "quality": dash_actual_qn,
                            "mode": "dash", "url": dash_video_url, "audio_url": dash_audio_url,
                            "mpd_url": mpd_url, "mpd_key": mpd_key,
                            "accept_quality": avail, "available_qualities": avail,
                        } if mpd_url else None,
                        "mode": "mp4",
                        "mpd_key": mp4_key,
                        "proxy_url": mp4_proxy,
                        "url": mp4_urls[0],
                        "audio_url": "",
                    },
                }

        if dash_video_url:
            v_fps = round(_parse_fps_num((chosen_v or {}).get("frameRate") or (chosen_v or {}).get("frame_rate")), 2) if chosen_v else 0
            return {
                "code": 0,
                "data": {
                    "aid": str(aid),
                    "cid": str(cid),
                    "ep_id": str(ep_id or ""),
                    "is_preview": bool((dash_dd or {}).get("is_preview")) if is_pgc else False,
                    "quality": dash_actual_qn,
                    "accept_quality": accept_q,
                    "accept_description": accept_desc,
                    "available_qualities": available_qns,
                    "quality_fps": quality_fps,
                    "mode": "dash" if mpd_url else "mp4",
                    "mpd_url": mpd_url,
                    "mpd_key": mpd_key,
                    "url": dash_video_url,
                    "audio_url": dash_audio_url,
                    "codecid": chosen_codecid,
                    "fps": v_fps,
                    "width": int((chosen_v or {}).get("width") or 0),
                    "height": int((chosen_v or {}).get("height") or 0),
                    "codecs": str((chosen_v or {}).get("codecs") or ""),
                    "audio_quality": chosen_audio_id,
                    "audio_label": AUDIO_META.get(chosen_audio_id, ("标准", 0))[0] if chosen_audio_id else "",
                    "audio_bandwidth": int((chosen_a or {}).get("bandwidth") or 0),
                    "audio_codecs": str((chosen_a or {}).get("codecs") or ""),
                    "available_audios": available_audios,
                },
            }

        # 3. Keep episode playback on the PGC endpoint, including its preview limits.
        if is_pgc:
            if dash_res.get("code") != 0:
                return dash_res
            return self.get_play_url(aid=aid, cid=cid, ep_id=ep_id, qn=qn, force_mp4=True)

        # Ordinary video fallback: progressive MP4
        mp4_res = self._request_json(
            "https://api.bilibili.com/x/player/playurl",
            params={
                "avid": str(aid),
                "cid": str(cid),
                "qn": str(qn),
                "fnval": "1",
                "platform": "html5",
                "high_quality": "1",
            },
            use_web_ua=True,
            use_cookie=True,
        )
        durl = (mp4_res.get("data") or {}).get("durl") or []
        if mp4_res.get("code") == 0 and durl and durl[0].get("url"):
            q_val = int(mp4_res["data"].get("quality", qn) or qn)
            mp4_urls = _pick_fast_cdn_urls(durl[0]) or [durl[0]["url"]]
            mp4_key = ""
            mp4_proxy = ""
            if len(mp4_urls) > 1:
                self._dash_tracks = getattr(self, "_dash_tracks", {})
                self._mpd_seq = getattr(self, "_mpd_seq", 0) + 1
                mp4_key = f"{aid}_{cid}_{q_val}_mp4_v{self._mpd_seq}"
                self._dash_tracks[mp4_key] = (mp4_urls, [], [])
                if len(self._dash_tracks) > 64:
                    self._dash_tracks.pop(next(iter(self._dash_tracks)), None)
                mp4_proxy = f"/proxy/dash/{urllib.parse.quote(mp4_key)}/video.m4s"
            return {
                "code": 0,
                "data": {
                    "aid": str(aid),
                    "cid": str(cid),
                    "quality": q_val,
                    "accept_quality": mp4_res["data"].get("accept_quality", [q_val]),
                    "accept_description": mp4_res["data"].get("accept_description", [f"{q_val}P"]),
                    "available_qualities": [q_val],
                    "mode": "mp4",
                    "mpd_key": mp4_key,
                    "proxy_url": mp4_proxy,
                    "url": mp4_urls[0],
                    "audio_url": "",
                },
            }
        return dash_res if dash_res.get("code") != 0 else mp4_res

    @staticmethod
    def _extract_comment_badges(member: dict[str, Any]) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        def _int_hex(val: Any, fallback: str) -> str:
            try:
                n = int(val)
                if n > 0:
                    return f"#{n & 0xFFFFFF:06x}"
            except (TypeError, ValueError):
                pass
            return fallback

        medal = None
        fd = member.get("fans_detail")
        if isinstance(fd, dict) and fd.get("medal_name"):
            medal = {
                "name": str(fd.get("medal_name") or "").strip(),
                "level": int(fd.get("level") or 0),
                "color": _int_hex(fd.get("medal_color"), "#5c968e"),
                "color_end": _int_hex(fd.get("medal_color_end") or fd.get("medal_color"), "#5c968e"),
                "color_border": _int_hex(fd.get("medal_color_border") or fd.get("medal_color"), "#5c968e"),
            }

        cardbg = None
        us = member.get("user_sailing") or {}
        us2 = member.get("user_sailing_v2") or {}
        raw_cb = us.get("cardbg") if isinstance(us, dict) else None
        if not isinstance(raw_cb, dict) or not raw_cb.get("image"):
            raw_cb = us2.get("card_bg") if isinstance(us2, dict) else None
        if isinstance(raw_cb, dict) and raw_cb.get("image"):
            img_url = str(raw_cb.get("image") or "").strip()
            if img_url.startswith("//"):
                img_url = "https:" + img_url
            elif img_url.startswith("http://"):
                img_url = "https://" + img_url[7:]
            fan = raw_cb.get("fan") if isinstance(raw_cb.get("fan"), dict) else {}
            num_desc = str(fan.get("num_desc") or "").strip()
            num_prefix = str(fan.get("num_prefix") or ("NO." if num_desc else "")).strip()
            color = str(fan.get("color") or "").strip()
            if not color:
                cf = fan.get("color_format") if isinstance(fan.get("color_format"), dict) else {}
                cols = cf.get("colors") if isinstance(cf.get("colors"), list) else []
                if cols and isinstance(cols[0], str):
                    c0 = cols[0].strip()
                    color = c0[:7] if c0.startswith("#") and len(c0) >= 7 else c0
            cardbg = {
                "name": str(raw_cb.get("name") or "").strip(),
                "image": img_url,
                "is_fan": bool(fan.get("is_fan") and num_desc),
                "num_prefix": num_prefix,
                "num_desc": num_desc,
                "color": color or "#b8c7d8",
            }
        return medal, cardbg

    def get_comments(self, aid: str, pn: int = 1, sort: int = 2) -> dict[str, Any]:
        # sort: 2 = hot, 0 = latest
        res = self._request_json(
            "https://api.bilibili.com/x/v2/reply",
            params={
                "type": "1",
                "oid": str(aid),
                "pn": str(pn),
                "ps": "20",
                "sort": str(sort),
            },
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        data = res.get("data") or {}
        def extract_emotes(content_obj: dict[str, Any]) -> dict[str, dict[str, Any]]:
            out: dict[str, dict[str, Any]] = {}
            for k, v in (content_obj.get("emote") or {}).items():
                if isinstance(v, dict) and v.get("url"):
                    out[k] = {
                        "url": v["url"],
                        "size": int((v.get("meta") or {}).get("size", 1) or 1),
                    }
            return out

        replies = []
        for r in data.get("replies") or []:
            member = r.get("member") or {}
            content = r.get("content") or {}
            sub_replies = []
            for sr in (r.get("replies") or [])[:3]:
                sm = sr.get("member") or {}
                sc = sr.get("content") or {}
                sr_medal, _ = self._extract_comment_badges(sm)
                sub_replies.append(
                    {
                        "rpid": str(sr.get("rpid", "")),
                        "mid": str(sm.get("mid") or ""),
                        "uname": sm.get("uname", ""),
                        "avatar": sm.get("avatar", ""),
                        "medal": sr_medal,
                        "message": sc.get("message", ""),
                        "emotes": extract_emotes(sc),
                        "like": sr.get("like", 0),
                        "ctime": sr.get("ctime", 0),
                        "location": str((sr.get("reply_control") or {}).get("location") or "").strip(),
                    }
                )
            pics = [
                p.get("img_src", "")
                for p in (content.get("pictures") or [])
                if p.get("img_src")
            ]
            r_medal, r_cardbg = self._extract_comment_badges(member)
            replies.append(
                {
                    "rpid": str(r.get("rpid", "")),
                    "mid": str(member.get("mid") or ""),
                    "uname": member.get("uname", ""),
                    "avatar": member.get("avatar", ""),
                    "level": (member.get("level_info") or {}).get("current_level", 0),
                    "medal": r_medal,
                    "cardbg": r_cardbg,
                    "message": content.get("message", ""),
                    "emotes": extract_emotes(content),
                    "pictures": pics,
                    "like": r.get("like", 0),
                    "ctime": r.get("ctime", 0),
                    "location": str((r.get("reply_control") or {}).get("location") or "").strip(),
                    "rcount": r.get("rcount", 0),
                    "sub_replies": sub_replies,
                }
            )
        return {
            "code": 0,
            "data": {
                "total": (data.get("page") or {}).get("acount", 0),
                "up_mid": str((data.get("upper") or {}).get("mid") or ""),
                "replies": replies,
            },
        }

    def get_popular(self, pn: int = 1) -> dict[str, Any]:
        res = self._request_json(
            "https://api.bilibili.com/x/web-interface/popular",
            params={"pn": str(pn), "ps": "24"},
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        items = []
        for it in (res.get("data") or {}).get("list") or []:
            stat = it.get("stat") or {}
            owner = it.get("owner") or {}
            rcmd = (it.get("rcmd_reason") or {}).get("content", "")
            items.append(
                {
                    "aid": str(it.get("aid", "")),
                    "bvid": it.get("bvid", ""),
                    "cid": str(it.get("cid", "")),
                    "goto": "av",
                    "title": it.get("title", ""),
                    "cover": it.get("pic", ""),
                    "views": _fmt_num(stat.get("view", 0)),
                    "danmaku": _fmt_num(stat.get("danmaku", 0)),
                    "duration": _fmt_dur(it.get("duration", 0)),
                    "duration_sec": it.get("duration", 0),
                    "pubdate": int(it.get("pubdate") or it.get("ctime") or 0),
                    "up_id": owner.get("mid", 0),
                    "up_name": owner.get("name", ""),
                    "tname": it.get("tname", ""),
                    "rcmd_reason": rcmd,
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        return {"code": 0, "data": {"items": items}}

    def get_search_hotwords(self, limit: int = 30, force: bool = False) -> dict[str, Any]:
        lim = max(1, min(30, int(limit or 30)))
        now = time.time()
        cache = getattr(self, "_hotwords_cache", None)
        if not force and cache and (now - cache[0]) < 180.0 and len(cache[1]) >= min(lim, 10):
            return {"code": 0, "data": {"items": cache[1][:lim]}}

        raw_list: list[dict[str, Any]] = []
        # 1. Primary: WBI search/square returns up to 30 real-time Bilibili hot-search items with heat_score & icon
        sq = self._request_json(
            "https://api.bilibili.com/x/web-interface/wbi/search/square",
            params={"limit": str(max(lim, 30))},
            use_web_ua=True,
            use_cookie=True,
            use_wbi=True,
            timeout=6,
        )
        if sq.get("code") == 0:
            raw_list = (((sq.get("data") or {}).get("trending") or {}).get("list") or [])

        # 2. Secondary: Mobile app trending ranking (30 items)
        if not raw_list:
            app_tr = self._request_json(
                "https://app.bilibili.com/x/v2/search/trending/ranking",
                params={"limit": str(max(lim, 30))},
                use_web_ua=False,
                use_cookie=True,
                timeout=6,
            )
            if app_tr.get("code") == 0:
                raw_list = ((app_tr.get("data") or {}).get("list") or [])

        # 3. Tertiary fallback: classic main/hotword endpoint (10 items)
        if not raw_list:
            res = self._request_json(
                "https://s.search.bilibili.com/main/hotword",
                use_web_ua=True,
                use_cookie=True,
                timeout=6,
            )
            if res.get("code") == 0 and isinstance(res.get("list"), list):
                raw_list = res["list"]

        items: list[dict[str, Any]] = []
        for idx, it in enumerate(raw_list[:30], start=1):
            kw = str(it.get("keyword") or it.get("show_name") or "").strip()
            if not kw:
                continue
            icon = str(it.get("icon") or "").strip()
            if icon.startswith("http://"):
                icon = "https://" + icon[7:]
            items.append(
                {
                    "rank": idx,
                    "keyword": kw,
                    "show_name": str(it.get("show_name") or kw).strip(),
                    "icon": icon,
                    "word_type": int(it.get("word_type") or 0),
                    "heat_score": int(it.get("heat_score") or 0),
                }
            )
        if items:
            self._hotwords_cache = (now, items)
        return {"code": 0, "data": {"items": items[:lim]}}

    def get_search_suggest(self, term: str) -> dict[str, Any]:
        kw = (term or "").strip()
        if not kw:
            return {"code": 0, "data": {"items": []}}
        res = self._request_json(
            "https://s.search.bilibili.com/main/suggest",
            params={"term": kw, "main_ver": "v1", "highlight": ""},
            use_web_ua=True,
            timeout=6,
        )
        if res.get("code") != 0:
            return {"code": 0, "data": {"items": []}}
        tags = (res.get("result") or {}).get("tag") or []
        items = []
        seen: set[str] = set()
        for t in tags:
            val = str(t.get("value") or t.get("term") or "").strip()
            if not val or val in seen:
                continue
            seen.add(val)
            items.append({"value": val})
            if len(items) >= 10:
                break
        return {"code": 0, "data": {"items": items}}

    @staticmethod
    def _parse_app_live_search_item(it: dict[str, Any]) -> dict[str, Any] | None:
        room_id = str(it.get("roomid") or it.get("param") or "").strip()
        if not room_id:
            return None
        cover = str(it.get("cover") or it.get("user_cover") or "")
        if cover.startswith("//"):
            cover = "https:" + cover
        title = (
            str(it.get("title") or "")
            .replace('<em class="keyword">', "")
            .replace("</em>", "")
        )
        uname = str(it.get("name") or it.get("uname") or it.get("author") or "主播")
        watched = it.get("watched_show") or {}
        online_num = int(it.get("online") or watched.get("num") or 0)
        online_text = str(watched.get("text_small") or _fmt_num(online_num) or "")
        area = str(
            it.get("area_v2_name")
            or it.get("area_name")
            or str(it.get("show_card_desc_2") or "").lstrip(" ·")
            or "直播"
        )
        return {
            "goto": "live",
            "room_id": room_id,
            "aid": room_id,
            "title": title,
            "cover": cover,
            "uname": uname,
            "up_name": uname,
            "uid": it.get("mid") or it.get("uid") or 0,
            "up_id": it.get("mid") or it.get("uid") or 0,
            "face": str(it.get("uface") or ""),
            "online": online_num,
            "online_text": online_text,
            "area_name": area,
            "live_status": int(it.get("live_status", 1)),
        }

    def search_videos(
        self, keyword: str, page: int = 1, search_type: str = "all"
    ) -> dict[str, Any]:
        stype = (search_type or "all").strip().lower()

        # Dedicated App Live Search (type=4)
        if stype == "live":
            live_params: dict[str, Any] = {
                "build": "7780300",
                "mobi_app": "android",
                "platform": "android",
                "keyword": keyword,
                "type": "4",
                "pn": str(page),
                "ps": "24",
                "highlight": "0",
            }
            if self.access_key:
                live_params["access_key"] = self.access_key
            lres = self._request_json(
                "https://app.bilibili.com/x/v2/search/type",
                params=live_params,
                signed=True,
                appkey=TV_APP_KEY,
                appsec=TV_APP_SEC,
            )
            if lres.get("code") != 0:
                return lres
            d = lres.get("data") or {}
            raw_list = d.get("items") or (d.get("live_room") or {}).get("items") or []
            items: list[dict[str, Any]] = []
            seen_rooms: set[str] = set()
            for it in raw_list:
                parsed = self._parse_app_live_search_item(it)
                if not parsed or parsed["room_id"] in seen_rooms:
                    continue
                seen_rooms.add(parsed["room_id"])
                items.append(parsed)
            return {"code": 0, "data": {"items": items}}

        # Primary: Bilibili Mobile App signed general search API (immune to Web HTTP 412)
        app_params: dict[str, Any] = {
            "build": "7780300",
            "mobi_app": "android",
            "platform": "android",
            "keyword": keyword,
            "pn": str(page),
            "ps": "24",
            "highlight": "0",
        }
        if self.access_key:
            app_params["access_key"] = self.access_key

        app_res = self._request_json(
            "https://app.bilibili.com/x/v2/search",
            params=app_params,
            signed=True,
            appkey=TV_APP_KEY,
            appsec=TV_APP_SEC,
        )
        if app_res.get("code") == 0:
            items = []
            seen_ids: set[str] = set()
            for it in (app_res.get("data") or {}).get("item") or []:
                goto = str(it.get("goto") or "")
                if goto in ("live", "live_room", "live_master"):
                    if stype == "video":
                        continue
                    parsed_live = self._parse_app_live_search_item(it)
                    if parsed_live and f"live:{parsed_live['room_id']}" not in seen_ids:
                        seen_ids.add(f"live:{parsed_live['room_id']}")
                        items.append(parsed_live)
                    continue
                if goto not in ("av", "ugc"):
                    continue
                aid = str(it.get("param") or it.get("aid") or "").strip()
                if not aid or f"av:{aid}" in seen_ids:
                    continue
                seen_ids.add(f"av:{aid}")
                cover = str(it.get("cover") or "")
                if cover.startswith("//"):
                    cover = "https:" + cover
                title = (
                    str(it.get("title") or "")
                    .replace('<em class="keyword">', "")
                    .replace("</em>", "")
                )
                items.append(
                    {
                        "aid": aid,
                        "bvid": str(it.get("bvid") or ""),
                        "cid": str(it.get("cid") or ""),
                        "goto": "av",
                        "title": title,
                        "cover": cover,
                        "views": _fmt_num(it.get("play", 0)),
                        "danmaku": _fmt_num(it.get("danmaku", 0)),
                        "duration": str(it.get("duration") or ""),
                        "pubdate": int(it.get("ptime") or it.get("pubdate") or 0),
                        "up_id": it.get("mid", 0),
                        "up_name": str(it.get("author") or ""),
                        "tname": str(it.get("tname") or ""),
                        "rcmd_reason": str(it.get("rec_reason") or ""),
                        "dislike_reasons": [],
                        "feedback_reasons": [],
                    }
                )
            self._enrich_pubdates(items)
            return {"code": 0, "data": {"items": items}}

        # Fallback: Web search API
        res = self._request_json(
            "https://api.bilibili.com/x/web-interface/search/type",
            params={
                "search_type": "video",
                "keyword": keyword,
                "page": str(page),
                "page_size": "24",
            },
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        items = []
        for it in (res.get("data") or {}).get("result") or []:
            pic = it.get("pic", "")
            if pic.startswith("//"):
                pic = "https:" + pic
            title = (
                it.get("title", "")
                .replace('<em class="keyword">', "")
                .replace("</em>", "")
            )
            items.append(
                {
                    "aid": str(it.get("aid", "")),
                    "bvid": it.get("bvid", ""),
                    "cid": "",
                    "goto": "av",
                    "title": title,
                    "cover": pic,
                    "views": _fmt_num(it.get("play", 0)),
                    "danmaku": _fmt_num(it.get("video_review", 0)),
                    "duration": it.get("duration", ""),
                    "pubdate": int(it.get("pubdate") or 0),
                    "up_id": it.get("mid", 0),
                    "up_name": it.get("author", ""),
                    "tname": it.get("typename", ""),
                    "rcmd_reason": "",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        return {"code": 0, "data": {"items": items}}

    def like_video(self, aid: str, like: int = 1) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录"}
        return self._request_json(
            "https://api.bilibili.com/x/web-interface/archive/like",
            params={
                "aid": str(aid),
                "like": str(like),
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def add_watch_later(self, aid: str) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录"}
        return self._request_json(
            "https://api.bilibili.com/x/v2/history/toview/add",
            params={
                "aid": str(aid),
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def share_to_dynamic(self, aid: str, content: str = "转发视频") -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录再转发到动态"}
        return self._request_json(
            "https://api.vc.bilibili.com/dynamic_repost/v1/dynamic_repost/repost",
            params={
                "uid": str(self.mid),
                "rid": str(aid),
                "type": "8",
                "content": content or "转发视频",
                "extension": '{"emoji_type":1}',
                "at_uids": "",
                "ctrl": "[]",
                "csrf": self.cookies.get("bili_jct", ""),
                "csrf_token": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def get_watch_later(self) -> dict[str, Any]:
        if not self.cookie_header:
            return {"code": -101, "message": "请先扫码登录查看稍后再看"}
        res = self._request_json(
            "https://api.bilibili.com/x/v2/history/toview",
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        items = []
        for it in (res.get("data") or {}).get("list") or []:
            stat = it.get("stat") or {}
            owner = it.get("owner") or {}
            items.append(
                {
                    "aid": str(it.get("aid", "")),
                    "bvid": it.get("bvid", ""),
                    "cid": str(it.get("cid", "")),
                    "goto": "av",
                    "title": it.get("title", ""),
                    "cover": it.get("pic", ""),
                    "views": _fmt_num(stat.get("view", 0)),
                    "danmaku": _fmt_num(stat.get("danmaku", 0)),
                    "duration": _fmt_dur(it.get("duration", 0)),
                    "pubdate": int(it.get("pubdate") or it.get("ctime") or 0),
                    "up_id": owner.get("mid", 0),
                    "up_name": owner.get("name", ""),
                    "tname": it.get("tname", ""),
                    "rcmd_reason": "稍后再看",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        return {"code": 0, "data": {"items": items}}

    def report_history(self, aid: str, cid: str, progress: int = 0) -> dict[str, Any]:
        if not self.cookies.get("bili_jct") or not aid or not cid:
            return {"code": 0}
        return self._request_json(
            "https://api.bilibili.com/x/v2/history/report",
            params={
                "aid": str(aid),
                "cid": str(cid),
                "progress": str(max(0, int(progress))),
                "platform": "android",
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def get_history(self) -> dict[str, Any]:
        if not self.cookie_header:
            return {"code": -101, "message": "请先扫码登录查看历史记录"}
        res = self._request_json(
            "https://api.bilibili.com/x/web-interface/history/cursor",
            params={"ps": "24", "type": "archive"},
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        items = []
        for it in (res.get("data") or {}).get("list") or []:
            hist = it.get("history") or {}
            oid = str(hist.get("oid", ""))
            if not oid:
                continue
            items.append(
                {
                    "aid": oid,
                    "bvid": hist.get("bvid", ""),
                    "cid": str(hist.get("cid", "")),
                    "goto": "av",
                    "title": it.get("title", ""),
                    "cover": it.get("cover", ""),
                    "views": "",
                    "danmaku": "",
                    "duration": _fmt_dur(it.get("duration", 0)),
                    "up_id": it.get("author_mid", 0),
                    "up_name": it.get("author_name", ""),
                    "tname": it.get("tag_name", ""),
                    "rcmd_reason": "观看历史",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        self._enrich_pubdates(items)
        return {"code": 0, "data": {"items": items}}

    # ------------------------------------------------------------------
    # Danmaku (Fetch XML + Send Danmaku)
    # ------------------------------------------------------------------
    def get_danmaku(self, cid: str) -> dict[str, Any]:
        if not cid:
            return {"code": -400, "message": "缺少 cid"}
        url = f"https://comment.bilibili.com/{cid}.xml"
        try:
            resp = self._http.get(
                url,
                headers={
                    "User-Agent": WEB_UA,
                    "Referer": "https://www.bilibili.com/",
                    "Accept-Encoding": "gzip, deflate",
                },
                timeout=(4.0, 10.0),
            )
            raw = resp.content
            if raw and not raw.lstrip().startswith(b"<"):
                try:
                    raw = zlib.decompress(raw, -zlib.MAX_WBITS)
                except Exception:
                    try:
                        raw = zlib.decompress(raw, 16 + zlib.MAX_WBITS)
                    except Exception:
                        pass
            root = ET.fromstring(raw.decode("utf-8", errors="ignore"))
            items = []
            for d in root.findall("d"):
                p = (d.attrib.get("p") or "").split(",")
                text = (d.text or "").strip()
                if len(p) < 4 or not text:
                    continue
                try:
                    t = float(p[0])
                    mode = int(p[1])
                    size = int(p[2])
                    color_int = int(p[3])
                    color = f"#{color_int:06x}"
                except Exception:
                    continue
                items.append(
                    {
                        "time": round(t, 2),
                        "mode": mode,
                        "size": size,
                        "color": color,
                        "text": text,
                    }
                )
            items.sort(key=lambda x: x["time"])
            return {"code": 0, "data": {"items": items, "total": len(items)}}
        except Exception as e:
            return {"code": -1, "message": str(e)}

    # ------------------------------------------------------------------
    # Multilingual Subtitles (Official CC + AI Subtitles)
    # ------------------------------------------------------------------
    def get_subtitles(self, aid: str, cid: str) -> dict[str, Any]:
        if not aid or not cid:
            return {"code": 0, "data": {"tracks": [], "need_login": not self.is_logged_in}}
        params = {"aid": str(aid), "cid": str(cid)}
        res = self._request_json(
            "https://api.bilibili.com/x/player/wbi/v2",
            params=params,
            use_web_ua=True,
            use_cookie=True,
            use_wbi=True,
            timeout=8,
        )
        if res.get("code") != 0 or not res.get("data"):
            res = self._request_json(
                "https://api.bilibili.com/x/player/v2",
                params=params,
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )
        if res.get("code") != 0 or not res.get("data"):
            return {"code": 0, "data": {"tracks": [], "need_login": not self.is_logged_in}}

        sub_obj = (res.get("data") or {}).get("subtitle") or {}
        raw_list = sub_obj.get("subtitles") or []
        tracks: list[dict[str, Any]] = []
        seen_keys: set[str] = set()
        for item in raw_list:
            url = str(item.get("subtitle_url") or "").strip()
            if not url:
                continue
            if url.startswith("//"):
                url = "https:" + url
            elif url.startswith("http://"):
                url = "https://" + url[7:]
            lan = str(item.get("lan") or "").strip()
            lan_doc = str(item.get("lan_doc") or lan or "字幕").strip()
            is_ai = bool(item.get("type") == 1 or item.get("ai_type") == 1 or lan.startswith("ai-"))
            key = f"{lan}|{url}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            tracks.append(
                {
                    "id": str(item.get("id_str") or item.get("id") or lan),
                    "lan": lan,
                    "lan_doc": lan_doc,
                    "is_ai": is_ai,
                    "url": url,
                }
            )
        # Prioritize human/official subtitles over AI subtitles, Chinese first among same tier
        def _rank(t: dict[str, Any]) -> tuple[int, int]:
            ai_pen = 1 if t["is_ai"] else 0
            low = t["lan"].lower()
            if "zh" in low:
                lang_rank = 0
            elif "en" in low:
                lang_rank = 1
            elif "ja" in low:
                lang_rank = 2
            else:
                lang_rank = 3
            return (ai_pen, lang_rank)

        tracks.sort(key=_rank)
        return {
            "code": 0,
            "data": {
                "tracks": tracks,
                "need_login": (not self.is_logged_in and not tracks),
            },
        }

    def get_subtitle_content(self, url: str) -> dict[str, Any]:
        u = str(url or "").strip()
        if u.startswith("//"):
            u = "https:" + u
        elif u.startswith("http://"):
            u = "https://" + u[7:]
        if not u.startswith("https://"):
            return {"code": -400, "message": "无效的字幕地址"}
        host = (urllib.parse.urlparse(u).hostname or "").lower()
        if not any(host == d or host.endswith("." + d) for d in ("hdslb.com", "bilibili.com", "biliimg.com")):
            return {"code": -403, "message": "不允许的字幕域名"}

        cache = getattr(self, "_subtitle_cache", None)
        if cache is None:
            cache = OrderedDict()
            self._subtitle_cache = cache
        if u in cache:
            cache.move_to_end(u)
            return {"code": 0, "data": {"body": cache[u]}}

        data = self._request_json(u, use_web_ua=True, use_cookie=False, timeout=10)
        raw_body = data.get("body") if isinstance(data, dict) else None
        if not isinstance(raw_body, list):
            return {"code": -1, "message": "字幕内容加载失败"}
        cues = []
        for cue in raw_body:
            if not isinstance(cue, dict):
                continue
            text = str(cue.get("content") or "").strip()
            if not text:
                continue
            try:
                t_from = round(float(cue.get("from", 0)), 3)
                t_to = round(float(cue.get("to", 0)), 3)
            except Exception:
                continue
            if t_to <= t_from:
                continue
            cues.append({"from": t_from, "to": t_to, "content": text})
        cues.sort(key=lambda x: x["from"])
        cache[u] = cues
        while len(cache) > 64:
            cache.popitem(last=False)
        return {"code": 0, "data": {"body": cues}}

    def send_danmaku(
        self,
        aid: str,
        cid: str,
        msg: str,
        progress_ms: int = 0,
        color: int = 16777215,
        mode: int = 1,
    ) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录再发送弹幕"}
        return self._request_json(
            "https://api.bilibili.com/x/v2/dm/post",
            params={
                "type": "1",
                "oid": str(cid),
                "msg": msg,
                "aid": str(aid),
                "progress": str(max(0, int(progress_ms))),
                "color": str(color),
                "fontsize": "25",
                "pool": "0",
                "mode": str(mode),
                "rnd": str(int(time.time() * 1000000)),
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    # ------------------------------------------------------------------
    # Ranking (Partitions via App API - avoids Web -352 risk check)
    # ------------------------------------------------------------------
    def get_ranking(self, rid: int = 0) -> dict[str, Any]:
        params: dict[str, Any] = {
            "rid": str(rid),
            "build": "7800300",
            "mobi_app": "android",
            "platform": "android",
            "pn": "1",
            "ps": "40",
        }
        if self.access_key:
            params["access_key"] = self.access_key
        ak, asec = self._app_keys()
        res = self._request_json(
            "https://app.bilibili.com/x/v2/rank/region",
            params=params,
            signed=True,
            appkey=ak,
            appsec=asec,
        )
        if res.get("code") != 0:
            return res
        raw_list = res.get("data") or []
        items = []
        for idx, it in enumerate(raw_list, start=1):
            aid = str(it.get("param") or it.get("aid") or "")
            if not aid.isdigit():
                continue
            items.append(
                {
                    "aid": aid,
                    "bvid": it.get("bvid", ""),
                    "cid": str(it.get("cid", "")),
                    "goto": "av",
                    "title": it.get("title", ""),
                    "cover": it.get("cover") or it.get("pic", ""),
                    "views": _fmt_num(it.get("play", 0)),
                    "danmaku": _fmt_num(it.get("danmaku", 0)),
                    "duration": _fmt_dur(it.get("duration", 0)),
                    "up_id": it.get("mid", 0),
                    "up_name": it.get("name", ""),
                    "tname": it.get("rname", ""),
                    "rcmd_reason": f"Top {idx}",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        self._enrich_pubdates(items)
        return {"code": 0, "data": {"items": items}}

    # ------------------------------------------------------------------
    # Dynamic Feed (Followed UPs' latest videos)
    # ------------------------------------------------------------------
    def get_dynamic_feed(self, offset: str = "") -> dict[str, Any]:
        if not self.cookie_header:
            return {"code": -101, "message": "请先扫码登录查看关注 UP 主动态"}
        params: dict[str, Any] = {"type": "video"}
        if offset:
            params["offset"] = offset
        # The polymer Web API is WBI-protected; Bilibili occasionally answers a
        # freshly signed request with an empty `code:0` payload under risk control,
        # so retry once before showing an empty timeline.
        res: dict[str, Any] = {"code": -1, "message": "请求失败"}
        for attempt in range(2):
            res = self._request_json(
                "https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/all",
                params=params,
                use_web_ua=True,
                use_cookie=True,
                use_wbi=True,
            )
            data = res.get("data") or {}
            if res.get("code") == 0 and (data.get("items") or data.get("has_more")):
                break
            if attempt == 0:
                time.sleep(0.45)
        if res.get("code") != 0:
            return res
        data = res.get("data") or {}
        items = []
        for it in data.get("items") or []:
            mods = it.get("modules") or {}
            author = mods.get("module_author") or {}
            dyn = mods.get("module_dynamic") or {}
            major = dyn.get("major") or {}
            archive = major.get("archive") or {}
            aid = str(archive.get("aid") or "")
            if not aid:
                continue
            stat = archive.get("stat") or {}
            items.append(
                {
                    "aid": aid,
                    "bvid": archive.get("bvid", ""),
                    "cid": "",
                    "goto": "av",
                    "title": archive.get("title", ""),
                    "cover": archive.get("cover", ""),
                    "views": stat.get("play", ""),
                    "danmaku": stat.get("danmaku", ""),
                    "duration": archive.get("duration_text", ""),
                    "up_id": author.get("mid", 0),
                    "up_name": author.get("name", ""),
                    "tname": "",
                    "pubdate": int(author.get("pub_ts") or 0),
                    "pub_text": str(author.get("pub_time") or ""),
                    "rcmd_reason": "",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        return {
            "code": 0,
            "data": {
                "items": items,
                "offset": data.get("offset", ""),
                "has_more": bool(data.get("has_more")),
            },
        }

    # ------------------------------------------------------------------
    # Favorites (Folders, List, Add/Remove)
    # ------------------------------------------------------------------
    def get_fav_folders(self, aid: str = "", up_mid: str = "") -> dict[str, Any]:
        target_mid = str(up_mid or "").strip()
        viewing_other = bool(target_mid and target_mid != str(self.mid or ""))
        if not target_mid:
            if not self.cookie_header or not self.mid:
                return {"code": -101, "message": "请先扫码登录查看收藏夹"}
            target_mid = str(self.mid)

        params: dict[str, Any] = {"up_mid": target_mid}
        if aid and not viewing_other:
            params["rid"] = str(aid)
            params["type"] = "2"

        created_res: dict[str, Any] = {}
        collected_res: dict[str, Any] = {}
        if viewing_other:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                f_created = pool.submit(
                    self._request_json,
                    "https://api.bilibili.com/x/v3/fav/folder/created/list-all",
                    params=params,
                    use_web_ua=True,
                    use_cookie=True,
                )
                f_collected = pool.submit(
                    self._request_json,
                    "https://api.bilibili.com/x/v3/fav/folder/collected/list",
                    params={"up_mid": target_mid, "pn": "1", "ps": "20", "platform": "web"},
                    use_web_ua=True,
                    use_cookie=True,
                )
                created_res = f_created.result()
                try:
                    collected_res = f_collected.result()
                except Exception:
                    collected_res = {}
        else:
            created_res = self._request_json(
                "https://api.bilibili.com/x/v3/fav/folder/created/list-all",
                params=params,
                use_web_ua=True,
                use_cookie=True,
            )

        if created_res.get("code") != 0 and (not viewing_other or collected_res.get("code") != 0):
            return created_res

        folders = []
        seen_keys: set[tuple[int, int]] = set()
        for f in ((created_res.get("data") or {}).get("list") or []):
            fid = int(f.get("id") or 0)
            if not fid:
                continue
            attr = int(f.get("attr") or 0)
            seen_keys.add((fid, 0))
            folders.append(
                {
                    "id": fid,
                    "title": f.get("title", "默认收藏夹"),
                    "media_count": int(f.get("media_count") or 0),
                    "fav_state": int(f.get("fav_state") or 0),
                    "is_private": bool(attr & 1),
                    "folder_type": 0,
                    "kind": "created",
                }
            )
        if viewing_other and collected_res.get("code") == 0:
            for f in ((collected_res.get("data") or {}).get("list") or []):
                fid = int(f.get("id") or 0)
                ftype = int(f.get("type") or 0)
                if not fid or (fid, ftype) in seen_keys:
                    continue
                seen_keys.add((fid, ftype))
                folders.append(
                    {
                        "id": fid,
                        "title": f.get("title", "订阅合集"),
                        "media_count": int(f.get("media_count") or 0),
                        "fav_state": 0,
                        "is_private": False,
                        "folder_type": ftype,
                        "kind": "season" if ftype == 21 else "collected",
                    }
                )
        return {"code": 0, "data": {"folders": folders, "up_mid": target_mid}}

    def get_fav_resources(self, media_id: str, pn: int = 1, folder_type: int = 0) -> dict[str, Any]:
        if not str(media_id or "").strip():
            return {"code": -400, "message": "缺少收藏夹 ID"}
        if int(folder_type or 0) == 21:
            res = self._request_json(
                "https://api.bilibili.com/x/space/fav/season/list",
                params={
                    "season_id": str(media_id),
                    "pn": str(pn),
                    "ps": "20",
                },
                use_web_ua=True,
                use_cookie=True,
            )
        else:
            res = self._request_json(
                "https://api.bilibili.com/x/v3/fav/resource/list",
                params={
                    "media_id": str(media_id),
                    "pn": str(pn),
                    "ps": "20",
                    "platform": "web",
                },
                use_web_ua=True,
                use_cookie=True,
            )
        if res.get("code") != 0:
            return res
        data = res.get("data") or {}
        raw_medias = data.get("medias") or []
        items = []
        for it in raw_medias:
            upper = it.get("upper") or {}
            cnt = it.get("cnt_info") or {}
            items.append(
                {
                    "aid": str(it.get("id", "")),
                    "bvid": it.get("bvid", ""),
                    "cid": "",
                    "goto": "av",
                    "title": it.get("title", ""),
                    "cover": it.get("cover", ""),
                    "views": _fmt_num(cnt.get("play", 0)),
                    "danmaku": _fmt_num(cnt.get("danmaku", 0)),
                    "duration": _fmt_dur(it.get("duration", 0)),
                    "pubdate": int(it.get("pubtime") or it.get("ctime") or 0),
                    "up_id": upper.get("mid", 0),
                    "up_name": upper.get("name", ""),
                    "tname": "",
                    "rcmd_reason": "合集" if int(folder_type or 0) == 21 else "已收藏",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        if int(folder_type or 0) == 21:
            total_cnt = int((data.get("info") or {}).get("media_count") or 0)
            has_more = (pn * 20) < total_cnt if total_cnt > 0 else len(raw_medias) >= 20
        else:
            has_more = bool(data.get("has_more"))
        return {
            "code": 0,
            "data": {"items": items, "has_more": has_more},
        }

    def deal_fav(
        self, aid: str, add_media_ids: str = "", del_media_ids: str = ""
    ) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录"}
        return self._request_json(
            "https://api.bilibili.com/x/v3/fav/resource/deal",
            params={
                "rid": str(aid),
                "type": "2",
                "add_media_ids": add_media_ids,
                "del_media_ids": del_media_ids,
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    # ------------------------------------------------------------------
    # Coin, Triple, Relation (Follow), Comment, Video User Status
    # ------------------------------------------------------------------
    def coin_video(self, aid: str, multiply: int = 1) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录"}
        return self._request_json(
            "https://api.bilibili.com/x/web-interface/coin/add",
            params={
                "aid": str(aid),
                "multiply": str(multiply),
                "select_like": "1",
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def triple_video(self, aid: str) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录"}
        return self._request_json(
            "https://api.bilibili.com/x/web-interface/archive/like/triple",
            params={
                "aid": str(aid),
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def modify_relation(self, fid: str, act: int = 1) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录"}
        return self._request_json(
            "https://api.bilibili.com/x/relation/modify",
            params={
                "fid": str(fid),
                "act": str(act),
                "re_src": "11",
                "csrf": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def get_video_user_status(self, aid: str, up_mid: str = "") -> dict[str, Any]:
        if not self.cookie_header:
            return {
                "code": 0,
                "data": {"liked": False, "coins": 0, "favoured": False, "following": False},
            }
        r_like = self._request_json(
            "https://api.bilibili.com/x/web-interface/archive/has/like",
            params={"aid": str(aid)},
            use_web_ua=True,
            use_cookie=True,
        )
        r_coin = self._request_json(
            "https://api.bilibili.com/x/web-interface/archive/coins",
            params={"aid": str(aid)},
            use_web_ua=True,
            use_cookie=True,
        )
        r_fav = self._request_json(
            "https://api.bilibili.com/x/v2/fav/video/favoured",
            params={"aid": str(aid)},
            use_web_ua=True,
            use_cookie=True,
        )
        following = False
        if up_mid and str(up_mid).isdigit():
            r_rel = self._request_json(
                "https://api.bilibili.com/x/relation",
                params={"fid": str(up_mid)},
                use_web_ua=True,
                use_cookie=True,
            )
            attr = (r_rel.get("data") or {}).get("attribute", 0)
            following = attr in (2, 6)
        return {
            "code": 0,
            "data": {
                "liked": r_like.get("data") == 1,
                "coins": (r_coin.get("data") or {}).get("multiply", 0),
                "favoured": bool((r_fav.get("data") or {}).get("favoured")),
                "following": following,
            },
        }

    def get_comment_replies(self, aid: str, root: str, pn: int = 1) -> dict[str, Any]:
        res = self._request_json(
            "https://api.bilibili.com/x/v2/reply/reply",
            params={
                "type": "1",
                "oid": str(aid),
                "root": str(root),
                "pn": str(pn),
                "ps": "15",
            },
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        data = res.get("data") or {}
        replies = []
        for r in data.get("replies") or []:
            member = r.get("member") or {}
            content = r.get("content") or {}
            emotes = {
                k: {
                    "url": v["url"],
                    "size": int((v.get("meta") or {}).get("size", 1) or 1),
                }
                for k, v in (content.get("emote") or {}).items()
                if isinstance(v, dict) and v.get("url")
            }
            sr_medal, _ = self._extract_comment_badges(member)
            replies.append(
                {
                    "rpid": str(r.get("rpid", "")),
                    "mid": str(member.get("mid") or ""),
                    "uname": member.get("uname", ""),
                    "avatar": member.get("avatar", ""),
                    "medal": sr_medal,
                    "message": content.get("message", ""),
                    "emotes": emotes,
                    "like": r.get("like", 0),
                    "ctime": r.get("ctime", 0),
                    "location": str((r.get("reply_control") or {}).get("location") or "").strip(),
                }
            )
        page = data.get("page") or {}
        return {
            "code": 0,
            "data": {
                "replies": replies,
                "count": page.get("count", len(replies)),
                "has_more": (page.get("num", pn) * page.get("size", 15)) < page.get("count", 0),
            },
        }

    def add_comment(
        self,
        aid: str,
        message: str,
        root: str = "",
        parent: str = "",
        pictures: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录再发表评论"}
        pics = [p for p in (pictures or []) if isinstance(p, dict) and p.get("img_src")]
        if not message and not pics:
            return {"code": -400, "message": "评论内容或图片不能为空"}
        params: dict[str, Any] = {
            "oid": str(aid),
            "type": "1",
            "message": message or "",
            "plat": "1",
            "csrf": self.cookies.get("bili_jct", ""),
        }
        if root:
            params["root"] = str(root)
        if parent:
            params["parent"] = str(parent)
        if pics:
            cleaned = [
                {
                    "img_src": str(p.get("img_src") or ""),
                    "img_width": int(p.get("img_width") or 0),
                    "img_height": int(p.get("img_height") or 0),
                    "img_size": float(p.get("img_size") or 0),
                }
                for p in pics[:3]
            ]
            params["pictures"] = json.dumps(cleaned, ensure_ascii=False)
            params["has_imgs"] = "1"
        return self._request_json(
            "https://api.bilibili.com/x/v2/reply/add",
            params=params,
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    def get_comment_emotes(self) -> dict[str, Any]:
        cache_ts = getattr(self, "_emote_cache_ts", 0.0)
        cache_mid = getattr(self, "_emote_cache_mid", -1)
        cached = getattr(self, "_emote_cache_data", None)
        if cached and cache_mid == self.mid and (time.time() - cache_ts) < 600:
            return {"code": 0, "data": {"packages": cached}}

        res = self._request_json(
            "https://api.bilibili.com/x/emote/user/panel/web",
            params={"business": "reply"},
            use_web_ua=True,
            use_cookie=True,
            timeout=10,
        )
        if res.get("code") != 0:
            return res
        raw_pkgs = (res.get("data") or {}).get("packages") or []
        packages: list[dict[str, Any]] = []
        for p in raw_pkgs:
            if not isinstance(p, dict):
                continue
            ptype = int(p.get("type") or 1)
            icon = str(p.get("url") or "").strip()
            if icon.startswith("//"):
                icon = "https:" + icon
            elif icon.startswith("http://"):
                icon = "https://" + icon[7:]
            ems: list[dict[str, Any]] = []
            for e in p.get("emote") or []:
                if not isinstance(e, dict):
                    continue
                etext = str(e.get("text") or "").strip()
                if not etext:
                    continue
                eurl = str(e.get("url") or "").strip()
                if eurl.startswith("//"):
                    eurl = "https:" + eurl
                elif eurl.startswith("http://"):
                    eurl = "https://" + eurl[7:]
                esize = int((e.get("meta") or {}).get("size", 1) or 1)
                ealias = str((e.get("meta") or {}).get("alias") or etext).strip()
                ems.append(
                    {
                        "text": etext,
                        "alias": ealias,
                        "url": eurl if eurl.startswith("http") else "",
                        "size": esize,
                    }
                )
            if not ems:
                continue
            packages.append(
                {
                    "id": int(p.get("id") or 0),
                    "text": str(p.get("text") or "表情").strip(),
                    "icon": icon,
                    "type": ptype,
                    "emotes": ems,
                }
            )
        self._emote_cache_data = packages
        self._emote_cache_ts = time.time()
        self._emote_cache_mid = self.mid
        return {"code": 0, "data": {"packages": packages}}

    def upload_comment_image(
        self, raw_bytes: bytes, filename: str = "image.png", mime: str = "image/png"
    ) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录再上传图片"}
        if not raw_bytes:
            return {"code": -400, "message": "图片内容为空"}
        if len(raw_bytes) > 20 * 1024 * 1024:
            return {"code": -400, "message": "单张图片不能超过 20MB"}

        url = "https://api.bilibili.com/x/dynamic/feed/draw/upload_bfs"
        headers = {
            "User-Agent": WEB_UA,
            "Referer": "https://www.bilibili.com/",
            "Origin": "https://www.bilibili.com",
            "Cookie": self.cookie_header,
        }
        files = {"file_up": (filename, raw_bytes, mime)}
        data = {
            "biz": "new_dyn",
            "category": "daily",
            "csrf": self.cookies.get("bili_jct", ""),
        }
        try:
            try:
                resp = self._http.post(url, files=files, data=data, headers=headers, timeout=(6.0, 25.0))
            except requests.exceptions.ProxyError:
                resp = self._http_direct.post(url, files=files, data=data, headers=headers, timeout=(6.0, 25.0))
            res = resp.json()
        except Exception as e:
            return {"code": -1, "message": f"上传图片失败: {e}"}

        if res.get("code") != 0 or not (res.get("data") or {}).get("image_url"):
            return {"code": res.get("code", -1), "message": res.get("message") or "图片上传失败"}

        d = res["data"]
        img_url = str(d.get("image_url") or "")
        if img_url.startswith("//"):
            img_url = "https:" + img_url
        elif img_url.startswith("http://"):
            img_url = "https://" + img_url[7:]
        return {
            "code": 0,
            "data": {
                "img_src": img_url,
                "img_width": int(d.get("image_width") or 0),
                "img_height": int(d.get("image_height") or 0),
                "img_size": float(d.get("img_size") or round(len(raw_bytes) / 1024.0, 2)),
            },
        }

    # ------------------------------------------------------------------
    # UP Space (via App API - no Web WBI 412 issues!)
    # ------------------------------------------------------------------
    def get_up_videos(
        self, mid: str, aid: str = "", order: str = "pubdate", up_name: str = ""
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "vmid": str(mid),
            "build": "7800300",
            "mobi_app": "android",
            "platform": "android",
            "ps": "20",
            "order": order or "pubdate",
        }
        if aid:
            params["aid"] = str(aid)
        if self.access_key:
            params["access_key"] = self.access_key
        ak, asec = self._app_keys()
        res = self._request_json(
            "https://app.bilibili.com/x/v2/space/archive/cursor",
            params=params,
            signed=True,
            appkey=ak,
            appsec=asec,
        )
        if res.get("code") != 0:
            return res
        data = res.get("data") or {}
        items = []
        last_aid = ""
        for it in data.get("item") or []:
            item_aid = str(it.get("param") or "")
            if not item_aid.isdigit():
                continue
            last_aid = item_aid
            items.append(
                {
                    "aid": item_aid,
                    "bvid": it.get("bvid", ""),
                    "cid": "",
                    "goto": "av",
                    "title": it.get("title", ""),
                    "cover": it.get("cover", ""),
                    "views": _fmt_num(it.get("play", 0)),
                    "danmaku": _fmt_num(it.get("danmaku", 0)),
                    "duration": _fmt_dur(it.get("duration", 0)),
                    "pubdate": int(it.get("ctime") or it.get("pubdate") or 0),
                    "up_id": mid,
                    "up_name": it.get("author") or up_name or "",
                    "tname": it.get("tname", ""),
                    "rcmd_reason": "",
                    "dislike_reasons": [],
                    "feedback_reasons": [],
                }
            )
        has_more = bool(data.get("has_next")) and len(items) > 0
        return {
            "code": 0,
            "data": {
                "items": items,
                "total": int(data.get("count") or len(items)),
                "has_more": has_more,
                "next_aid": last_aid,
            },
        }

    def get_up_space(self, mid: str) -> dict[str, Any]:
        params: dict[str, Any] = {
            "vmid": str(mid),
            "build": "7800300",
            "mobi_app": "android",
            "platform": "android",
            "ps": "30",
        }
        if self.access_key:
            params["access_key"] = self.access_key
        ak, asec = self._app_keys()

        def _fetch_card() -> dict[str, Any]:
            return self._request_json(
                "https://app.bilibili.com/x/v2/space",
                params=params,
                signed=True,
                appkey=ak,
                appsec=asec,
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_card = pool.submit(_fetch_card)
            f_vids = pool.submit(self.get_up_videos, mid, "", "pubdate", "")
            res = f_card.result()
            vids_res = f_vids.result()

        if res.get("code") != 0:
            return res
        data = res.get("data") or {}
        card = data.get("card") or {}
        archive = data.get("archive") or {}
        card_mid = card.get("mid", mid)
        card_name = card.get("name", "UP主")

        items: list[dict[str, Any]] = []
        total = int(archive.get("count") or 0)
        has_more = False
        next_aid = ""

        if vids_res.get("code") == 0 and (vids_res.get("data") or {}).get("items"):
            vd = vids_res["data"]
            items = vd["items"]
            for it in items:
                it["up_id"] = card_mid
                if not it.get("up_name"):
                    it["up_name"] = card_name
            total = max(total, int(vd.get("total") or 0))
            has_more = bool(vd.get("has_more"))
            next_aid = str(vd.get("next_aid") or "")
        else:
            for it in archive.get("item") or []:
                aid = str(it.get("param", ""))
                if not aid.isdigit():
                    continue
                next_aid = aid
                items.append(
                    {
                        "aid": aid,
                        "bvid": it.get("bvid", ""),
                        "cid": "",
                        "goto": "av",
                        "title": it.get("title", ""),
                        "cover": it.get("cover", ""),
                        "views": _fmt_num(it.get("play", 0)),
                        "danmaku": _fmt_num(it.get("danmaku", 0)),
                        "duration": _fmt_dur(it.get("duration", 0)),
                        "up_id": card_mid,
                        "up_name": card_name,
                        "tname": it.get("tname", ""),
                        "rcmd_reason": "",
                        "dislike_reasons": [],
                        "feedback_reasons": [],
                    }
                )
            total = max(total, len(items))
            has_more = len(items) > 0 and len(items) < total

        up_location = ""
        for tag in card.get("space_tag") or []:
            if isinstance(tag, dict) and (tag.get("type") == "location" or "IP属地" in str(tag.get("title") or "")):
                up_location = str(tag.get("title") or "").strip()
                break

        return {
            "code": 0,
            "data": {
                "card": {
                    "mid": card_mid,
                    "name": card_name,
                    "face": card.get("face", ""),
                    "sign": card.get("sign", ""),
                    "fans": card.get("fans", 0),
                    "attention": card.get("attention", 0),
                    "likes": (card.get("likes") or {}).get("like_num", 0),
                    "level": (card.get("level_info") or {}).get("current_level", 0),
                    "following": bool((card.get("relation") or {}).get("is_follow")),
                    "location": up_location,
                },
                "items": items,
                "total": total,
                "has_more": has_more,
                "next_aid": next_aid,
            },
        }

    def get_up_dynamics(self, mid: str, offset: str = "") -> dict[str, Any]:
        params: dict[str, Any] = {"host_mid": str(mid)}
        if offset:
            params["offset"] = offset
        # WBI signature + buvid cookies are mandatory here; unsigned requests are
        # rejected with HTTP 412 ("request was banned"). Retry once on empty
        # `code:0` / risk-control responses for the same reason as the feed above.
        res: dict[str, Any] = {"code": -1, "message": "请求失败"}
        for attempt in range(2):
            res = self._request_json(
                "https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space",
                params=params,
                use_web_ua=True,
                use_cookie=True,
                use_wbi=True,
            )
            data = res.get("data") or {}
            if res.get("code") == 0 and (data.get("items") or data.get("has_more")):
                break
            if attempt == 0:
                time.sleep(0.45)
        if res.get("code") != 0:
            return res

        def parse_dyn_body(it: dict[str, Any]) -> dict[str, Any]:
            mods = it.get("modules") or {}
            au = mods.get("module_author") or {}
            dy = mods.get("module_dynamic") or {}
            stat = mods.get("module_stat") or {}
            maj = dy.get("major") or {}
            mtype = maj.get("type", "")

            text = (dy.get("desc") or {}).get("text", "")
            images: list[str] = []
            video: dict[str, Any] | None = None

            if mtype == "MAJOR_TYPE_DRAW":
                for pic in (maj.get("draw") or {}).get("items") or []:
                    if pic.get("src"):
                        images.append(pic["src"])
            elif mtype == "MAJOR_TYPE_OPUS":
                opus = maj.get("opus") or {}
                if not text:
                    text = (opus.get("summary") or {}).get("text", "")
                title = opus.get("title") or ""
                if title and title not in text:
                    text = f"【{title}】\n{text}".strip()
                for pic in opus.get("pics") or []:
                    if pic.get("url"):
                        images.append(pic["url"])
            elif mtype == "MAJOR_TYPE_ARCHIVE":
                arch = maj.get("archive") or {}
                aid = str(arch.get("aid") or "")
                if aid:
                    astat = arch.get("stat") or {}
                    video = {
                        "aid": aid,
                        "bvid": arch.get("bvid", ""),
                        "title": arch.get("title", ""),
                        "cover": arch.get("cover", ""),
                        "duration": arch.get("duration_text", ""),
                        "views": astat.get("play", ""),
                        "danmaku": astat.get("danmaku", ""),
                    }

            return {
                "id": it.get("id_str", ""),
                "type": it.get("type", ""),
                "author": {
                    "mid": au.get("mid", 0),
                    "name": au.get("name", ""),
                    "face": au.get("face", ""),
                    "pub_time": au.get("pub_time", ""),
                    "pub_action": au.get("pub_action", ""),
                },
                "text": text,
                "images": images,
                "video": video,
                "stat": {
                    "like": (stat.get("like") or {}).get("count", 0),
                    "comment": (stat.get("comment") or {}).get("count", 0),
                    "forward": (stat.get("forward") or {}).get("count", 0),
                },
            }

        data = res.get("data") or {}
        out_items = []
        for it in data.get("items") or []:
            parsed = parse_dyn_body(it)
            if it.get("orig"):
                parsed["orig"] = parse_dyn_body(it["orig"])
            out_items.append(parsed)

        return {
            "code": 0,
            "data": {
                "items": out_items,
                "offset": data.get("offset", ""),
                "has_more": bool(data.get("has_more")),
            },
        }

    # ------------------------------------------------------------------
    # Live Streaming (Rooms, HLS PlayInfo, Chat History & Send)
    # ------------------------------------------------------------------
    def get_live_rooms(self, page: int = 1, parent_area_id: int = 0) -> dict[str, Any]:
        if parent_area_id:
            res = self._request_json(
                "https://api.live.bilibili.com/room/v3/area/getRoomList",
                params={
                    "parent_area_id": str(parent_area_id),
                    "area_id": "0",
                    "page": str(page),
                    "page_size": "24",
                    "sort_type": "online",
                },
                use_web_ua=True,
                use_cookie=True,
            )
            raw = (res.get("data") or {}).get("list") or []
        else:
            res = self._request_json(
                "https://api.live.bilibili.com/room/v1/room/get_user_recommend",
                params={"page": str(page), "page_size": "24"},
                use_web_ua=True,
                use_cookie=True,
            )
            raw = res.get("data") or []
            if isinstance(raw, dict):
                raw = raw.get("list") or []

        if res.get("code") != 0:
            return res

        rooms = []
        for rm in raw:
            rid = rm.get("roomid") or rm.get("room_id")
            if not rid:
                continue
            rooms.append(
                {
                    "room_id": str(rid),
                    "uid": rm.get("uid", 0),
                    "uname": rm.get("uname", "主播"),
                    "face": rm.get("face", ""),
                    "title": rm.get("title", "直播中"),
                    "cover": rm.get("user_cover") or rm.get("system_cover") or rm.get("cover") or "",
                    "online": rm.get("online", 0),
                    "online_text": _fmt_num(rm.get("online", 0)),
                    "area_name": rm.get("area_name") or rm.get("area_v2_name") or "直播",
                    "parent_name": rm.get("parent_name") or rm.get("area_v2_parent_name") or "",
                }
            )
        return {"code": 0, "data": {"items": rooms}}

    def get_live_play_info(self, room_id: str, qn: int = 10000) -> dict[str, Any]:
        pinfo = self._request_json(
            "https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo",
            params={
                "room_id": str(room_id),
                "no_playurl": "0",
                "mask": "1",
                "qn": str(qn),
                "platform": "web",
                "protocol": "0,1",
                "format": "0,1,2",
                "codec": "0,1",
            },
            use_web_ua=True,
            use_cookie=True,
        )
        if pinfo.get("code") != 0:
            return pinfo

        pdata = pinfo.get("data") or {}
        real_room_id = str(pdata.get("room_id") or room_id)
        playurl = (pdata.get("playurl_info") or {}).get("playurl") or {}
        streams = playurl.get("stream") or []
        g_qn_desc = {
            int(q.get("qn", 0)): q.get("desc", "")
            for q in (playurl.get("g_qn_desc") or [])
            if q.get("qn")
        }

        hls_url = ""
        current_qn = int(qn)
        accept_qn: list[int] = []

        # Prefer http_hls -> ts/fmp4 -> avc for universal hls.js compatibility
        for preferred_fmt in ("ts", "fmp4"):
            if hls_url:
                break
            for s in streams:
                if s.get("protocol_name") != "http_hls":
                    continue
                for f in s.get("format") or []:
                    if f.get("format_name") != preferred_fmt:
                        continue
                    for c in f.get("codec") or []:
                        if c.get("codec_name") == "avc" and c.get("url_info"):
                            uinfo = c["url_info"][0]
                            hls_url = uinfo.get("host", "") + c.get("base_url", "") + uinfo.get("extra", "")
                            current_qn = int(c.get("current_qn") or qn)
                            accept_qn = [int(x) for x in (c.get("accept_qn") or [])]
                            break
                    if hls_url:
                        break

        # Fallback: any http_hls codec
        if not hls_url:
            for s in streams:
                if s.get("protocol_name") != "http_hls":
                    continue
                for f in s.get("format") or []:
                    for c in f.get("codec") or []:
                        if c.get("url_info"):
                            uinfo = c["url_info"][0]
                            hls_url = uinfo.get("host", "") + c.get("base_url", "") + uinfo.get("extra", "")
                            current_qn = int(c.get("current_qn") or qn)
                            accept_qn = [int(x) for x in (c.get("accept_qn") or [])]
                            break
                    if hls_url:
                        break

        qualities = [
            {"qn": q_id, "desc": g_qn_desc.get(q_id, f"画质 {q_id}")}
            for q_id in (accept_qn or [current_qn])
        ]

        info_res = self._request_json(
            "https://api.live.bilibili.com/room/v1/Room/get_info",
            params={"room_id": real_room_id},
            use_web_ua=True,
            use_cookie=True,
        )
        id_data = info_res.get("data") or {}
        uid = id_data.get("uid", pdata.get("uid", 0))

        anchor_name = ""
        anchor_face = ""
        if uid:
            card_res = self._request_json(
                "https://api.bilibili.com/x/web-interface/card",
                params={"mid": str(uid)},
                use_web_ua=True,
            )
            c = (card_res.get("data") or {}).get("card") or {}
            anchor_name = c.get("name", "")
            anchor_face = c.get("face", "")

        return {
            "code": 0,
            "data": {
                "room_id": real_room_id,
                "uid": uid,
                "uname": anchor_name or "主播",
                "face": anchor_face,
                "title": id_data.get("title", "直播间"),
                "area_name": id_data.get("area_name", ""),
                "parent_area_name": id_data.get("parent_area_name", ""),
                "online": id_data.get("online", 0),
                "live_status": pdata.get("live_status", id_data.get("live_status", 1)),
                "hls_url": hls_url,
                "current_qn": current_qn,
                "qualities": qualities,
            },
        }

    def get_live_chat(self, room_id: str) -> dict[str, Any]:
        res = self._request_json(
            "https://api.live.bilibili.com/xlive/web-room/v1/dM/gethistory",
            params={"roomid": str(room_id)},
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        msgs = []
        for m in (res.get("data") or {}).get("room") or []:
            msgs.append(
                {
                    "nickname": m.get("nickname", ""),
                    "text": m.get("text", ""),
                    "timeline": m.get("timeline", ""),
                }
            )
        return {"code": 0, "data": {"messages": msgs}}

    def send_live_chat(self, room_id: str, msg: str) -> dict[str, Any]:
        if not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录再发送直播弹幕"}
        return self._request_json(
            "https://api.live.bilibili.com/msg/send",
            params={
                "roomid": str(room_id),
                "msg": msg,
                "color": "16777215",
                "fontsize": "25",
                "mode": "1",
                "bubble": "0",
                "rnd": str(int(time.time())),
                "csrf": self.cookies.get("bili_jct", ""),
                "csrf_token": self.cookies.get("bili_jct", ""),
            },
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )


    def get_live_schedule(
        self,
        room_id: str,
        title: str = "",
        area_name: str = "",
        parent_area_name: str = "",
        season_id: int = 0,
    ) -> dict[str, Any]:
        """Fetch esports/tournament schedule for official AND co-stream/unofficial tournament rooms."""
        rid = str(room_id or "").strip()

        now = time.time()
        cache = getattr(self, "_esports_cache", None)
        all_matches: list[dict[str, Any]] = []
        if cache and (now - cache[0] < 60.0):
            all_matches = cache[1]
        else:
            s_day = time.strftime("%Y-%m-%d", time.localtime(now - 86400 * 10))
            e_day = time.strftime("%Y-%m-%d", time.localtime(now + 86400 * 14))
            for pn in (1, 2):
                res = self._request_json(
                    "https://api.bilibili.com/x/esports/matchs/list",
                    params={
                        "pn": str(pn),
                        "ps": "50",
                        "stime": s_day,
                        "etime": e_day,
                    },
                    use_web_ua=True,
                )
                if res.get("code") != 0:
                    break
                data = res.get("data") or {}
                lst = data.get("list") or []
                all_matches.extend(lst)
                total = int((data.get("page") or {}).get("total") or 0)
                if len(all_matches) >= total or len(lst) < 50:
                    break
            self._esports_cache = (now, all_matches)

        if not all_matches:
            return {
                "code": 0,
                "data": {"matched": False, "season_id": 0, "season_title": "", "seasons": [], "matches": []},
            }

        # Group all recent matches by season_id
        by_season: dict[int, list[dict[str, Any]]] = {}
        for m in all_matches:
            sid = int(m.get("sid") or (m.get("season") or {}).get("id") or 0)
            if sid:
                by_season.setdefault(sid, []).append(m)

        def _season_rank(items: list[dict[str, Any]]) -> tuple[int, float]:
            has_live = any(int(x.get("contest_status") or 0) == 2 for x in items)
            nearest = min(abs(float(x.get("stime") or 0) - now) for x in items)
            return (0 if has_live else 1, nearest)

        sorted_sids = sorted(by_season.keys(), key=lambda s: _season_rank(by_season[s]))
        seasons_summary = []
        for s in sorted_sids:
            items = by_season[s]
            stitle = str((items[0].get("season") or {}).get("title") or f"赛事 {s}").strip()
            has_live = any(int(x.get("contest_status") or 0) == 2 for x in items)
            seasons_summary.append({"id": s, "title": stitle, "has_live": has_live})

        # Game category detector for matching co-streams/unofficial casters accurately
        GAME_KEYWORDS: dict[str, tuple[str, ...]] = {
            "cs": ("cs2", "csgo", "cs:go", "反恐精英", "major", "pgl", "blast", "iem", "esl", "cac", "完美世界"),
            "lol": ("英雄联盟", "lol", "lpl", "lck", "lec", "lcs", "msi", "德玛西亚杯", "德杯", "解说主持杯", "主持杯"),
            "val": ("无畏契约", "valorant", "vct", "瓦罗兰特", "源能"),
            "idv": ("第五人格", "ivl", "coa", "深渊的呼唤"),
            "dota": ("dota2", "dota", "刀塔", "ti", "梦幻联赛"),
            "kog": ("王者荣耀", "kpl", "挑杯", "挑战者杯"),
            "ow": ("守望先锋", "owcs", "overwatch"),
            "pubg": ("绝地求生", "pubg", "pcl", "pgc", "pgs"),
            "naraka": ("永劫无间", "nbpl", "劫杯"),
            "cf": ("穿越火线", "cfpl", "cfml"),
            "apex": ("apex", "algs"),
            "delta": ("三角洲",),
        }

        # Generic terms shared by several titles (e.g. OWCS and LoL both use
        # "全球总决赛") are only used as a fallback after specific game names.
        GENERIC_GAME_HINTS: dict[str, str] = {"全球总决赛": "lol"}

        def _detect_game(text: str) -> str:
            low = (text or "").lower()
            for gkey, kws in GAME_KEYWORDS.items():
                for kw in kws:
                    if kw.isascii():
                        if re.search(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", low):
                            return gkey
                    elif kw in low:
                        return gkey
            for kw, gkey in GENERIC_GAME_HINTS.items():
                if kw in low:
                    return gkey
            return ""

        def _team_in_title(team_name: str, title_low: str) -> bool:
            t = (team_name or "").strip().lower()
            if len(t) < 2 or t in ("待定", "tbd", "none", "the", "one", "pro", "win", "all"):
                return False
            if t.isascii():
                if len(t) <= 2:
                    # Short 2-char tags like G2, TE, AG require strict token boundary
                    return bool(re.search(rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])", title_low))
                return bool(re.search(rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])", title_low))
            return t in title_low

        best_sid = 0
        matched = False

        # 0. Explicit season_id selected by user
        if season_id and season_id in by_season:
            best_sid = season_id
            matched = True
        else:
            # 1. Exact official live_room match
            room_matches = [m for m in all_matches if rid and str(m.get("live_room") or "") == rid]
            if room_matches:
                rm_sids = {int(m.get("sid") or (m.get("season") or {}).get("id") or 0) for m in room_matches}
                rm_sids = {s for s in rm_sids if s in by_season}
                if rm_sids:
                    best_sid = min(rm_sids, key=lambda s: _season_rank(by_season[s]))
                    matched = True

            # 2. Smart match for co-streamers / unofficial esports broadcasters
            if not matched and (title or area_name or parent_area_name):
                title_low = (title or "").lower()
                area_text = f"{area_name} {parent_area_name}"
                room_game = _detect_game(f"{area_text} {title}")
                is_esports_area = ("赛事" in parent_area_name) or ("赛事" in area_name)

                EVENT_HINTS = (
                    "赛事", "二路", "解说", "ob", "比赛", "对阵", "淘汰赛", "半决赛",
                    "总决赛", "决赛", "小组赛", "冒泡赛", "循环赛", "季后赛", "入围赛",
                    "瑞士轮", "major", "大师赛", "邀请赛", "主持杯", "德杯", "秋季赛",
                    "春季赛", "夏季赛", "世界赛", "晋级", "bo3", "bo5", "vs",
                )
                has_event_hint = any(
                    (
                        bool(re.search(rf"(?<![a-z0-9]){re.escape(h)}(?![a-z0-9])", title_low))
                        if h.isascii()
                        else (h in title_low)
                    )
                    for h in EVENT_HINTS
                )

                best_score = 0
                best_strong = False
                for sid, items in by_season.items():
                    stitle = str((items[0].get("season") or {}).get("title") or "")
                    stitle_low = stitle.lower()
                    season_game = _detect_game(stitle)

                    score = 0
                    strong = False
                    # Game compatibility
                    if room_game and season_game:
                        if room_game == season_game:
                            score += 4
                            strong = True
                        else:
                            # Explicitly incompatible game: never attach this season.
                            continue

                    # Season title distinctive tokens (e.g. major, pgl, 新加坡, 主持杯, 源能, 电竞大师赛)
                    season_tokens = re.findall(r"[a-z]{3,}|[\u4e00-\u9fff]{2,}", stitle_low)
                    stop_tokens = {"2024", "2025", "2026", "2027", "英雄联盟", "无畏契约", "第五人格", "王者荣耀", "电竞"}
                    for tok in season_tokens:
                        if tok in stop_tokens:
                            continue
                        if tok.isascii():
                            if re.search(rf"(?<![a-z0-9]){re.escape(tok)}(?![a-z0-9])", title_low):
                                score += 7
                                strong = True
                                break
                        elif tok in title_low:
                            score += 7
                            strong = True
                            break

                    # Team names playing near today (±48h) or live in this season
                    near_teams: set[str] = set()
                    for m in items:
                        st = int(m.get("stime") or 0)
                        if int(m.get("contest_status") or 0) == 2 or abs(st - now) <= 86400 * 2:
                            near_teams.add(str((m.get("home_team") or {}).get("title") or "").strip())
                            near_teams.add(str((m.get("away_team") or {}).get("title") or "").strip())
                    team_hits = sum(1 for tn in near_teams if _team_in_title(tn, title_low))
                    if team_hits >= 2:
                        score += 14
                        strong = True
                    elif team_hits == 1:
                        score += 6
                        strong = True

                    if has_event_hint:
                        score += 3
                    if is_esports_area:
                        score += 5
                    if any(int(x.get("contest_status") or 0) == 2 for x in items):
                        score += 1

                    if score > best_score or (score == best_score and strong and not best_strong):
                        best_score = score
                        best_sid = sid
                        best_strong = strong

                # Require sufficient confidence so ordinary ranked streams aren't cluttered
                if best_score >= 7 and best_strong:
                    matched = True
                else:
                    best_sid = 0

        if not matched or not best_sid:
            return {
                "code": 0,
                "data": {
                    "matched": False,
                    "season_id": 0,
                    "season_title": "",
                    "seasons": seasons_summary,
                    "matches": [],
                },
            }

        chosen = sorted(by_season[best_sid], key=lambda x: int(x.get("stime") or 0))
        season_obj = (chosen[0].get("season") or {}) if chosen else {}
        season_title = str(season_obj.get("title") or "").strip()

        def _abs_logo(logo: str) -> str:
            u = str(logo or "").strip()
            if not u:
                return ""
            if u.startswith("//"):
                return "https:" + u
            if u.startswith("/"):
                return "https://i0.hdslb.com" + u
            return u

        def _extract_bvid(m: dict[str, Any]) -> str:
            for cand in (
                m.get("bvid"),
                m.get("collection_bvid"),
                m.get("playback"),
                m.get("play_back"),
                m.get("collection_url"),
            ):
                s = str(cand or "")
                mm = re.search(r"(BV[0-9A-Za-z]{10})", s)
                if mm:
                    return mm.group(1)
            return ""

        out: list[dict[str, Any]] = []
        for m in chosen:
            ht = m.get("home_team") or {}
            at = m.get("away_team") or {}
            stime = int(m.get("stime") or 0)
            etime = int(m.get("etime") or 0)
            c_status = int(m.get("contest_status") or 0)
            if c_status == 2:
                status = "live"
            elif c_status == 3:
                status = "ended"
            elif c_status == 1:
                status = "upcoming"
            else:
                if stime <= now <= etime:
                    status = "live"
                elif now > etime and etime > 0:
                    status = "ended"
                else:
                    status = "upcoming"

            bvid = _extract_bvid(m)
            aid = str(m.get("aid") or "")
            if aid == "0":
                aid = ""

            out.append(
                {
                    "id": m.get("id", 0),
                    "stage": str(m.get("game_stage") or "赛事").strip(),
                    "stime": stime,
                    "time_text": time.strftime("%m-%d %H:%M", time.localtime(stime)) if stime else "",
                    "status": status,
                    "home_name": str(ht.get("title") or "待定").strip(),
                    "home_logo": _abs_logo(ht.get("logo") or ""),
                    "home_score": int(m.get("home_score") or 0),
                    "away_name": str(at.get("title") or "待定").strip(),
                    "away_logo": _abs_logo(at.get("logo") or ""),
                    "away_score": int(m.get("away_score") or 0),
                    "live_room": str(m.get("live_room") or rid),
                    "bvid": bvid,
                    "aid": aid,
                }
            )

        return {
            "code": 0,
            "data": {
                "matched": True,
                "season_id": best_sid,
                "season_title": season_title,
                "seasons": seasons_summary,
                "matches": out,
            },
        }

    # ------------------------------------------------------------------
    # Message Center (Unread, Reply, @Me, Likes, System Notify, Direct Messages)
    # ------------------------------------------------------------------
    @staticmethod
    def _fmt_msg_time(ts: int) -> str:
        if not ts:
            return ""
        now = time.time()
        diff = max(0, now - ts)
        if diff < 60:
            return "刚刚"
        if diff < 3600:
            return f"{int(diff // 60)}分钟前"
        if diff < 86400:
            return f"{int(diff // 3600)}小时前"
        lt = time.localtime(ts)
        now_lt = time.localtime(now)
        if lt.tm_year == now_lt.tm_year:
            return time.strftime("%m-%d %H:%M", lt)
        return time.strftime("%Y-%m-%d %H:%M", lt)

    @staticmethod
    def _extract_video_ref(item_obj: dict[str, Any]) -> tuple[str, str]:
        aid = ""
        bvid = ""
        uri = str(item_obj.get("uri") or "")
        bv_m = re.search(r"(BV[0-9A-Za-z]{10,})", uri, re.I)
        if bv_m:
            bvid = bv_m.group(1)
        av_m = re.search(r"/video/av(\d+)", uri, re.I)
        if av_m:
            aid = av_m.group(1)
        if not aid:
            biz_id = int(item_obj.get("business_id") or 0)
            subj = str(item_obj.get("subject_id") or "")
            if biz_id == 1 and subj.isdigit():
                aid = subj
        return aid, bvid

    @staticmethod
    def _parse_dm_content(msg_type: int, raw_content: str) -> dict[str, Any]:
        text = ""
        image_url = ""
        video_ref: dict[str, str] | None = None
        obj: dict[str, Any] = {}
        try:
            parsed = json.loads(raw_content or "{}")
            if isinstance(parsed, dict):
                obj = parsed
        except Exception:
            text = str(raw_content or "")

        if msg_type == 1:
            text = str(obj.get("content") or text or "")
        elif msg_type == 2:
            image_url = str(obj.get("url") or "")
            if image_url.startswith("//"):
                image_url = "https:" + image_url
            text = "[图片]"
        elif msg_type == 5:
            text = "撤回了一条消息"
        elif msg_type == 6:
            text = str(obj.get("text") or "[表情]")
        elif msg_type == 7:
            title = str(obj.get("title") or "分享内容")
            bvid = str(obj.get("bvid") or "")
            aid = str(obj.get("id") or "")
            cover = str(obj.get("thumb") or "")
            if cover.startswith("//"):
                cover = "https:" + cover
            text = f"[分享] {title}"
            if bvid or (aid and aid.isdigit()):
                video_ref = {"aid": aid, "bvid": bvid, "title": title, "cover": cover}
        elif msg_type in (10, 11, 12, 13, 18):
            title = str(obj.get("title") or obj.get("text") or obj.get("content") or "")
            text = title or "[卡片消息]"
        else:
            text = str(obj.get("content") or obj.get("text") or obj.get("title") or "[消息]")

        return {
            "msg_type": msg_type,
            "text": text,
            "image_url": image_url,
            "video": video_ref,
        }

    def get_msg_unread(self) -> dict[str, Any]:
        if not self.is_logged_in:
            return {
                "code": 0,
                "data": {"reply": 0, "at": 0, "like": 0, "sys_msg": 0, "dm": 0, "total": 0},
            }
        r1 = self._request_json(
            "https://api.bilibili.com/x/msgfeed/unread",
            use_web_ua=True,
            use_cookie=True,
            timeout=8,
        )
        r2 = self._request_json(
            "https://api.vc.bilibili.com/session_svr/v1/session_svr/single_unread",
            use_web_ua=True,
            use_cookie=True,
            timeout=8,
        )
        d1 = r1.get("data") or {} if r1.get("code") == 0 else {}
        d2 = r2.get("data") or {} if r2.get("code") == 0 else {}
        reply_n = int(d1.get("reply") or 0)
        at_n = int(d1.get("at") or 0)
        like_n = int(d1.get("like") or 0)
        sys_n = int(d1.get("sys_msg") or 0)
        dm_n = int(d2.get("follow_unread") or 0) + int(d2.get("unfollow_unread") or 0)
        return {
            "code": 0,
            "data": {
                "reply": reply_n,
                "at": at_n,
                "like": like_n,
                "sys_msg": sys_n,
                "dm": dm_n,
                "total": reply_n + at_n + like_n + sys_n + dm_n,
            },
        }

    def get_msg_feed(self, kind: str = "reply") -> dict[str, Any]:
        if not self.is_logged_in:
            return {"code": -101, "message": "请先扫码登录查看消息"}
        k = (kind or "reply").strip().lower()

        if k == "sys":
            res = self._request_json(
                "https://message.bilibili.com/x/sys-msg/query_user_notify",
                params={"page_size": "20", "build": "0", "mobi_app": "web"},
                use_web_ua=True,
                use_cookie=True,
            )
            if res.get("code") != 0:
                return res
            items = []
            for it in (res.get("data") or {}).get("system_notify_list") or []:
                items.append(
                    {
                        "id": str(it.get("id") or ""),
                        "title": str(it.get("title") or "系统通知"),
                        "content": str(it.get("content") or ""),
                        "time_text": str(it.get("time_at") or ""),
                    }
                )
            return {"code": 0, "data": {"items": items}}

        if k == "like":
            res = self._request_json(
                "https://api.bilibili.com/x/msgfeed/like",
                params={"build": "0", "mobi_app": "web"},
                use_web_ua=True,
                use_cookie=True,
            )
            if res.get("code") != 0:
                return res
            d = res.get("data") or {}
            raw_items = list((d.get("latest") or {}).get("items") or []) + list(
                (d.get("total") or {}).get("items") or []
            )
            items = []
            seen: set[str] = set()
            for it in raw_items:
                mid_id = str(it.get("id") or "")
                if mid_id and mid_id in seen:
                    continue
                if mid_id:
                    seen.add(mid_id)
                users = it.get("users") or []
                first_u = users[0] if users else {}
                names = [str(u.get("nickname") or "") for u in users[:2] if u.get("nickname")]
                counts = int(it.get("counts") or len(users) or 1)
                who = "、".join(names) + (f" 等 {counts} 人" if counts > len(names) else "")
                sub = it.get("item") or {}
                aid, bvid = self._extract_video_ref(sub)
                item_id = str(sub.get("item_id") or "")
                pid = str(sub.get("pid") or "")
                root_rpid = pid if (pid and pid != "0") else (item_id if item_id and item_id != "0" else "")
                target_rpid = item_id if (item_id and item_id != "0") else root_rpid
                cover = str(sub.get("image") or "")
                if cover.startswith("//"):
                    cover = "https:" + cover
                ts = int(it.get("like_time") or 0)
                items.append(
                    {
                        "id": mid_id,
                        "uid": str(first_u.get("mid") or ""),
                        "uname": who or "B站用户",
                        "avatar": str(first_u.get("avatar") or ""),
                        "action": f"赞了你的{sub.get('business') or '内容'}",
                        "content": str(sub.get("title") or sub.get("desc") or ""),
                        "source_title": str(sub.get("title") or ""),
                        "cover": cover,
                        "time_text": self._fmt_msg_time(ts),
                        "aid": aid,
                        "bvid": bvid,
                        "root_rpid": root_rpid,
                        "target_rpid": target_rpid,
                    }
                )
            return {"code": 0, "data": {"items": items}}

        endpoint = (
            "https://api.bilibili.com/x/msgfeed/at"
            if k == "at"
            else "https://api.bilibili.com/x/msgfeed/reply"
        )
        res = self._request_json(
            endpoint,
            params={"build": "0", "mobi_app": "web"},
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        items = []
        for it in (res.get("data") or {}).get("items") or []:
            u = it.get("user") or {}
            sub = it.get("item") or {}
            aid, bvid = self._extract_video_ref(sub)
            rid_raw = str(sub.get("root_id") or "")
            sid_raw = str(sub.get("source_id") or "")
            tid_raw = str(sub.get("target_id") or "")
            root_rpid = (
                rid_raw
                if (rid_raw and rid_raw != "0")
                else (tid_raw if (tid_raw and tid_raw != "0") else sid_raw)
            )
            target_rpid = sid_raw if (sid_raw and sid_raw != "0") else root_rpid
            cover = str(sub.get("image") or "")
            if cover.startswith("//"):
                cover = "https:" + cover
            ts = int(it.get("reply_time") or it.get("at_time") or 0)
            items.append(
                {
                    "id": str(it.get("id") or ""),
                    "uid": str(u.get("mid") or ""),
                    "uname": str(u.get("nickname") or "B站用户"),
                    "avatar": str(u.get("avatar") or ""),
                    "action": (
                        f"在{sub.get('business') or '评论'}中 @ 了你"
                        if k == "at"
                        else f"回复了你的{sub.get('business') or '评论'}"
                    ),
                    "content": str(sub.get("source_content") or ""),
                    "quote": str(sub.get("target_reply_content") or sub.get("root_reply_content") or ""),
                    "source_title": str(sub.get("title") or ""),
                    "cover": cover,
                    "time_text": self._fmt_msg_time(ts),
                    "aid": aid,
                    "bvid": bvid,
                    "root_rpid": root_rpid,
                    "target_rpid": target_rpid,
                }
            )
        return {"code": 0, "data": {"items": items}}

    def locate_comment(
        self, aid: str, root_rpid: str, target_rpid: str = ""
    ) -> dict[str, Any]:
        if not aid or not root_rpid:
            return {"code": -400, "message": "缺少评论定位参数"}

        def _fetch_page(pn: int) -> dict[str, Any]:
            return self._request_json(
                "https://api.bilibili.com/x/v2/reply/reply",
                params={
                    "type": "1",
                    "oid": str(aid),
                    "root": str(root_rpid),
                    "pn": str(pn),
                    "ps": "20",
                },
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )

        res = _fetch_page(1)
        if res.get("code") != 0 or not (res.get("data") or {}).get("root"):
            return res

        data = res["data"]
        root_obj = data["root"]
        sub_raw = list(data.get("replies") or [])
        page_info = data.get("page") or {}
        total_cnt = int(page_info.get("count") or len(sub_raw))
        tgt = str(target_rpid or "").strip()

        # If target sub-reply is not on page 1, check last page (recent replies) and page 2
        if tgt and tgt != str(root_obj.get("rpid") or "") and total_cnt > 20:
            has_tgt = any(str(sr.get("rpid") or "") == tgt for sr in sub_raw)
            if not has_tgt:
                last_pn = max(2, (total_cnt + 19) // 20)
                cand_pages = []
                for p in (last_pn, last_pn - 1, 2):
                    if p >= 2 and p not in cand_pages:
                        cand_pages.append(p)
                for p in cand_pages:
                    rp = _fetch_page(p)
                    if rp.get("code") == 0:
                        arr = (rp.get("data") or {}).get("replies") or []
                        if any(str(sr.get("rpid") or "") == tgt for sr in arr):
                            sub_raw = list(arr)
                            break

        def _fmt_emotes(content_obj: dict[str, Any]) -> dict[str, Any]:
            return {
                k: {
                    "url": v["url"],
                    "size": int((v.get("meta") or {}).get("size", 1) or 1),
                }
                for k, v in (content_obj.get("emote") or {}).items()
                if isinstance(v, dict) and v.get("url")
            }

        member = root_obj.get("member") or {}
        content = root_obj.get("content") or {}
        pics = [
            p.get("img_src", "")
            for p in (content.get("pictures") or [])
            if isinstance(p, dict) and p.get("img_src")
        ]
        sub_replies = []
        for sr in sub_raw:
            sm = sr.get("member") or {}
            sc = sr.get("content") or {}
            sr_id = str(sr.get("rpid") or "")
            sr_medal, _ = self._extract_comment_badges(sm)
            sub_replies.append(
                {
                    "rpid": sr_id,
                    "mid": str(sm.get("mid") or ""),
                    "uname": sm.get("uname", ""),
                    "avatar": sm.get("avatar", ""),
                    "medal": sr_medal,
                    "message": sc.get("message", ""),
                    "emotes": _fmt_emotes(sc),
                    "like": sr.get("like", 0),
                    "ctime": sr.get("ctime", 0),
                    "location": str((sr.get("reply_control") or {}).get("location") or "").strip(),
                    "is_target": bool(tgt and sr_id == tgt),
                }
            )

        root_id_str = str(root_obj.get("rpid") or root_rpid)
        root_medal, root_cardbg = self._extract_comment_badges(member)
        formatted = {
            "rpid": root_id_str,
            "mid": str(member.get("mid") or ""),
            "uname": member.get("uname", ""),
            "avatar": member.get("avatar", ""),
            "level": (member.get("level_info") or {}).get("current_level", 0),
            "medal": root_medal,
            "cardbg": root_cardbg,
            "message": content.get("message", ""),
            "emotes": _fmt_emotes(content),
            "pictures": pics,
            "like": root_obj.get("like", 0),
            "rcount": total_cnt,
            "ctime": root_obj.get("ctime", 0),
            "location": str((root_obj.get("reply_control") or {}).get("location") or "").strip(),
            "is_located": True,
            "is_target": bool(not tgt or tgt == root_id_str),
            "sub_replies": sub_replies,
        }
        return {"code": 0, "data": {"reply": formatted}}

    def get_dm_sessions(self) -> dict[str, Any]:
        if not self.is_logged_in:
            return {"code": -101, "message": "请先扫码登录查看私信"}
        res = self._request_json(
            "https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions",
            params={
                "session_type": "1",
                "group_fold": "1",
                "unfollow_fold": "0",
                "sort_rule": "2",
                "size": "30",
            },
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        raw_sessions = (res.get("data") or {}).get("session_list") or []
        uids = [
            str(s.get("talker_id"))
            for s in raw_sessions
            if s.get("talker_id") and int(s.get("session_type", 1)) == 1
        ]
        cards_map: dict[str, dict[str, Any]] = {}
        if uids:
            cr = self._request_json(
                "https://api.vc.bilibili.com/account/v1/user/cards",
                params={"uids": ",".join(uids[:30])},
                use_web_ua=True,
                use_cookie=True,
            )
            if cr.get("code") == 0 and isinstance(cr.get("data"), list):
                for c in cr["data"]:
                    cards_map[str(c.get("mid") or "")] = c

        out = []
        for s in raw_sessions:
            if int(s.get("session_type", 1)) != 1:
                continue
            tid = str(s.get("talker_id") or "")
            if not tid:
                continue
            card = cards_map.get(tid) or {}
            acc_info = s.get("account_info") or {}
            last_msg = s.get("last_msg") or {}
            parsed = self._parse_dm_content(
                int(last_msg.get("msg_type") or 1),
                str(last_msg.get("content") or ""),
            )
            ts = int(last_msg.get("timestamp") or 0)
            face = str(card.get("face") or acc_info.get("pic_url") or "")
            if face.startswith("//"):
                face = "https:" + face
            uname = str(card.get("name") or acc_info.get("name") or f"用户 {tid}")
            out.append(
                {
                    "talker_id": tid,
                    "uname": uname,
                    "face": face,
                    "sign": str(card.get("sign") or ""),
                    "is_official": bool(acc_info) or int(s.get("system_msg_type") or 0) > 0,
                    "unread_count": int(s.get("unread_count") or 0),
                    "last_text": parsed["text"],
                    "last_ts": ts,
                    "time_text": self._fmt_msg_time(ts),
                }
            )
        return {"code": 0, "data": {"items": out}}

    def get_dm_messages(self, talker_id: str) -> dict[str, Any]:
        if not self.is_logged_in:
            return {"code": -101, "message": "请先扫码登录查看私信"}
        tid = str(talker_id or "").strip()
        if not tid:
            return {"code": -400, "message": "缺少会话对象"}
        res = self._request_json(
            "https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs",
            params={"talker_id": tid, "session_type": "1", "size": "40"},
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        raw_msgs = list((res.get("data") or {}).get("messages") or [])
        max_seq = int((res.get("data") or {}).get("max_seqno") or 0)
        # Mark session read asynchronously/best-effort
        if max_seq and self.cookies.get("bili_jct"):
            try:
                self._request_json(
                    "https://api.vc.bilibili.com/session_svr/v1/session_svr/update_ack",
                    params={
                        "talker_id": tid,
                        "session_type": "1",
                        "ack_seqno": str(max_seq),
                        "csrf": self.cookies["bili_jct"],
                        "csrf_token": self.cookies["bili_jct"],
                    },
                    method="POST",
                    use_web_ua=True,
                    use_cookie=True,
                    timeout=5,
                )
            except Exception:
                pass

        raw_msgs.reverse()  # chronological order
        out = []
        for m in raw_msgs:
            parsed = self._parse_dm_content(
                int(m.get("msg_type") or 1),
                str(m.get("content") or ""),
            )
            ts = int(m.get("timestamp") or 0)
            sender = str(m.get("sender_uid") or "")
            out.append(
                {
                    "msg_key": str(m.get("msg_key") or ""),
                    "sender_uid": sender,
                    "is_mine": sender == str(self.mid),
                    "msg_type": parsed["msg_type"],
                    "text": parsed["text"],
                    "image_url": parsed["image_url"],
                    "video": parsed["video"],
                    "time_text": self._fmt_msg_time(ts),
                }
            )
        return {"code": 0, "data": {"items": out}}

    def send_dm_message(self, talker_id: str, text: str) -> dict[str, Any]:
        if not self.is_logged_in or not self.cookies.get("bili_jct"):
            return {"code": -101, "message": "请先扫码登录发送私信"}
        tid = str(talker_id or "").strip()
        msg_text = (text or "").strip()
        if not tid or not msg_text:
            return {"code": -400, "message": "私信内容不能为空"}
        csrf = self.cookies["bili_jct"]
        dev_id = str(uuid.uuid4()).upper()
        params = {
            "msg[sender_uid]": str(self.mid),
            "msg[receiver_id]": tid,
            "msg[receiver_type]": "1",
            "msg[msg_type]": "1",
            "msg[msg_status]": "0",
            "msg[content]": json.dumps({"content": msg_text}, ensure_ascii=False),
            "msg[timestamp]": str(int(time.time())),
            "msg[new_face_version]": "0",
            "msg[dev_id]": dev_id,
            "from_firework": "0",
            "build": "0",
            "mobi_app": "web",
            "csrf": csrf,
            "csrf_token": csrf,
        }
        return self._request_json(
            "https://api.vc.bilibili.com/web_im/v1/web_im/send_msg",
            params=params,
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    # ------------------------------------------------------------------
    # Anime / Bangumi & Guochuang (PGC)
    # ------------------------------------------------------------------
    def get_anime_index(
        self,
        season_type: int = 1,
        order: int = 3,
        page: int = 1,
        is_finish: int = -1,
        season_status: int = -1,
        pagesize: int = 24,
    ) -> dict[str, Any]:
        st = int(season_type or 1)
        params: dict[str, Any] = {
            "season_type": str(st),
            "st": str(st),
            "type": "1",
            "order": str(order),
            "sort": "0",
            "page": str(max(1, int(page or 1))),
            "pagesize": str(max(1, min(30, int(pagesize or 24)))),
        }
        if int(is_finish) in (0, 1):
            params["is_finish"] = str(is_finish)
        if int(season_status) > 0:
            params["season_status"] = str(season_status)

        res = self._request_json(
            "https://api.bilibili.com/pgc/season/index/result",
            params=params,
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        d = res.get("data") or {}
        items = []
        for it in d.get("list") or []:
            first_ep = it.get("first_ep") or {}
            items.append(
                {
                    "season_id": str(it.get("season_id") or ""),
                    "media_id": str(it.get("media_id") or ""),
                    "ep_id": str(first_ep.get("ep_id") or ""),
                    "title": it.get("title") or "",
                    "subtitle": it.get("subTitle") or "",
                    "cover": it.get("cover") or "",
                    "score": str(it.get("score") or ""),
                    "index_show": it.get("index_show") or "",
                    "badge": it.get("badge") or "",
                    "order_text": it.get("order") or "",
                    "is_finish": int(it.get("is_finish") or 0),
                    "season_type": int(it.get("season_type") or st),
                }
            )
        return {
            "code": 0,
            "data": {
                "items": items,
                "has_next": bool(d.get("has_next")),
                "total": int(d.get("total") or 0),
            },
        }

    def get_anime_timeline(self, types: int = 1) -> dict[str, Any]:
        # types: 1 = 番剧, 4 = 国创, 0 = 番剧 + 国创合并
        type_list = [1, 4] if int(types or 0) == 0 else [int(types)]
        day_map: dict[str, dict[str, Any]] = {}
        day_order: list[str] = []
        for t in type_list:
            res = self._request_json(
                "https://api.bilibili.com/pgc/web/timeline",
                params={"types": str(t), "before": "3", "after": "3"},
                use_web_ua=True,
                use_cookie=True,
            )
            if res.get("code") != 0:
                if len(type_list) == 1:
                    return res
                continue
            for day in res.get("result") or []:
                date_key = str(day.get("date") or "")
                if not date_key:
                    continue
                if date_key not in day_map:
                    day_order.append(date_key)
                    day_map[date_key] = {
                        "date": date_key,
                        "day_of_week": int(day.get("day_of_week") or 1),
                        "is_today": bool(day.get("is_today")),
                        "episodes": [],
                    }
                for ep in day.get("episodes") or []:
                    day_map[date_key]["episodes"].append(
                        {
                            "season_id": str(ep.get("season_id") or ""),
                            "ep_id": str(ep.get("episode_id") or ""),
                            "title": ep.get("title") or "",
                            "cover": ep.get("cover") or ep.get("square_cover") or "",
                            "ep_cover": ep.get("ep_cover") or "",
                            "pub_index": ep.get("pub_index") or "",
                            "pub_time": ep.get("pub_time") or "",
                            "pub_ts": int(ep.get("pub_ts") or 0),
                            "published": bool(ep.get("published")),
                            "delay": bool(ep.get("delay")),
                            "delay_reason": ep.get("delay_reason") or "",
                            "kind": "国创" if t == 4 else "番剧",
                        }
                    )
        days = []
        for dk in day_order:
            d_obj = day_map[dk]
            d_obj["episodes"].sort(key=lambda x: (x.get("pub_time") or "", x.get("title") or ""))
            days.append(d_obj)
        return {"code": 0, "data": {"days": days}}

    def get_anime_follows(self, pn: int = 1, ps: int = 24, follow_type: int = 1) -> dict[str, Any]:
        if not self.mid or not self.cookie_header:
            return {"code": -101, "message": "请先扫码登录查看我的追番"}
        res = self._request_json(
            "https://api.bilibili.com/x/space/bangumi/follow/list",
            params={
                "vmid": str(self.mid),
                "type": str(follow_type),
                "pn": str(max(1, int(pn or 1))),
                "ps": str(max(1, min(30, int(ps or 24)))),
            },
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0:
            return res
        d = res.get("data") or {}
        items = []
        for it in d.get("list") or []:
            new_ep = it.get("new_ep") or {}
            items.append(
                {
                    "season_id": str(it.get("season_id") or ""),
                    "media_id": str(it.get("media_id") or ""),
                    "ep_id": str(new_ep.get("id") or ""),
                    "title": it.get("title") or "",
                    "subtitle": it.get("progress") or it.get("evaluate") or "",
                    "cover": it.get("cover") or "",
                    "score": "",
                    "index_show": new_ep.get("index_show") or (f"全{it.get('total_count')}话" if it.get("total_count") else ""),
                    "badge": it.get("badge") or "",
                    "order_text": it.get("progress") or it.get("season_type_name") or "",
                    "is_finish": int(it.get("is_finish") or 0),
                    "season_type": int(it.get("season_type") or 1),
                }
            )
        total = int(d.get("total") or 0)
        has_more = (int(pn) * int(ps)) < total
        return {"code": 0, "data": {"items": items, "has_next": has_more, "total": total}}

    def get_anime_season(self, season_id: str = "", ep_id: str = "") -> dict[str, Any]:
        params: dict[str, Any] = {}
        if ep_id:
            params["ep_id"] = str(ep_id)
        elif season_id:
            params["season_id"] = str(season_id)
        else:
            return {"code": -400, "message": "缺少 season_id 或 ep_id"}

        res = self._request_json(
            "https://api.bilibili.com/pgc/view/web/season",
            params=params,
            use_web_ua=True,
            use_cookie=True,
        )
        if res.get("code") != 0 or not res.get("result"):
            return res
        r = res["result"]
        user_st = r.get("user_status") or {}
        progress = user_st.get("progress") or {}
        rating = r.get("rating") or {}
        stat = r.get("stat") or {}
        up_info = r.get("up_info") or {}

        episodes = []
        for ep in r.get("episodes") or []:
            ep_num = str(ep.get("title") or "")
            long_t = str(ep.get("long_title") or "")
            dur_ms = int(ep.get("duration") or 0)
            episodes.append(
                {
                    "ep_id": str(ep.get("id") or ep.get("ep_id") or ""),
                    "aid": str(ep.get("aid") or ""),
                    "bvid": ep.get("bvid") or "",
                    "cid": str(ep.get("cid") or ""),
                    "title": ep_num,
                    "long_title": long_t,
                    "show_title": ep.get("show_title") or (f"第{ep_num}话 {long_t}".strip() if ep_num.isdigit() else f"{ep_num} {long_t}".strip()),
                    "cover": ep.get("cover") or r.get("cover") or "",
                    "badge": ep.get("badge") or "",
                    "duration_sec": dur_ms // 1000 if dur_ms > 1000 else dur_ms,
                }
            )

        seasons = [
            {
                "season_id": str(s.get("season_id") or ""),
                "season_title": s.get("season_title") or "",
                "badge": s.get("badge") or "",
            }
            for s in (r.get("seasons") or [])
            if s.get("season_id")
        ]

        return {
            "code": 0,
            "data": {
                "season_id": str(r.get("season_id") or ""),
                "media_id": str(r.get("media_id") or ""),
                "title": r.get("title") or "",
                "season_title": r.get("season_title") or "",
                "cover": r.get("cover") or "",
                "evaluate": r.get("evaluate") or "",
                "styles": r.get("styles") or [],
                "areas": [a.get("name") for a in (r.get("areas") or []) if a.get("name")],
                "score": rating.get("score") or "",
                "score_count": rating.get("count") or 0,
                "stat": {
                    "view": stat.get("views") or 0,
                    "danmaku": stat.get("danmakus") or 0,
                    "coin": stat.get("coins") or 0,
                    "favorite": stat.get("favorites") or 0,
                    "like": stat.get("likes") or 0,
                    "follow_text": stat.get("follow_text") or "",
                },
                "followed": bool(user_st.get("follow") == 1),
                "last_ep_id": str(progress.get("last_ep_id") or ""),
                "last_time": int(progress.get("last_time") or 0),
                "new_ep_desc": (r.get("new_ep") or {}).get("desc") or "",
                "up_info": {
                    "mid": str(up_info.get("mid") or ""),
                    "name": up_info.get("uname") or "哔哩哔哩番剧",
                    "face": up_info.get("avatar") or r.get("square_cover") or r.get("cover") or "",
                },
                "seasons": seasons,
                "episodes": episodes,
            },
        }

    def follow_anime(self, season_id: str, follow: bool = True) -> dict[str, Any]:
        if not self.cookie_header:
            return {"code": -101, "message": "请先扫码登录再追番"}
        csrf = self._get_csrf()
        if not csrf:
            return {"code": -111, "message": "缺少登录态校验信息，请重新登录"}
        url = (
            "https://api.bilibili.com/pgc/web/follow/add"
            if follow
            else "https://api.bilibili.com/pgc/web/follow/del"
        )
        return self._request_json(
            url,
            params={"season_id": str(season_id), "csrf": csrf},
            method="POST",
            use_web_ua=True,
            use_cookie=True,
        )

    # ------------------------------------------------------------------
    # Short-Video Music Recognition (Bilibili BGM + Shazam Fingerprint)
    # ------------------------------------------------------------------
    def _get_music_cache(self) -> OrderedDict:
        cache = getattr(self, "_music_cache", None)
        if cache is None:
            cache = OrderedDict()
            self._music_cache = cache
        return cache

    def _put_music_cache(self, key: str, value: dict[str, Any]) -> None:
        if not key:
            return
        cache = self._get_music_cache()
        cache[key] = value
        cache.move_to_end(key)
        while len(cache) > 120:
            cache.popitem(last=False)

    def get_video_bgm(self, aid: str, cid: str = "") -> dict[str, Any]:
        aid_s = str(aid or "").strip()
        cid_s = str(cid or "").strip()
        if not aid_s:
            return {"code": -400, "message": "缺少 aid"}

        cache_key = f"{aid_s}_{cid_s}"
        cached = self._get_music_cache().get(cache_key)
        if cached and cached.get("found"):
            return {"code": 0, "data": cached}

        if not cid_s:
            view = self._request_json(
                "https://api.bilibili.com/x/web-interface/view",
                params={"aid": aid_s},
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )
            if view.get("code") == 0 and view.get("data"):
                cid_s = str(view["data"].get("cid") or "")

        if not cid_s:
            return {"code": 0, "data": {"found": False}}

        pv2 = self._request_json(
            "https://api.bilibili.com/x/player/wbi/v2",
            params={"aid": aid_s, "cid": cid_s},
            use_web_ua=True,
            use_cookie=True,
            use_wbi=True,
            timeout=8,
        )
        bgm = ((pv2.get("data") or {}).get("bgm_info") or {}) if pv2.get("code") == 0 else {}
        if not bgm:
            pv2_fb = self._request_json(
                "https://api.bilibili.com/x/player/v2",
                params={"aid": aid_s, "cid": cid_s},
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )
            bgm = ((pv2_fb.get("data") or {}).get("bgm_info") or {}) if pv2_fb.get("code") == 0 else {}
        music_id = str(bgm.get("music_id") or "").strip()
        raw_title = str(bgm.get("music_title") or "").strip()
        jump_url = str(bgm.get("jump_url") or "").strip()

        if not music_id and not raw_title:
            return {"code": 0, "data": {"found": False}}

        # Clean Bilibili prefix like "发现《Song Name》"
        clean_title = re.sub(r"^发现[《「『](.+)[》」』]$", r"\1", raw_title).strip() or raw_title
        info: dict[str, Any] = {
            "found": True,
            "source": "bilibili",
            "music_id": music_id,
            "title": clean_title,
            "artist": "",
            "album": "",
            "cover": "",
            "mv_aid": "",
            "mv_bvid": "",
            "jump_url": jump_url,
            "listen_pv": 0,
            "music_relation": 0,
        }

        if music_id:
            det = self._request_json(
                "https://api.bilibili.com/x/copyright-music-publicity/bgm/detail",
                params={"music_id": music_id},
                use_web_ua=True,
                use_cookie=True,
                timeout=8,
            )
            if det.get("code") == 0 and det.get("data"):
                dd = det["data"]
                info["title"] = str(dd.get("music_title") or info["title"]).strip()
                raw_artist = dd.get("origin_artist") or dd.get("origin_artist_list") or ""
                if isinstance(raw_artist, list):
                    info["artist"] = " / ".join(str(x).strip() for x in raw_artist if str(x).strip())
                else:
                    info["artist"] = str(raw_artist).strip()
                info["album"] = str(dd.get("album") or "").strip()
                info["cover"] = str(dd.get("mv_cover") or "").strip()
                mv_aid = dd.get("mv_aid") or 0
                info["mv_aid"] = str(mv_aid) if mv_aid else ""
                info["mv_bvid"] = str(dd.get("mv_bvid") or "").strip()
                info["listen_pv"] = int(dd.get("listen_pv") or 0)
                info["music_relation"] = int(dd.get("music_relation") or 0)

        self._put_music_cache(f"{aid_s}_{cid_s}", info)
        return {"code": 0, "data": info}

    def recognize_music_shazam(
        self,
        signature_uri: str,
        sample_ms: int = 5000,
        aid: str = "",
        cid: str = "",
        manual: bool = False,
    ) -> dict[str, Any]:
        sig = str(signature_uri or "").strip()
        if not sig.startswith("data:audio/vnd.shazam.sig;base64,"):
            return {"code": -400, "message": "无效的音频声纹数据"}

        # Return cached result immediately if already identified
        if aid and cid and not manual:
            cached = self._get_music_cache().get(f"{aid}_{cid}")
            if cached and cached.get("found"):
                return {"code": 0, "data": cached}

        now = time.time()
        shazam_state = getattr(self, "_shazam_rl", None)
        if shazam_state is None:
            shazam_state = {
                "direct_until": 0.0,
                "proxy_until": 0.0,
                "last_auto_ts": 0.0,
                "ua_idx": 0,
            }
            self._shazam_rl = shazam_state

        # Prefer direct connection first (faster + clean residential IP, avoids shared proxy 429),
        # automatically failover to proxy session if direct is rate-limited or unreachable.
        routes: list[tuple[str, requests.Session]] = []
        direct_ready = now >= shazam_state["direct_until"]
        proxy_ready = now >= shazam_state["proxy_until"]
        if direct_ready:
            routes.append(("direct", self._http_direct))
        if proxy_ready:
            routes.append(("proxy", self._http))

        if not routes:
            wait_s = max(1, int(min(shazam_state["direct_until"], shazam_state["proxy_until"]) - now) + 1)
            if not manual:
                return {
                    "code": -429,
                    "retry_after": wait_s,
                    "message": f"识曲频率受限，约 {wait_s} 秒后自动恢复",
                }
            # Manual user clicks still try whichever route cools down sooner
            if shazam_state["direct_until"] <= shazam_state["proxy_until"]:
                routes = [("direct", self._http_direct), ("proxy", self._http)]
            else:
                routes = [("proxy", self._http), ("direct", self._http_direct)]

        # Gentle pacing on background auto-recognition so fast browsing never burns Shazam's 5-req burst window
        if not manual:
            gap = now - shazam_state["last_auto_ts"]
            if 0.0 <= gap < 2.2:
                time.sleep(2.2 - gap)
            shazam_state["last_auto_ts"] = time.time()

        shazam_uas = (
            "Shazam/15.20.0 (iPhone; iOS 17.4; Scale/3.00)",
            "Shazam/16.1.0 (iPhone; iOS 18.1; Scale/3.00)",
            "Dalvik/2.1.0 (Linux; U; Android 13; Pixel 7 Build/TQ3A.230805.001)",
            "Dalvik/2.1.0 (Linux; U; Android 14; SM-S918B Build/UP1A.231005.007)",
        )
        ua = shazam_uas[shazam_state["ua_idx"] % len(shazam_uas)]
        shazam_state["ua_idx"] += 1

        now_ms = int(time.time() * 1000)
        payload = {
            "geolocation": {"altitude": 300, "latitude": 39.9, "longitude": 116.4},
            "signature": {
                "samplems": max(1500, min(15000, int(sample_ms or 5000))),
                "timestamp": now_ms,
                "uri": sig,
            },
            "timestamp": now_ms,
            "timezone": "Asia/Shanghai",
        }
        headers = {
            "User-Agent": ua,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        }
        params = {
            "sync": "true",
            "webv3": "true",
            "sampling": "true",
            "connected": "",
            "shazamapiversion": "v3",
            "sharehub": "true",
            "video": "v3",
        }

        data: dict[str, Any] | None = None
        saw_429 = False
        last_err = ""
        for route_name, sess in routes:
            url = (
                "https://amp.shazam.com/discovery/v5/zh-CN/CN/iphone/-/tag/"
                f"{str(uuid.uuid4()).upper()}/{str(uuid.uuid4()).upper()}"
            )
            try:
                r = sess.post(url, params=params, json=payload, headers=headers, timeout=10)
            except Exception as exc:
                last_err = str(exc)
                continue

            if r.status_code == 429:
                saw_429 = True
                shazam_state[f"{route_name}_until"] = time.time() + 22.0
                continue
            if r.status_code >= 500:
                last_err = f"HTTP {r.status_code}"
                continue
            try:
                parsed = r.json()
            except Exception as exc:
                last_err = f"HTTP {r.status_code} 响应异常: {exc}"
                if r.status_code in (403, 429):
                    saw_429 = True
                    shazam_state[f"{route_name}_until"] = time.time() + 22.0
                continue
            if isinstance(parsed, dict):
                data = parsed
                shazam_state[f"{route_name}_until"] = 0.0
                break

        if data is None:
            if saw_429:
                wait_s = max(
                    5,
                    int(min(shazam_state["direct_until"], shazam_state["proxy_until"]) - time.time()) + 1,
                )
                return {
                    "code": -429,
                    "retry_after": wait_s,
                    "message": f"识曲请求较频繁，请约 {wait_s} 秒后重试",
                }
            return {"code": -502, "message": f"识曲服务连接失败: {last_err or '网络不可用'}"}

        track = data.get("track")
        if not isinstance(track, dict) or not track.get("title"):
            return {"code": 0, "data": {"found": False}}

        images = track.get("images") or {}
        cover = str(images.get("coverarthq") or images.get("coverart") or "").strip()
        album = ""
        lyrics_preview = ""
        for sec in track.get("sections") or []:
            if not isinstance(sec, dict):
                continue
            if sec.get("type") == "SONG":
                for m in sec.get("metadata") or []:
                    if isinstance(m, dict) and m.get("title") in ("专辑", "Album"):
                        album = str(m.get("text") or "").strip()
            elif sec.get("type") == "LYRICS" and not lyrics_preview:
                lines = [str(x).strip() for x in (sec.get("text") or []) if str(x).strip()]
                if lines:
                    lyrics_preview = " / ".join(lines[:3])

        genre = str((track.get("genres") or {}).get("primary") or "").strip()
        info = {
            "found": True,
            "source": "shazam",
            "track_id": str(track.get("key") or ""),
            "title": str(track.get("title") or "").strip(),
            "artist": str(track.get("subtitle") or "").strip(),
            "album": album,
            "genre": genre,
            "cover": cover,
            "jump_url": str(track.get("url") or "").strip(),
            "lyrics_preview": lyrics_preview,
            "mv_aid": "",
            "mv_bvid": "",
        }
        if aid and cid:
            self._put_music_cache(f"{aid}_{cid}", info)
        return {"code": 0, "data": info}

    def get_mpd(self, key: str) -> str:
        cache = getattr(self, "_mpd_cache", {})
        return cache.get(key, "")

    def get_dash_track(self, key: str, kind: str) -> list[str]:
        tracks = getattr(self, "_dash_tracks", {})
        pair = tracks.get(key)
        if not pair:
            return []
        if kind == "video":
            val = pair[0]
        elif kind == "recog" and len(pair) >= 3:
            val = pair[2] or pair[1]
        else:
            val = pair[1]
        return val if isinstance(val, list) else ([val] if val else [])

    # ------------------------------------------------------------------
    # External Deep Link & b23.tv Short Link Resolution (QQ / Browser)
    # ------------------------------------------------------------------
    @staticmethod
    def unwrap_external_redirect_url(raw_text: str) -> str:
        """Unwrap bilipc://, QQ safe-jump (c.pc.qq.com), WeChat jump, and Bilibili QQ mini-program URLs."""
        cur = str(raw_text or "").strip()
        if not cur:
            return ""
        for _ in range(4):
            prev = cur
            low = cur.lower()
            if low.startswith("bilipc://"):
                p_custom = urllib.parse.urlparse(cur)
                qs_c = urllib.parse.parse_qs(p_custom.query)
                inner = (qs_c.get("url") or [""])[0].strip()
                if inner:
                    cur = urllib.parse.unquote(inner)
                    continue
                host_c = (p_custom.hostname or "").lower()
                tail_c = p_custom.path.strip("/")
                if host_c in ("video", "av", "bv") and tail_c:
                    cur = f"https://www.bilibili.com/video/{tail_c}"
                elif host_c == "live" and tail_c.isdigit():
                    cur = f"https://live.bilibili.com/{tail_c}"
                elif host_c == "space" and tail_c.isdigit():
                    cur = f"https://space.bilibili.com/{tail_c}"
                elif host_c in ("anime", "bangumi") and tail_c:
                    cur = f"https://www.bilibili.com/bangumi/play/{tail_c}"
                break

            if not low.startswith(("http://", "https://")):
                break
            try:
                p = urllib.parse.urlparse(cur)
            except Exception:
                break
            host = (p.hostname or "").lower().rstrip(".")
            path = p.path or ""
            qs = urllib.parse.parse_qs(p.query)

            # 1. QQ / WeChat intermediate safety redirect wrappers (c.pc.qq.com/middlem.html?pfurl=...)
            if host in ("c.pc.qq.com", "weixin110.qq.com", "qm.qq.com") or host.endswith(".pc.qq.com"):
                extracted = ""
                for key in ("pfurl", "url", "jumpurl", "jump_url", "target", "redirect_url", "u"):
                    val = (qs.get(key) or [""])[0].strip()
                    if val:
                        # Handle double-encoded pfurl values from QQ
                        dec = val
                        for _d in range(2):
                            if dec.lower().startswith(("http://", "https://")):
                                break
                            dec = urllib.parse.unquote(dec)
                        if dec.lower().startswith(("http://", "https://")):
                            extracted = dec
                            break
                        if re.match(r"^(?:www\.|m\.|live\.|space\.)?bilibili\.com/|b23\.tv/", dec, re.IGNORECASE):
                            extracted = "https://" + dec
                            break
                if extracted:
                    cur = extracted
                    continue

            # 2. Bilibili QQ Mini-Program share URL: https://m.q.qq.com/a/p/1109937557?s=pages%2Fvideo%2Fvideo%3Favid%3D...
            if host in ("m.q.qq.com", "q.qq.com") and ("/1109937557" in path or "bilibili" in cur.lower()):
                raw_s = (qs.get("s") or qs.get("path") or qs.get("page") or [""])[0].strip()
                dec_s = urllib.parse.unquote(raw_s)
                if "%" in dec_s:
                    dec_s = urllib.parse.unquote(dec_s)
                inner_qs = urllib.parse.parse_qs(dec_s.split("?", 1)[1]) if "?" in dec_s else {}
                m_bv = re.search(r"\b(BV[0-9A-Za-z]{10})\b", dec_s)
                if m_bv:
                    cur = f"https://www.bilibili.com/video/{m_bv.group(1)}"
                    continue
                avid = (inner_qs.get("avid") or inner_qs.get("aid") or qs.get("avid") or qs.get("aid") or [""])[0].strip()
                if avid.isdigit():
                    cur = f"https://www.bilibili.com/video/av{avid}"
                    continue
                room = (inner_qs.get("roomid") or inner_qs.get("room_id") or inner_qs.get("cid") or [""])[0].strip()
                if "live" in dec_s.lower() and room.isdigit():
                    cur = f"https://live.bilibili.com/{room}"
                    continue
                ep = (inner_qs.get("ep_id") or inner_qs.get("epid") or [""])[0].strip()
                if ep.isdigit():
                    cur = f"https://www.bilibili.com/bangumi/play/ep{ep}"
                    continue
                ss = (inner_qs.get("season_id") or inner_qs.get("ssid") or [""])[0].strip()
                if ss.isdigit():
                    cur = f"https://www.bilibili.com/bangumi/play/ss{ss}"
                    continue
                mid = (inner_qs.get("mid") or inner_qs.get("vmid") or [""])[0].strip()
                if mid.isdigit():
                    cur = f"https://space.bilibili.com/{mid}"
                    continue
                m_inner_url = re.search(r"https?://[^\s\"'<>]+", dec_s, re.IGNORECASE)
                if m_inner_url:
                    cur = m_inner_url.group(0)
                    continue

            if cur == prev:
                break
        return cur

    def resolve_bilibili_link(self, raw_text: str) -> dict[str, Any]:
        """Resolve QQ/WeChat/browser Bilibili URLs, b23.tv short links, or bare BV/av IDs."""
        text = str(raw_text or "").strip()
        if not text:
            return {"code": -400, "message": "未提供链接"}

        text = self.unwrap_external_redirect_url(text)

        # Extract embedded URL from QQ/WeChat share text (e.g. "【标题】 https://b23.tv/xxxx")
        m_url = re.search(r"https?://[^\s\"'<>，。！？）】》]+", text, re.IGNORECASE)
        target_url = m_url.group(0).rstrip(".,;:!?)]}>，。！？）】》") if m_url else ""
        if target_url:
            target_url = self.unwrap_external_redirect_url(target_url)

        # Allowlist for short-link redirect resolution (prevents SSRF)
        short_hosts = ("b23.tv", "acg.tv", "bili2233.cn", "b22.top", "bili22.cn", "bili23.cn", "bili33.cn", "m.q.qq.com")
        allowed_bili_suffixes = (
            "bilibili.com",
            "b23.tv",
            "acg.tv",
            "bili2233.cn",
            "b22.top",
            "bili22.cn",
            "bili23.cn",
            "bili33.cn",
            "m.q.qq.com",
            "q.qq.com",
            "c.pc.qq.com",
        )

        def _is_allowed_bili_host(u: str) -> bool:
            try:
                pu = urllib.parse.urlparse(u)
                h = (pu.hostname or "").lower().rstrip(".")
                return pu.scheme in ("http", "https") and any(
                    h == s or h.endswith("." + s) for s in allowed_bili_suffixes
                )
            except Exception:
                return False

        # Resolve b23.tv / acg.tv / m.q.qq.com short link manually step-by-step (staying inside allowed domains)
        if target_url:
            parsed_u = urllib.parse.urlparse(target_url)
            host_u = (parsed_u.hostname or "").lower().rstrip(".")
            if any(host_u == sh or host_u.endswith("." + sh) for sh in short_hosts):
                cur_u = target_url
                headers = {"User-Agent": WEB_UA, "Accept": "text/html,*/*;q=0.8"}
                for _ in range(6):
                    unwrapped = self.unwrap_external_redirect_url(cur_u)
                    if unwrapped != cur_u and _is_allowed_bili_host(unwrapped):
                        cur_u = unwrapped
                        u_host = (urllib.parse.urlparse(cur_u).hostname or "").lower().rstrip(".")
                        if not any(u_host == sh or u_host.endswith("." + sh) for sh in short_hosts):
                            break
                    resp = None
                    for sess in (self._http_direct, self._http):
                        try:
                            resp = sess.get(cur_u, headers=headers, allow_redirects=False, timeout=6)
                            break
                        except Exception:
                            continue
                    if resp is None:
                        break
                    loc = (resp.headers.get("Location") or "").strip()
                    try:
                        resp.close()
                    except Exception:
                        pass
                    if not loc:
                        break
                    nxt = self.unwrap_external_redirect_url(urllib.parse.urljoin(cur_u, loc))
                    if not _is_allowed_bili_host(nxt):
                        break
                    cur_u = nxt
                    nxt_host = (urllib.parse.urlparse(cur_u).hostname or "").lower().rstrip(".")
                    if not any(nxt_host == sh or nxt_host.endswith("." + sh) for sh in short_hosts):
                        break
                target_url = self.unwrap_external_redirect_url(cur_u)

        probe = target_url or text
        parsed = urllib.parse.urlparse(target_url) if target_url else None
        host = (parsed.hostname or "").lower().rstrip(".") if parsed else ""
        path = (parsed.path or "") if parsed else ""
        qs = urllib.parse.parse_qs(parsed.query) if parsed else {}

        # Optional timestamp & multi-part page
        start_sec = 0
        raw_t = (qs.get("t") or qs.get("start_progress") or [""])[0].strip()
        if raw_t:
            try:
                val = float(raw_t)
                # start_progress from mobile share links is often milliseconds
                if "start_progress" in qs and val > 10000:
                    val = val / 1000.0
                start_sec = max(0, int(val))
            except Exception:
                start_sec = 0
        part_num = 1
        raw_p = (qs.get("p") or [""])[0].strip()
        if raw_p.isdigit():
            part_num = max(1, int(raw_p))

        # 1. Live room: https://live.bilibili.com/12345 or /h5/12345
        if host == "live.bilibili.com" or host.endswith(".live.bilibili.com"):
            m_live = re.search(r"/(?:h5/|blanc/)?(\d+)", path)
            if m_live:
                return {
                    "code": 0,
                    "data": {
                        "type": "live",
                        "room_id": m_live.group(1),
                        "url": target_url,
                    },
                }

        # 2. UP Space: https://space.bilibili.com/12345 or m.bilibili.com/space/12345
        if host == "space.bilibili.com":
            m_sp = re.search(r"/(\d+)", path)
            if m_sp:
                return {
                    "code": 0,
                    "data": {"type": "space", "mid": m_sp.group(1), "url": target_url},
                }
        m_msp = re.search(r"bilibili\.com/space/(\d+)", probe, re.IGNORECASE)
        if m_msp:
            return {
                "code": 0,
                "data": {"type": "space", "mid": m_msp.group(1), "url": target_url or probe},
            }

        # 3. Bangumi / Anime: /bangumi/play/ep123 or /bangumi/play/ss123 or b23.tv/ep123
        m_ep = re.search(r"(?:/bangumi/play/|b23\.tv/)ep(\d+)", probe, re.IGNORECASE)
        if m_ep:
            return {
                "code": 0,
                "data": {"type": "anime", "ep_id": m_ep.group(1), "season_id": "", "url": target_url or probe},
            }
        m_ss = re.search(r"(?:/bangumi/play/|b23\.tv/)ss(\d+)", probe, re.IGNORECASE)
        if m_ss:
            return {
                "code": 0,
                "data": {"type": "anime", "ep_id": "", "season_id": m_ss.group(1), "url": target_url or probe},
            }

        # 4. Standard Video (BV or av)
        m_bv = re.search(r"\b(BV[0-9A-Za-z]{10})\b", probe)
        if m_bv:
            return {
                "code": 0,
                "data": {
                    "type": "video",
                    "bvid": m_bv.group(1),
                    "aid": "",
                    "p": part_num,
                    "t": start_sec,
                    "url": target_url or f"https://www.bilibili.com/video/{m_bv.group(1)}",
                },
            }
        m_av = re.search(r"(?:video/|b23\.tv/|\b)av(\d+)\b", probe, re.IGNORECASE)
        if m_av:
            return {
                "code": 0,
                "data": {
                    "type": "video",
                    "bvid": "",
                    "aid": m_av.group(1),
                    "p": part_num,
                    "t": start_sec,
                    "url": target_url or f"https://www.bilibili.com/video/av{m_av.group(1)}",
                },
            }
        # Query param ?bvid=... or ?aid=...
        q_bv = (qs.get("bvid") or [""])[0].strip()
        q_aid = (qs.get("aid") or [""])[0].strip()
        if q_bv or q_aid.isdigit():
            return {
                "code": 0,
                "data": {
                    "type": "video",
                    "bvid": q_bv,
                    "aid": q_aid if q_aid.isdigit() else "",
                    "p": part_num,
                    "t": start_sec,
                    "url": target_url,
                },
            }

        return {"code": -404, "message": "未识别到支持的 B 站视频 / 番剧 / 直播 / UP 主链接", "data": {"type": "unknown", "url": target_url or probe}}

    def find_video_by_title_and_up(self, title: str, up_name: str = "") -> dict[str, Any]:
        """Find the exact Bilibili video matching a title and optional UP name (used by QQ Mini-Program bridge)."""
        import difflib

        raw_title = str(title or "").strip()
        raw_up = str(up_name or "").strip()
        if not raw_title:
            return {"code": -400, "message": "缺少视频标题"}

        def _norm(s: str) -> str:
            s = re.sub(r"<[^>]+>", "", str(s or ""))
            s = re.sub(r"[\s\W_]+", "", s, flags=re.UNICODE)
            return s.lower()

        nt = _norm(raw_title)
        nu = _norm(raw_up)
        if not nt:
            return {"code": -400, "message": "无效的视频标题"}

        def _score(cand_title: str, cand_up: str) -> tuple[float, float, float]:
            ct = _norm(cand_title)
            cu = _norm(cand_up)
            if not ct:
                return 0.0, 0.0, 0.0
            if ct == nt:
                tsim = 1.0
            elif len(nt) >= 5 and (nt in ct or ct in nt):
                tsim = 0.94
            else:
                tsim = difflib.SequenceMatcher(None, nt, ct).ratio()
            if not nu:
                usim = 0.0
                return tsim, tsim, usim
            if cu == nu:
                usim = 1.0
            elif len(nu) >= 2 and (nu in cu or cu in nu):
                usim = 0.9
            else:
                usim = difflib.SequenceMatcher(None, nu, cu).ratio()
            return tsim * 1.1 + usim * 0.9, tsim, usim

        candidates: list[dict[str, Any]] = []

        def _fetch_by_title() -> list[dict[str, Any]]:
            try:
                r = self.search_videos(raw_title, page=1)
                return list((r.get("data") or {}).get("items") or [])
            except Exception:
                return []

        def _fetch_by_up() -> list[dict[str, Any]]:
            if not raw_up:
                return []
            try:
                ures = self._request_json(
                    "https://api.bilibili.com/x/web-interface/wbi/search/type",
                    params={"search_type": "bili_user", "keyword": raw_up, "page": "1"},
                    use_web_ua=True,
                    use_cookie=True,
                    use_wbi=True,
                    timeout=6,
                )
                users = (ures.get("data") or {}).get("result") or []
                best_mid = ""
                best_uname = ""
                best_usim = 0.0
                for u in users[:6]:
                    uname = str(u.get("uname") or "").strip()
                    mid = str(u.get("mid") or "").strip()
                    if not mid or not uname:
                        continue
                    cu = _norm(uname)
                    sim = 1.0 if cu == nu else difflib.SequenceMatcher(None, nu, cu).ratio()
                    if sim > best_usim:
                        best_usim = sim
                        best_mid = mid
                        best_uname = uname
                if not best_mid or best_usim < 0.72:
                    return []
                vres = self.get_up_videos(best_mid, up_name=best_uname)
                items = list((vres.get("data") or {}).get("items") or [])
                # Check if title already matched on page 1; if not and cursor exists, fetch page 2 once
                has_hit = any(_score(it.get("title", ""), it.get("up_name", best_uname))[1] >= 0.85 for it in items)
                if not has_hit and items:
                    last_aid = str(items[-1].get("aid") or "")
                    if last_aid:
                        vres2 = self.get_up_videos(best_mid, aid=last_aid, up_name=best_uname)
                        items.extend((vres2.get("data") or {}).get("items") or [])
                return items
            except Exception:
                return []

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_title = pool.submit(_fetch_by_title)
            f_up = pool.submit(_fetch_by_up)
            candidates.extend(f_title.result())
            candidates.extend(f_up.result())

        best_item: dict[str, Any] | None = None
        best_total = 0.0
        best_tsim = 0.0
        best_usim = 0.0
        seen_ids: set[str] = set()
        for it in candidates:
            aid = str(it.get("aid") or "").strip()
            bvid = str(it.get("bvid") or "").strip()
            key = bvid or aid
            if not key or key in seen_ids:
                continue
            seen_ids.add(key)
            total, tsim, usim = _score(it.get("title", ""), it.get("up_name", ""))
            if total > best_total:
                best_total, best_tsim, best_usim = total, tsim, usim
                best_item = it

        # Strict acceptance threshold to prevent opening a wrong video
        accepted = False
        if best_item:
            if nu:
                accepted = (best_tsim >= 0.78 and best_usim >= 0.75) or (best_tsim >= 0.94 and best_usim >= 0.45)
            else:
                accepted = best_tsim >= 0.90

        if not accepted or not best_item:
            return {"code": -404, "message": f"未精确匹配到视频：{raw_title}"}

        return {
            "code": 0,
            "data": {
                "type": "video",
                "aid": str(best_item.get("aid") or ""),
                "bvid": str(best_item.get("bvid") or ""),
                "title": str(best_item.get("title") or ""),
                "up_name": str(best_item.get("up_name") or ""),
                "score": round(best_total, 3),
            },
        }


def _xml_esc(s: str) -> str:
    return (
        str(s)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _pick_fast_cdn_urls(track: dict[str, Any]) -> list[str]:
    """Return candidate CDN URLs ordered from fastest to slowest, prioritizing distinct hosts first."""
    candidates: list[str] = []
    base = track.get("baseUrl") or track.get("base_url") or track.get("url") or ""
    if base:
        candidates.append(base)
    for b in track.get("backupUrl") or track.get("backup_url") or []:
        if b and b not in candidates:
            candidates.append(b)

    def rank(u: str) -> int:
        host = (urllib.parse.urlparse(u).hostname or "").lower()
        if "mirrorhwo" in host or "hwo" in host or "mirrorcosov" in host or "akamai" in host:
            return 5
        if "mirrorcos" in host or "mirrorbd" in host or "mirrorali" in host or "estg" in host:
            return 0
        if "mirrorhw" in host:
            return 3
        if "upos-" in host and "bilivideo.com" in host:
            return 1
        if "mountaintoys.cn" in host:
            return 1
        if "mcdn" in host or "szbdyd" in host or "xycdn" in host:
            return 4
        return 2

    candidates.sort(key=rank)
    # Put one URL per distinct hostname first so mirror hedging & failover hit genuinely different CDNs.
    distinct: list[str] = []
    dups: list[str] = []
    seen_hosts: set[str] = set()
    for u in candidates:
        host = (urllib.parse.urlparse(u).hostname or "").lower()
        if host and host not in seen_hosts:
            seen_hosts.add(host)
            distinct.append(u)
        else:
            dups.append(u)
    return distinct + dups


def _pick_fast_cdn_url(track: dict[str, Any]) -> str:
    urls = _pick_fast_cdn_urls(track)
    return urls[0] if urls else ""


def _build_mpd_xml(
    duration: float,
    v: dict[str, Any],
    a: dict[str, Any],
    mpd_key: str,
) -> str:
    v_proxy = f"/proxy/dash/{mpd_key}/video.m4s"
    a_proxy = f"/proxy/dash/{mpd_key}/audio.m4s"

    v_sb = v.get("SegmentBase") or v.get("segment_base") or {}
    a_sb = a.get("SegmentBase") or a.get("segment_base") or {}
    v_init = v_sb.get("Initialization") or v_sb.get("initialization") or "0-999"
    v_idx = v_sb.get("indexRange") or v_sb.get("index_range") or "1000-2000"
    a_init = a_sb.get("Initialization") or a_sb.get("initialization") or "0-999"
    a_idx = a_sb.get("indexRange") or a_sb.get("index_range") or "1000-2000"

    v_mime = v.get("mimeType") or v.get("mime_type") or "video/mp4"
    a_mime = a.get("mimeType") or a.get("mime_type") or "audio/mp4"
    v_codecs = v.get("codecs") or "avc1.640028"
    a_codecs = a.get("codecs") or "mp4a.40.2"
    if str(a_codecs).lower() == "flac":
        a_codecs = "flac"
    v_bw = int(v.get("bandwidth") or 2000000)
    a_bw = int(a.get("bandwidth") or 128000)
    v_w = int(v.get("width") or 1920)
    v_h = int(v.get("height") or 1080)
    raw_fps = str(v.get("frameRate") or v.get("frame_rate") or "30").strip()
    if "/" in raw_fps:
        v_fps = raw_fps
    else:
        try:
            fval = float(raw_fps)
            if abs(fval - 119.88) < 0.25:
                v_fps = "120000/1001"
            elif 110.0 <= fval <= 126.0:
                v_fps = "120"
            elif abs(fval - 59.94) < 0.15:
                v_fps = "60000/1001"
            elif abs(fval - 29.97) < 0.15:
                v_fps = "30000/1001"
            elif abs(fval - 23.976) < 0.15:
                v_fps = "24000/1001"
            else:
                v_fps = str(max(1, int(round(fval))))
        except Exception:
            v_fps = "30"

    return f"""<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT{duration:.3f}S" minBufferTime="PT1.5S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period>
    <AdaptationSet mimeType="{_xml_esc(v_mime)}" segmentAlignment="true" startWithSAP="1">
      <Representation id="v0" bandwidth="{v_bw}" width="{v_w}" height="{v_h}" frameRate="{_xml_esc(v_fps)}" codecs="{_xml_esc(v_codecs)}">
        <BaseURL>{_xml_esc(v_proxy)}</BaseURL>
        <SegmentBase indexRange="{_xml_esc(v_idx)}">
          <Initialization range="{_xml_esc(v_init)}"/>
        </SegmentBase>
      </Representation>
    </AdaptationSet>
    <AdaptationSet mimeType="{_xml_esc(a_mime)}" segmentAlignment="true" startWithSAP="1">
      <Representation id="a0" bandwidth="{a_bw}" codecs="{_xml_esc(a_codecs)}">
        <BaseURL>{_xml_esc(a_proxy)}</BaseURL>
        <SegmentBase indexRange="{_xml_esc(a_idx)}">
          <Initialization range="{_xml_esc(a_init)}"/>
        </SegmentBase>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>"""


def _fmt_num(n: Any) -> str:
    try:
        v = int(n)
    except Exception:
        return str(n or "")
    if v >= 10000:
        return f"{v / 10000:.1f}万"
    return str(v)


def _fmt_dur(sec: Any) -> str:
    try:
        s = int(sec)
    except Exception:
        return ""
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    if h:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"
