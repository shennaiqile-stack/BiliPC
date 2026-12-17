"""Offline checks for the merged episode, music and media routes."""
import json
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
