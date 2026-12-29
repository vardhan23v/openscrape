"""Tests for the dependency-free Python client."""

from __future__ import annotations

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from openscrape import OpenScrape, OpenScrapeError


class Handler(BaseHTTPRequestHandler):
    server_version = "OpenScrapeTest/0.1"

    def log_message(self, *args):  # silence
        pass

    def _send(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/v1/health":
            self._send(200, {"success": True, "data": {"status": "ok", "version": "0.1.0"}})
            return
        if self.path == "/v1/capabilities":
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "name": "OpenScrape",
                        "version": "0.1.0",
                        "features": {"batchScrape": True},
                        "providers": [],
                    },
                },
            )
            return
        if self.path == "/v1/version":
            self._send(
                200,
                {
                    "success": True,
                    "data": {"name": "OpenScrape", "version": "0.1.0", "apiVersion": "v1"},
                },
            )
            return
        if self.path == "/v1/ready":
            self._send(
                200,
                {
                    "success": True,
                    "data": {"status": "ready", "version": "0.1.0", "checks": []},
                },
            )
            return
        if self.path.startswith("/v1/crawl/job_1"):
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "id": "job_1",
                        "status": "completed",
                        "progress": {"completed": 1, "total": 1},
                        "pages": [],
                    },
                },
            )
            return
        self._send(404, {"success": False, "error": {"code": "NOT_FOUND", "message": "nope"}})

    def do_POST(self):
        length = int(self.headers.get("content-length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        self.__class__.last_body = body
        if self.path == "/v1/scrape":
            if body.get("url") == "http://blocked":
                self._send(
                    400,
                    {
                        "success": False,
                        "error": {
                            "code": "BLOCKED_HOST",
                            "message": "blocked",
                            "retryable": False,
                        },
                    },
                )
                return
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "success": True,
                        "url": body.get("url"),
                        "markdown": "# Hello",
                        "untrusted": True,
                    },
                },
            )
            return
        if self.path == "/v1/extract":
            entities = (
                [
                    {
                        "kind": "product",
                        "sourceType": "Product",
                        "fields": {"name": "Widget Pro"},
                        "provenance": {"name": "json-ld"},
                    }
                ]
                if body.get("entity")
                else []
            )
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "success": True,
                        "entity": body.get("entity"),
                        "results": [
                            {
                                "url": body.get("url"),
                                "success": True,
                                "data": entities,
                                "method": "json-ld",
                                "warnings": [],
                            }
                        ],
                        "method": "json-ld",
                        "llmUsed": False,
                        "tookMs": 1,
                        "warnings": [],
                        "untrusted": True,
                    },
                },
            )
            return
        if self.path == "/v1/crawl":
            self._send(
                202,
                {
                    "success": True,
                    "data": {"id": "job_1", "status": "queued", "url": body.get("url")},
                },
            )
            return
        if self.path == "/v1/search":
            self._send(
                200,
                {
                    "success": True,
                    "data": {"results": [{"title": "One", "url": "https://example.com"}]},
                },
            )
            return
        if self.path == "/v1/metadata":
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "url": body.get("url"),
                        "title": "Hello",
                        "status": 200,
                        "untrusted": True,
                    },
                },
            )
            return
        if self.path == "/v1/sitemap":
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "url": body.get("url"),
                        "sitemaps": ["https://example.com/sitemap.xml"],
                        "entries": [{"url": "https://example.com/", "source": "sitemap"}],
                        "count": 1,
                        "untrusted": True,
                    },
                },
            )
            return
        if self.path == "/v1/batch/scrape":
            urls = body.get("urls", [])
            self._send(
                200,
                {
                    "success": True,
                    "data": {
                        "success": True,
                        "total": len(urls),
                        "completed": len(urls),
                        "failed": 0,
                        "results": [{"url": url, "success": True} for url in urls],
                    },
                },
            )
            return
        self._send(404, {"success": False, "error": {"code": "NOT_FOUND", "message": "nope"}})


class ClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"
        cls.client = OpenScrape(cls.base_url)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_health(self):
        self.assertEqual(self.client.health()["status"], "ok")

    def test_capabilities_version_readiness(self):
        self.assertTrue(self.client.capabilities()["features"]["batchScrape"])
        self.assertEqual(self.client.version()["apiVersion"], "v1")
        self.assertEqual(self.client.readiness()["status"], "ready")

    def test_batch_scrape(self):
        result = self.client.batch_scrape(
            {"urls": ["https://example.com", "https://example.org"]}
        )
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["completed"], 2)

    def test_scrape_unwraps_envelope(self):
        page = self.client.scrape("https://example.com", formats=["markdown"])
        self.assertEqual(page["markdown"], "# Hello")
        self.assertTrue(page["untrusted"])

    def test_scrape_pdf_pages_forwarded(self):
        self.client.scrape("https://example.com/doc.pdf", pdfPages="1-3")
        self.assertEqual(Handler.last_body.get("pdfPages"), "1-3")

    def test_extract_entity_forwarded_and_parsed(self):
        result = self.client.extract("https://example.com/product", entity="product")
        self.assertEqual(Handler.last_body.get("entity"), "product")
        self.assertEqual(result["entity"], "product")
        entities = result["results"][0]["data"]
        self.assertEqual(entities[0]["fields"]["name"], "Widget Pro")
        self.assertEqual(entities[0]["provenance"]["name"], "json-ld")

    def test_error_mapping(self):
        with self.assertRaises(OpenScrapeError) as context:
            self.client.scrape("http://blocked")
        self.assertEqual(context.exception.code, "BLOCKED_HOST")
        self.assertEqual(context.exception.status, 400)

    def test_crawl_wait(self):
        job = self.client.crawl("https://example.com")
        result = self.client.wait_for_crawl(job["id"], poll_interval=0.01)
        self.assertEqual(result["status"], "completed")

    def test_search(self):
        results = self.client.search("hello", limit=1)["results"]
        self.assertEqual(results[0]["title"], "One")

    def test_metadata_and_sitemap(self):
        metadata = self.client.metadata("https://example.com")
        self.assertEqual(metadata["title"], "Hello")
        self.assertTrue(metadata["untrusted"])
        also = self.client.extract_metadata("https://example.com")
        self.assertEqual(also["status"], 200)
        sitemap = self.client.get_sitemap("https://example.com")
        self.assertEqual(sitemap["count"], 1)
        self.assertEqual(sitemap["entries"][0]["url"], "https://example.com/")
        page = self.client.scrape_url("https://example.com")
        self.assertEqual(page["markdown"], "# Hello")

    def test_camelcase_aliases_match_typescript_sdk(self):
        self.assertEqual(self.client.extractMetadata, self.client.metadata)
        self.assertEqual(self.client.getSitemap, self.client.sitemap)
        from openscrape import OpenScrapeClient

        self.assertIs(OpenScrapeClient, OpenScrape)

    def test_context_manager(self):
        with OpenScrape(self.base_url) as client:
            self.assertEqual(client.health()["status"], "ok")


if __name__ == "__main__":
    unittest.main()
