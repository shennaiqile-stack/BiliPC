"""Offline checks for the merged episode, music and media routes."""
import json
import os
import tempfile
import urllib.request
from pathlib import Path
import threading
import unittest
from http.client import HTTPConnection
from unittest.mock import Mock, patch

import server


class IntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.BiliRequestHandler)
        cls.worker = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.worker.join(timeout=3)

    def request(self, path, body=None):
        conn = HTTPConnection(*self.httpd.server_address, timeout=4)
        try:
            if body is None:
                conn.request("GET", path)
            else:
                conn.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, response.headers, response.read()
        finally:
            conn.close()

    def test_video_brief_only_fetches_playback_metadata(self):
        view = {"aid": 123, "cid": 45, "pages": [{"cid": 45, "part": "P1"}]}
        with patch.object(server.client, "_request_json", return_value={"code": 0, "data": view}) as remote:
            data = json.loads(self.request("/api/video?bvid=BVtest&brief=1")[2])["data"]
            remote.assert_called_once()
            self.assertTrue(remote.call_args.args[0].endswith("/view"))
            self.assertEqual(remote.call_args.kwargs["params"], {"bvid": "BVtest"})
        self.assertEqual((data["aid"], data["cid"], data["pages"][0]["cid"]), ("123", "45", "45"))
        self.assertEqual((data["tags"], data["related"]), ([], []))

        view["rights"] = {"is_stein_gate": 1}
        with patch.object(server.client, "_request_json", side_effect=[
            {"code": 0, "data": view},
            {"code": 0, "data": {"interaction": {"graph_version": 7}}},
        ]) as remote:
            interactive = json.loads(self.request("/api/video?aid=123&brief=1")[2])["data"]
        self.assertTrue(interactive["is_interactive"])
        self.assertEqual(interactive["graph_version"], 7)
        self.assertTrue(remote.call_args.args[0].endswith("/x/player/v2"))

    def test_related_route_matches_full_detail_and_filters_blocked_uploaders(self):
        def remote(url, *, params, **kwargs):
            self.assertEqual(params, {"aid": "123"})
            if url.endswith("/view"):
                return {"code": 0, "data": {"aid": 123}}
            self.assertTrue(url.endswith("/archive/related"))
            return {"code": 0, "data": [
                {"aid": 1, "owner": {"mid": 99}},
                {"aid": 2, "cid": 4, "owner": {"mid": 5, "name": "UP"}, "ctime": 12},
            ]}

        tags = [{"tag_name": "标签"}]
        with tempfile.TemporaryDirectory() as folder, \
             patch.object(server, "BLOCKLIST", server.BlocklistManager(Path(folder))), \
             patch.object(server.client, "_request_json", side_effect=remote) as api, \
             patch.object(server.client, "get_video_tags", return_value=tags) as get_tags:
            server.BLOCKLIST.add("up", mid="99")
            full = json.loads(self.request("/api/video?aid=123")[2])["data"]
            separate = json.loads(self.request("/api/video/related?aid=123")[2])
            get_tags.assert_called_once_with("123")
            self.assertEqual(api.call_count, 3)
        self.assertEqual(full["tags"], tags)
        self.assertEqual(separate, {"code": 0, "data": {"related": full["related"]}})
        self.assertEqual([r["aid"] for r in full["related"]], ["2"])
        item = full["related"][0]
        self.assertEqual((item["cid"], item["up_id"], item["up_name"], item["pubdate"]), ("4", "5", "UP", 12))

    def test_video_status_overlaps_independent_requests(self):
        started = threading.Barrier(4, timeout=2)
        results = {"like": 1, "coins": {"multiply": 2}, "favoured": {"favoured": True}, "relation": {"attribute": 6}}

        def remote(url, *, params, **kwargs):
            key = url.rsplit("/", 1)[-1]
            self.assertEqual(params, {"fid": "8"} if key == "relation" else {"aid": "7"})
            started.wait()  # No request can finish until the other three have started.
            return {"code": 0, "data": results[key]}

        with patch.object(server.client, "cookies", {"test": "1"}), \
             patch.object(server.client, "_request_json", side_effect=remote):
            data = json.loads(self.request("/api/video/status?aid=7&up_mid=8")[2])["data"]
        self.assertEqual(data, {"liked": True, "coins": 2, "favoured": True, "following": True})

    def test_video_status_skips_unavailable_checks(self):
        with patch.object(server.client, "_request_json", return_value={"code": -1}) as remote:
            with patch.object(server.client, "cookies", {}):
                guest = server.client.get_video_user_status("7", "8")
                remote.assert_not_called()
            with patch.object(server.client, "cookies", {"test": "1"}):
                result = server.client.get_video_user_status("7", "invalid")
                self.assertEqual(remote.call_count, 3)
                self.assertFalse(any(c.args[0].endswith("/relation") for c in remote.call_args_list))
        self.assertEqual(result, guest)
        self.assertEqual(guest["data"], {"liked": False, "coins": 0, "favoured": False, "following": False})

    def test_episode_fallback_preserves_episode_and_preview(self):
        with patch.object(server.client, "_request_json", side_effect=[
            {"code": 0, "result": {"dash": {}, "is_preview": 1}},
            {"code": 0, "result": {"durl": [{"url": "https://test.bilivideo.com/preview.mp4"}],
                                    "quality": 64, "is_preview": 1}},
        ]) as remote:
            status, _, body = self.request("/api/playurl?aid=1&cid=20&ep_id=31&qn=120")
        self.assertEqual(status, 200)
        self.assertEqual(remote.call_count, 2)
        for call in remote.call_args_list:
            self.assertIn("/pgc/player/web/playurl", call.args[0])
            self.assertEqual(call.kwargs["params"]["ep_id"], "31")
        data = json.loads(body)["data"]
        self.assertTrue(data["is_preview"])
        self.assertEqual(data["mode"], "mp4")
        self.assertEqual(data["ep_id"], "31")

    def test_anime_filters_support_zero_and_default_invalid_numbers(self):
        with patch.object(server.client, "get_anime_index", return_value={"code": 0}) as index:
            status, _, _ = self.request("/api/anime/index?season_type=4&is_finish=0&page=bad")
        self.assertEqual(status, 200)
        index.assert_called_once_with(season_type=4, is_finish=0, season_status=-1, order=3, page=1)

    def test_episode_passes_audio_caps_and_quality(self):
        with patch.object(server.client, "get_play_url", return_value={"code": 0}) as play:
            status, _, _ = self.request("/api/playurl?ep_id=32&cid=8&qn=bad&audio_caps=flac%2Cec-3")
        self.assertEqual(status, 200)
        self.assertEqual(play.call_args.kwargs["ep_id"], "32")
        self.assertEqual(play.call_args.kwargs["audio_caps"], "flac,ec-3")
        self.assertEqual(play.call_args.kwargs["qn"], 80)

    def test_music_metadata_and_fingerprint_routes(self):
        with patch.object(server.client, "get_video_bgm", return_value={"code": 0}) as bgm:
            self.assertEqual(self.request("/api/story/music?aid=7&cid=9")[0], 200)
            bgm.assert_called_once_with(aid="7", cid="9")
        with patch.object(server.client, "recognize_music_shazam", return_value={"code": 0}) as music:
            self.assertEqual(self.request("/api/music/recognize", {"uri": "sample", "samplems": 7500,
                                                                      "aid": "7", "cid": "9"})[0], 200)
            music.assert_called_once_with(signature_uri="sample", sample_ms=7500, aid="7", cid="9", manual=False)

    def test_expired_links_and_end_of_range_do_not_penalize_mirrors(self):
        for code, expected in [(403, 403), (410, 403), (416, 416), (404, 404)]:
            with self.subTest(code=code):
                remote = Mock(status_code=code, headers={"Content-Range": "bytes */100"})
                with patch.object(server, "media_http_get", return_value=remote), patch.object(server, "mark_bad_host") as bad:
                    status, headers, body = self.request("/proxy/video?url=https://test.bilivideo.com/media")
                self.assertEqual(status, expected)
                bad.assert_not_called()
                self.assertEqual(body, b"")
                if code == 416:
                    self.assertEqual(headers["Content-Range"], "bytes */100")
                remote.close.assert_called_once()

    def test_media_forwards_first_available_bytes_before_the_tail(self):
        # The upstream will not deliver the tail until the downstream sees the prefix.
        allow_tail = threading.Event()
        remote = Mock(status_code=206, headers={"Content-Length": "8", "Content-Range": "bytes 0-7/8"})
        chunks = iter((b"head", b"tail", b""))

        def read1(size):
            data = next(chunks)
            if data == b"tail":
                allow_tail.wait(timeout=3)
            return data

        remote.raw.read1.side_effect = read1
        remote.raw.read.side_effect = AssertionError("blocking read")
        conn = HTTPConnection(*self.httpd.server_address, timeout=2)
        with patch.object(server, "media_http_get", return_value=remote):
            try:
                conn.request("GET", "/proxy/video?url=https://test.bilivideo.com/media",
                             headers={"Range": "bytes=0-7"})
                response = conn.getresponse()
                self.assertEqual(response.status, 206)
                self.assertEqual(response.headers["Content-Range"], "bytes 0-7/8")
                self.assertEqual(response.read(4), b"head")
                allow_tail.set()
                self.assertEqual(response.read(), b"tail")
            finally:
                allow_tail.set()
                conn.close()

    def test_media_works_with_legacy_read_only_streams(self):
        from io import BytesIO

        remote = Mock(status_code=200, headers={"Content-Length": "5"})
        remote.raw = Mock(spec=["read"])
        remote.raw.read.side_effect = BytesIO(b"video").read
        with patch.object(server, "media_http_get", return_value=remote):
            status, _, data = self.request("/proxy/video?url=https://test.bilivideo.com/media")
        self.assertEqual((status, data), (200, b"video"))

    def test_deeplink_target_filter_and_ipc_roundtrip(self):
        self.assertTrue(server.is_bilibili_target_url("https://b23.tv/abc1234"))
        self.assertTrue(server.is_bilibili_target_url("https://www.bilibili.com/video/BV1xx411c7mD?t=42"))
        self.assertTrue(server.is_bilibili_target_url("https://live.bilibili.com/21452505"))
        self.assertTrue(server.is_bilibili_target_url("bilipc://open?url=https%3A%2F%2Fb23.tv%2Fabc"))
        self.assertFalse(server.is_bilibili_target_url("https://member.bilibili.com/platform/home"))
        self.assertFalse(server.is_bilibili_target_url("https://github.com/shennaiqile-stack/BiliPC"))

        with patch.object(server, "bring_bilipc_to_front", return_value=True) as wake:
            status, _, body = self.request("/api/deeplink/push", {"url": "https://www.bilibili.com/video/BV1xx411c7mD?t=35"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["code"], 0)
        wake.assert_called_once()

        status2, _, body2 = self.request("/api/deeplink/next")
        self.assertEqual(status2, 200)
        payload = json.loads(body2)["data"]
        self.assertEqual(payload["type"], "video")
        self.assertEqual(payload["bvid"], "BV1xx411c7mD")
        self.assertEqual(payload["t"], 35)

    def test_slow_primary_does_not_block_a_working_mirror(self):
        gate = threading.Event()
        closed = threading.Event()
        slow = Mock(status_code=206)
        slow.raw.read1.return_value = b"primary"
        slow.close.side_effect = closed.set
        fast = Mock(status_code=206)
        fast.raw.read1.return_value = b"backup"

        def remote(url, **kw):
            if url == "slow":
                gate.wait(3)
                return slow
            return fast

        with patch.object(server, "media_http_get", side_effect=remote), patch.object(server, "HEDGE_DELAY", .02):
            it = server._try_mirrors(["slow", "fast"], {"Range": "bytes=0-500"}, True)
            try:
                self.assertEqual(next(it)[:3], ("fast", fast, b"backup"))
            finally:
                it.close()
                gate.set()
            self.assertTrue(closed.wait(1))
            fast.close.assert_not_called()

    def test_fast_primary_never_requests_backup(self):
        fast = Mock(status_code=206)
        fast.raw.read1.return_value = b"ok"
        with patch.object(server, "media_http_get", return_value=fast) as remote:
            it = server._try_mirrors(["fast", "backup"], {}, True)
            self.assertEqual(next(it)[2], b"ok")
            it.close()
            remote.assert_called_once()

    def test_buffered_prefix_and_ignored_range_do_not_truncate_media(self):
        url = "https://test.bilivideo.com/preload"
        remote = Mock(status_code=200, headers={"Content-Length": "3000000"})
        remote.iter_content.return_value = [b"x" * 65536, b"y" * 65536]
        try:
            with patch.object(server, "media_http_get", return_value=remote), patch.object(server, "ACTIVE_VIDEO_STREAMS", 1):
                self.assertTrue(server.prefetch_media_prefix(url, 131072, buffered=True))
            size, _, prefix = server.SEG_PREFIX_CACHE[url]
            self.assertEqual((size, len(prefix)), (3000000, 131072))
        finally:
            server.SEG_PREFIX_CACHE.pop(url, None)

    def test_timings_only_store_bounded_anonymous_measurements(self):
        with patch.object(server, "STORY_TIMINGS", server.deque(maxlen=32)):
            self.request("/api/story/timings", {"frameMs": 312, "waitMs": 110, "urlMs": 100000,
                                                 "url": "invalid", "title": "ignored", "ready": True})
            packet = json.loads(self.request("/api/story/timings")[2])["data"][0]
            self.assertEqual(packet, {"frameMs":312, "waitMs":110, "urlMs":60000, "ready":True,
                                      "dash":False, "skipped":False, "fallback":False})

    def test_mountaintoys_allowed_and_distinct_hosts_ranked_first(self):
        from bili_api import _pick_fast_cdn_urls
        self.assertTrue(server.is_allowed_media_url("https://b-test.edge.mountaintoys.cn/stream.m4s"))
        ordered = _pick_fast_cdn_urls({
            "baseUrl": "https://upos-sz-estgoss.bilivideo.com/a.m4s?t=1",
            "backupUrl": [
                "https://upos-sz-estgoss.bilivideo.com/a.m4s?t=2",
                "https://b-test.edge.mountaintoys.cn/a.m4s",
                "https://upos-sz-mirrorhwo1.bilivideo.com/a.m4s",
            ],
        })
        self.assertEqual(ordered[0], "https://upos-sz-estgoss.bilivideo.com/a.m4s?t=1")
        self.assertEqual(ordered[1], "https://b-test.edge.mountaintoys.cn/a.m4s")
        self.assertEqual(ordered[-1], "https://upos-sz-estgoss.bilivideo.com/a.m4s?t=2")

    def test_mid_video_range_still_hedges_distinct_mirror_host(self):
        gate = threading.Event()
        slow = Mock(status_code=206)
        slow.raw.read1.return_value = b"primary"
        fast = Mock(status_code=206)
        fast.raw.read1.return_value = b"distinct-backup"
        seen = []

        def remote(url, **kw):
            seen.append(url)
            if "same.bilivideo.com" in url:
                gate.wait(2)
                return slow
            return fast

        urls = [
            "https://same.bilivideo.com/v.m4s?1",
            "https://same.bilivideo.com/v.m4s?2",
            "https://alt.bilivideo.com/v.m4s",
        ]
        with patch.object(server, "media_http_get", side_effect=remote), patch.object(server, "HEDGE_DELAY", 0.02):
            it = server._try_mirrors(urls, {"Range": "bytes=4000000-6000000"}, True)
            try:
                winner = next(it)
                self.assertEqual(winner[0], "https://alt.bilivideo.com/v.m4s")
                self.assertEqual(winner[2], b"distinct-backup")
            finally:
                it.close()
                gate.set()
        self.assertIn("https://alt.bilivideo.com/v.m4s", seen)
        self.assertNotIn("https://same.bilivideo.com/v.m4s?2", seen)

    def test_domestic_cdn_prefers_direct_with_proxy_fallback(self):
        import requests as _req
        direct_resp = Mock(status_code=206)
        proxy_resp = Mock(status_code=206)
        with patch.object(server, "USE_SYSTEM_PROXY", True), patch.object(server, "DIRECT_CDN_BACKOFF_UNTIL", 0.0):
            with patch.object(server.MEDIA_SESSION_DIRECT, "get", return_value=direct_resp) as dget, \
                 patch.object(server.MEDIA_SESSION, "get", return_value=proxy_resp) as pget:
                r = server.media_http_get("https://upos-sz-mirrorcos.bilivideo.com/x.m4s", {}, 3.0, stream=True)
                self.assertIs(r, direct_resp)
                dget.assert_called_once()
                pget.assert_not_called()

            with patch.object(server.MEDIA_SESSION_DIRECT, "get", side_effect=_req.exceptions.ConnectionError("blocked")) as dget, \
                 patch.object(server.MEDIA_SESSION, "get", return_value=proxy_resp) as pget:
                r = server.media_http_get("https://b-test.edge.mountaintoys.cn/x.m4s", {}, 3.0, stream=True)
                self.assertIs(r, proxy_resp)
                dget.assert_called_once()
                pget.assert_called_once()

    def test_proxy_choice_is_strict_persistent_and_applied_on_next_start(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(server, "USE_SYSTEM_PROXY", False), \
             patch.object(server, "NETWORK_CONFIG_FILE", Path(folder) / "network_config.json"):
            path = "/api/network/config"
            self.assertFalse(server.read_proxy_choice())
            for bad in ("true", 1, None):
                self.assertEqual(self.request(path, {"use_system_proxy": bad})[0], 400)
            for value in (True, False):
                self.assertEqual(self.request(path, {"use_system_proxy": value})[0], 200)
                self.assertEqual(json.loads(self.request(path)[2])["data"],
                                 {"active": False, "use_system_proxy": value})
            for invalid in ('{"use_system_proxy":"true"}', 'null', '{'):
                server.NETWORK_CONFIG_FILE.write_text(invalid)
                self.assertFalse(server.read_proxy_choice())

    def test_direct_clients_ignore_environment_proxy(self):
        url = "http://127.0.0.1:%s/api/ping" % self.httpd.server_port
        env = {"HTTP_PROXY": "http://127.0.0.1:1", "http_proxy": "http://127.0.0.1:1",
               "NO_PROXY": "", "no_proxy": ""}
        self.assertEqual(server.client._http.trust_env, server.USE_SYSTEM_PROXY)
        self.assertFalse(server.client._http_direct.trust_env)
        self.assertEqual(server.MEDIA_SESSION.trust_env, server.USE_SYSTEM_PROXY)
        with patch.object(server.client._http, "trust_env", False), \
             patch.object(server.MEDIA_SESSION, "trust_env", False), \
             patch.dict(os.environ, env), patch.object(server, "USE_SYSTEM_PROXY", False), \
             patch("urllib.request.getproxies", side_effect=AssertionError("unexpected proxy lookup")), \
             patch("requests.sessions.get_environ_proxies", side_effect=AssertionError("unexpected proxy lookup")):
            self.assertEqual(server.client._http.get(url, timeout=2).json()["code"], 0)
            self.assertEqual(server.media_http_get(url, {}, 2).json()["code"], 0)
            with server.open_external(urllib.request.Request(url), 2) as response:
                self.assertEqual(json.load(response)["code"], 0)

    def test_system_proxy_is_opt_in(self):
        with patch.object(server, "USE_SYSTEM_PROXY", True), \
             patch("urllib.request.getproxies", return_value={}) as lookup:
            url = "http://127.0.0.1:%s/api/ping" % self.httpd.server_port
            with server.open_external(urllib.request.Request(url), 2) as response:
                self.assertEqual(json.load(response)["code"], 0)
            lookup.assert_called_once()

    def test_download_options_dir_and_sanitization(self):
        import download_manager as dm
        self.assertEqual(dm.sanitize_filename('a/b:c*d?"e<f>g|h  '), "a b c d e f g h")
        self.assertEqual(dm.sanitize_filename("CON"), "BiliPC_Video")
        fake_play = {
            "code": 0,
            "data": {
                "aid": "123", "cid": "456", "quality": 80, "mode": "dash", "mpd_key": "k1",
                "available_qualities": [80, 64, 32],
                "accept_quality": [80, 64, 32],
                "accept_description": ["1080P 高清", "720P 高清", "480P 清晰"],
            },
        }
        with patch.object(server.client, "get_play_url", return_value=fake_play):
            status, _, body = self.request("/api/download/options?aid=123&cid=456")
        self.assertEqual(status, 200)
        data = json.loads(body)["data"]
        self.assertEqual([o["qn"] for o in data["options"]], [80, 64, 32])
        self.assertTrue(data["supports_audio_only"])

        status2, _, body2 = self.request("/api/download/list")
        self.assertEqual(status2, 200)
        self.assertIn("tasks", json.loads(body2)["data"])

    def test_mp4_muxer_combines_fmp4_with_mfra(self):
        import struct
        import mp4_muxer

        def make_track_file(path: Path, timescale: int, tfdt_val: int, payload: bytes):
            ftyp = mp4_muxer._make_box(b"ftyp", b"iso5" + struct.pack(">I", 512) + b"iso5mp41")
            mvhd = mp4_muxer._make_box(b"mvhd", b"\x00" * 12 + struct.pack(">II", 1000, 10000) + b"\x00" * 76 + struct.pack(">I", 2))
            tkhd = mp4_muxer._make_box(b"tkhd", b"\x00" * 12 + struct.pack(">I", 1) + b"\x00" * 68)
            mdhd = mp4_muxer._make_box(b"mdhd", b"\x00" * 12 + struct.pack(">II", timescale, timescale * 10) + b"\x00" * 4)
            mdia = mp4_muxer._make_box(b"mdia", mdhd)
            trak = mp4_muxer._make_box(b"trak", tkhd + mdia)
            trex = mp4_muxer._make_box(b"trex", struct.pack(">IIIIII", 0, 1, 1, 0, 0, 0))
            mvex = mp4_muxer._make_box(b"mvex", trex)
            moov = mp4_muxer._make_box(b"moov", mvhd + trak + mvex)
            mfhd = mp4_muxer._make_box(b"mfhd", struct.pack(">II", 0, 1))
            tfhd = mp4_muxer._make_box(b"tfhd", struct.pack(">II", 0, 1))
            tfdt = mp4_muxer._make_box(b"tfdt", struct.pack(">II", 0, tfdt_val))
            traf = mp4_muxer._make_box(b"traf", tfhd + tfdt)
            moof = mp4_muxer._make_box(b"moof", mfhd + traf)
            mdat = mp4_muxer._make_box(b"mdat", payload)
            path.write_bytes(ftyp + moov + moof + mdat)

        with tempfile.TemporaryDirectory() as folder:
            vp = Path(folder) / "v.m4s"
            ap = Path(folder) / "a.m4s"
            out = Path(folder) / "out.mp4"
            make_track_file(vp, 16000, 0, b"VIDEO_DATA")
            make_track_file(ap, 48000, 0, b"AUDIO_DATA")
            mp4_muxer.mux_fmp4_pure(vp, ap, out)
            with open(out, "rb") as f:
                boxes = [bt for bt, _, _, _ in mp4_muxer._iter_boxes_file(f, out.stat().st_size)]
            self.assertEqual(boxes[:2], [b"ftyp", b"moov"])
            self.assertEqual(boxes.count(b"moof"), 2)
            self.assertEqual(boxes[-1], b"mfra")

    def test_blocklist_filters_feed_and_persists(self):
        from content_tools import BlocklistManager
        with tempfile.TemporaryDirectory() as folder:
            bm = BlocklistManager(Path(folder))
            with patch.object(server, "BLOCKLIST", bm), patch.object(server.client, "dislike_item") as dl:
                self.assertEqual(self.request("/api/blocklist/add", {"type": "video", "aid": "101", "title": "bad", "notify_bili": False})[0], 200)
                self.assertEqual(self.request("/api/blocklist/add", {"type": "up", "mid": "888", "name": "BadUP", "notify_bili": False})[0], 200)
                self.assertEqual(self.request("/api/blocklist/add", {"type": "tag", "tag": "营销号"})[0], 200)
                dl.assert_not_called()

                fake_feed = {
                    "code": 0,
                    "data": {
                        "items": [
                            {"aid": "101", "up_id": "1", "title": "ok"},
                            {"aid": "102", "up_id": "888", "title": "from blocked up"},
                            {"aid": "103", "up_id": "2", "title": "震惊！营销号内容"},
                            {"aid": "104", "up_id": "3", "title": "优质科技视频"},
                        ]
                    },
                }
                with patch.object(server.client, "get_app_feed", return_value=fake_feed):
                    st, _, body = self.request("/api/feed")
                self.assertEqual(st, 200)
                kept = [x["aid"] for x in json.loads(body)["data"]["items"]]
                self.assertEqual(kept, ["104"])

                # Reload from disk to verify persistence and removal
                bm2 = BlocklistManager(Path(folder))
                self.assertEqual(len(bm2.get_all()["data"]["ups"]), 1)
                self.assertEqual(self.request("/api/blocklist/remove", {"type": "up", "id": "888"})[0], 200)
                self.assertEqual(len(bm.get_all()["data"]["ups"]), 0)

    def test_comment_translate_route_and_emote_preservation(self):
        with patch.object(server.TRANSLATOR, "_translate_youdao", return_value="太好笑了"):
            st, _, body = self.request("/api/translate", {"text": "So funny [doge]", "target": "zh-CN"})
        self.assertEqual(st, 200)
        data = json.loads(body)["data"]
        self.assertEqual(data["translated"], "太好笑了 [doge]")
        self.assertEqual(data["engine"], "youdao")

        with patch.object(server.TRANSLATOR, "_translate_youdao", side_effect=["你好", "世界"]):
            st2, _, body2 = self.request("/api/translate", {"texts": ["Hello", "World"], "target": "zh-CN"})
        self.assertEqual(st2, 200)
        items = json.loads(body2)["data"]["items"]
        self.assertEqual([x["translated"] for x in items], ["你好", "世界"])

    def test_video_tags_route(self):
        fake_tags = [{"tag_id": 1, "tag_name": "科技", "tag_type": "common"}]
        with patch.object(server.client, "get_video_tags", return_value=fake_tags):
            st, _, body = self.request("/api/video/tags?aid=12345")
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(body)["data"]["tags"][0]["tag_name"], "科技")

    def test_image_copy_preserves_animated_gif_and_strips_resize_suffix(self):
        import content_tools as ct
        gif_bytes = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
        remote = Mock(status_code=200, headers={"Content-Type": "image/gif"})
        remote.iter_content.return_value = [gif_bytes]
        with tempfile.TemporaryDirectory() as folder, \
             patch.object(server, "ROOT_DIR", Path(folder)), \
             patch.object(server, "media_http_get", return_value=remote) as mget, \
             patch.object(ct, "set_windows_clipboard_image") as clip:
            st, _, body = self.request(
                "/api/image/copy",
                {"url": "/proxy/img?url=https%3A%2F%2Fi0.hdslb.com%2Fbfs%2Fnew_dyn%2Fdemo.gif%40240w_240h_1c.webp"},
            )
        self.assertEqual(st, 200)
        data = json.loads(body)["data"]
        self.assertTrue(data["is_animated"])
        self.assertEqual(data["ext"], "gif")
        # Must strip @240w...webp to fetch original animated .gif
        self.assertEqual(mget.call_args.args[0], "https://i0.hdslb.com/bfs/new_dyn/demo.gif")
        # Animated GIFs must NOT write static CF_DIB (dib_bytes == b"") so QQ/WeChat paste as animated GIF
        clip.assert_called_once()
        self.assertTrue(clip.call_args.kwargs["is_animated"])
        self.assertEqual(clip.call_args.kwargs["dib_bytes"], b"")

    def test_other_user_public_fav_folders_and_season_list(self):
        with patch.object(server.client, "_request_json", side_effect=[
            {"code": 0, "data": {"list": [{"id": 59638506, "title": "默认收藏夹", "media_count": 67, "attr": 0}]}},
            {"code": 0, "data": {"list": [{"id": 86222, "title": "教学合集", "media_count": 37, "type": 21}]}},
        ]):
            st, _, body = self.request("/api/fav/folders?up_mid=8942706")
        self.assertEqual(st, 200)
        folders = json.loads(body)["data"]["folders"]
        self.assertEqual([(f["id"], f["kind"], f["folder_type"]) for f in folders], [(59638506, "created", 0), (86222, "season", 21)])

        with patch.object(server.client, "_request_json", return_value={
            "code": 0,
            "data": {
                "info": {"media_count": 1},
                "medias": [{"id": 807017046, "bvid": "BV1xx", "title": "测试合集视频", "cover": "", "duration": 60, "upper": {"mid": 1, "name": "UP"}, "cnt_info": {"play": 100, "danmaku": 1}}],
            },
        }) as req:
            st2, _, body2 = self.request("/api/fav/list?media_id=86222&pn=1&folder_type=21")
        self.assertEqual(st2, 200)
        self.assertIn("/x/space/fav/season/list", req.call_args.args[0])
        self.assertEqual(json.loads(body2)["data"]["items"][0]["title"], "测试合集视频")

    def test_search_hotwords_route_with_fallback(self):
        server.client._hotwords_cache = None
        with patch.object(server.client, "_request_json", return_value={
            "code": 0,
            "list": [
                {"keyword": "测试热搜1", "show_name": "测试热搜1", "icon": "http://i0.hdslb.com/hot.png", "word_type": 5, "heat_score": 12345},
                {"keyword": "测试热搜2", "show_name": "测试热搜2", "icon": "", "word_type": 4, "heat_score": 9999},
            ],
        }):
            st, _, body = self.request("/api/search/hot?limit=30&force=1")
        self.assertEqual(st, 200)
        items = json.loads(body)["data"]["items"]
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["keyword"], "测试热搜1")
        self.assertEqual(items[0]["icon"], "https://i0.hdslb.com/hot.png")

    def test_qq_redirect_and_miniapp_link_unwrapping(self):
        # 1. QQ safe redirect wrapper around b23.tv (including double-encoded pfurl)
        qq_b23 = "https://c.pc.qq.com/middlem.html?pfurl=https%3A%2F%2Fb23.tv%2Fabc1234"
        self.assertTrue(server.is_bilibili_target_url(qq_b23))
        self.assertEqual(server.client.unwrap_external_redirect_url(qq_b23), "https://b23.tv/abc1234")

        qq_non_bili = "https://c.pc.qq.com/middlem.html?pfurl=https%3A%2F%2Fexample.com%2Ffoo"
        self.assertFalse(server.is_bilibili_target_url(qq_non_bili))

        # 2. Bilibili QQ Mini-Program share URL (AppID 1109937557) with avid & bvid & live
        qq_mini_av = "https://m.q.qq.com/a/p/1109937557?s=pages%2Fvideo%2Fvideo%3Favid%3D170001"
        self.assertTrue(server.is_bilibili_target_url(qq_mini_av))
        res_av = server.client.resolve_bilibili_link(qq_mini_av)
        self.assertEqual(res_av["code"], 0)
        self.assertEqual(res_av["data"]["type"], "video")
        self.assertEqual(res_av["data"]["aid"], "170001")

        qq_mini_bv = "https://c.pc.qq.com/middlex.html?pfurl=https%3A%2F%2Fm.q.qq.com%2Fa%2Fp%2F1109937557%3Fs%3Dpages%252Fvideo%252Fvideo%253Fbvid%253DBV1xx411c7mD"
        self.assertTrue(server.is_bilibili_target_url(qq_mini_bv))
        res_bv = server.client.resolve_bilibili_link(qq_mini_bv)
        self.assertEqual(res_bv["code"], 0)
        self.assertEqual(res_bv["data"]["bvid"], "BV1xx411c7mD")

        qq_mini_live = "https://m.q.qq.com/a/p/1109937557?s=pages%2Flive%2Flive%3Froomid%3D22637261"
        self.assertTrue(server.is_bilibili_target_url(qq_mini_live))
        res_live = server.client.resolve_bilibili_link(qq_mini_live)
        self.assertEqual(res_live["code"], 0)
        self.assertEqual(res_live["data"]["type"], "live")
        self.assertEqual(res_live["data"]["room_id"], "22637261")

    def test_deeplink_selftest_ack_does_not_queue_playback(self):
        prev_ts = server.DEEP_LINK_SELFTEST_TS
        with server.DEEP_LINK_LOCK:
            server.PENDING_DEEP_LINKS.clear()
        st, _, body = self.request(
            "/api/deeplink/push",
            body={"url": f"https://b23.tv/{server._SELFTEST_TOKEN}"},
        )
        self.assertEqual(st, 200)
        self.assertTrue(json.loads(body).get("selftest"))
        self.assertGreater(server.DEEP_LINK_SELFTEST_TS, prev_ts)
        with server.DEEP_LINK_LOCK:
            self.assertEqual(len(server.PENDING_DEEP_LINKS), 0)

    def test_qq_miniapp_ocr_parser_and_exact_video_match(self):
        import qq_bridge

        # 1. Standard video layout with OCR CJK spacing + avatar icon artifact
        t1, u1 = qq_bridge.parse_qq_miniapp_ocr_lines([
            "打 开 App ， 流 畅 又 高 清",
            "艾 慕 杰 宇 宙 圣 诞 节 特 辑",
            "《 》 雾 夕 凇",
            "相 关 推 荐",
            "评 论 39",
        ])
        self.assertEqual(t1, "艾慕杰宇宙圣诞节特辑")
        self.assertEqual(u1, "雾夕凇")

        # 2. Multi-line wrapped title + mixed CJK/ASCII
        t2, u2 = qq_bridge.parse_qq_miniapp_ocr_lines([
            "打开App，流畅又高清",
            "超 长 标 题 Part 1",
            "后 半 段 标 题 v",
            "· 测 试 UP 主",
            "评论 12",
        ])
        self.assertEqual(t2, "超长标题Part 1后半段标题")
        self.assertEqual(u2, "测试UP主")

        # 3. No anchors (loading / non-video page) -> ignored cleanly
        self.assertEqual(qq_bridge.parse_qq_miniapp_ocr_lines(["哔 哩 哔 哩", "加 载 中"]), ("", ""))

        # 4. find_video_by_title_and_up prefers exact (title + up) via UP fallback even when global search misses
        with patch.object(server.client, "search_videos", return_value={
            "code": 0,
            "data": {"items": [{"aid": "111", "bvid": "BV1111111111", "title": "这期有点可爱", "up_name": "别的UP主"}]},
        }), patch.object(server.client, "_request_json", return_value={
            "code": 0,
            "data": {"result": [{"mid": 9999, "uname": "垢嗜"}]},
        }), patch.object(server.client, "get_up_videos", return_value={
            "code": 0,
            "data": {"items": [{"aid": "222", "bvid": "BV2222222222", "title": "这期有点可爱", "up_name": "垢嗜"}]},
        }):
            hit = server.client.find_video_by_title_and_up("这期有点可爱", "垢嗜")
        self.assertEqual(hit["code"], 0)
        self.assertEqual(hit["data"]["aid"], "222")
        self.assertEqual(hit["data"]["up_name"], "垢嗜")

        # 5. Low-similarity candidates must be rejected (no random wrong video!)
        with patch.object(server.client, "search_videos", return_value={
            "code": 0,
            "data": {"items": [{"aid": "333", "bvid": "BV3333333333", "title": "完全无关的视频标题", "up_name": "陌生人"}]},
        }), patch.object(server.client, "_request_json", return_value={"code": 0, "data": {"result": []}}):
            miss = server.client.find_video_by_title_and_up("艾慕杰宇宙圣诞节特辑", "雾夕凇")
        self.assertNotEqual(miss["code"], 0)

    def test_deeplink_watch_config_toggle_preserves_fallback_browser(self):
        with tempfile.TemporaryDirectory() as td:
            cfg_path = Path(td) / "link_router.json"
            with patch.object(server, "LINK_ROUTER_CONFIG_FILE", cfg_path):
                server.save_link_router_config({"fallback_browser": r"C:\Windows\notepad.exe"})
                st, _, body = self.request(
                    "/api/deeplink/router",
                    body={"action": "set_watch", "qq_miniapp_auto": False, "clipboard_auto": True},
                )
                self.assertEqual(st, 200)
                d = json.loads(body)["data"]
                self.assertFalse(d["qq_miniapp_auto"])
                self.assertTrue(d["qq_miniapp_auto_close"])
                self.assertTrue(d["clipboard_auto"])
                self.assertEqual(d["fallback_browser"], r"C:\Windows\notepad.exe")
