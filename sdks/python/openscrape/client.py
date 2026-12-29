"""Dependency-free client for the OpenScrape REST API."""

from __future__ import annotations

import json
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Iterable, List, Mapping, Optional, Union

DEFAULT_BASE_URL = "http://localhost:3000"


class OpenScrapeError(Exception):
    """An API, network or timeout error returned by OpenScrape."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "ERROR",
        status: int = 0,
        details: Any = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details
        self.retryable = retryable

    def __repr__(self) -> str:  # pragma: no cover - cosmetic
        return (
            f"OpenScrapeError({str(self)!r}, code={self.code!r}, "
            f"status={self.status!r}, retryable={self.retryable!r})"
        )


def _query(**params: Any) -> str:
    clean = {key: value for key, value in params.items() if value is not None}
    return urllib.parse.urlencode(clean)


class OpenScrape:
    """Synchronous OpenScrape client.

    >>> client = OpenScrape("http://localhost:3000")
    >>> page = client.scrape("https://example.com")
    >>> page["markdown"]
    """

    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        api_key: Optional[str] = None,
        *,
        # Matches the TypeScript SDK and the server's max timeoutMs (120s);
        # 60s aborted valid long scrapes.
        timeout: float = 120.0,
        headers: Optional[Mapping[str, str]] = None,
        user_agent: str = "openscrape-python/0.1.0",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout
        self.headers: Dict[str, str] = {
            "accept": "application/json",
            "user-agent": user_agent,
        }
        if headers:
            self.headers.update(headers)
        if api_key:
            self.headers["authorization"] = f"Bearer {api_key}"

    # -- plumbing ---------------------------------------------------------

    def _request(
        self,
        method: str,
        path: str,
        body: Optional[Any] = None,
        *,
        timeout: Optional[float] = None,
    ) -> Any:
        # A per-call `timeout` option (seconds) is a client-side concern:
        # public methods merge **options into the body, so lift it out here
        # instead of sending a meaningless field to the server.
        if timeout is None and body is not None and "timeout" in body:
            timeout = body.pop("timeout")
        data = None
        headers = dict(self.headers)
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["content-type"] = "application/json"

        request = urllib.request.Request(
            f"{self.base_url}{path}", data=data, headers=headers, method=method
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout or self.timeout) as response:
                raw = response.read().decode("utf-8")
                payload = json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            raw = error.read().decode("utf-8", errors="replace")
            try:
                payload = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                payload = {"message": raw}
            detail = payload.get("error") if isinstance(payload, dict) else None
            # /v2 errors are plain strings; /v1 errors are objects.
            if isinstance(detail, str):
                raise OpenScrapeError(
                    detail or f"HTTP {error.code}",
                    code="HTTP_ERROR",
                    status=error.code,
                ) from error
            detail = detail or {}
            raise OpenScrapeError(
                detail.get("message", f"HTTP {error.code}"),
                code=detail.get("code", "HTTP_ERROR"),
                status=error.code,
                details=detail.get("details"),
                retryable=bool(detail.get("retryable", False)),
            ) from error
        except (socket.timeout, TimeoutError) as error:
            raise OpenScrapeError("Request timed out", code="TIMEOUT", retryable=True) from error
        except urllib.error.URLError as error:
            reason = getattr(error, "reason", error)
            if isinstance(reason, (socket.timeout, TimeoutError)):
                raise OpenScrapeError("Request timed out", code="TIMEOUT", retryable=True) from error
            raise OpenScrapeError(
                f"Could not reach OpenScrape at {self.base_url}: {reason}",
                code="NETWORK_ERROR",
            ) from error
        except json.JSONDecodeError as error:
            raise OpenScrapeError("OpenScrape returned invalid JSON", code="INVALID_RESPONSE") from error

        if isinstance(payload, dict) and payload.get("success") is True and "data" in payload:
            return payload["data"]
        return payload

    # -- capabilities -----------------------------------------------------

    def scrape(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/scrape", body)

    def batch_scrape(self, request: Mapping[str, Any]) -> Dict[str, Any]:
        """Scrape up to 50 URLs with bounded concurrency."""
        return self._request("POST", "/v1/batch/scrape", dict(request))

    batchScrape = batch_scrape

    def crawl(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/crawl", body)

    def get_crawl_status(
        self,
        job_id: str,
        *,
        page: Optional[int] = None,
        page_size: Optional[int] = None,
        include_content: Optional[bool] = None,
    ) -> Dict[str, Any]:
        query = _query(
            page=page,
            pageSize=page_size,
            includeContent="true" if include_content else None,
        )
        suffix = f"?{query}" if query else ""
        return self._request("GET", f"/v1/crawl/{urllib.parse.quote(job_id)}{suffix}")

    # Alias with the REST-ish name.
    getCrawlStatus = get_crawl_status

    def cancel_crawl(self, job_id: str) -> Dict[str, Any]:
        return self._request("POST", f"/v1/crawl/{urllib.parse.quote(job_id)}/cancel", {})

    cancelCrawl = cancel_crawl

    def get_crawl_errors(self, job_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/v1/crawl/{urllib.parse.quote(job_id)}/errors")

    getCrawlErrors = get_crawl_errors

    def delete_crawl(self, job_id: str) -> Dict[str, Any]:
        return self._request("DELETE", f"/v1/crawl/{urllib.parse.quote(job_id)}")

    deleteCrawl = delete_crawl

    def list_crawls(self, limit: int = 20) -> List[Dict[str, Any]]:
        return self._request("GET", f"/v1/crawls?{_query(limit=limit)}")

    listCrawls = list_crawls

    def wait_for_crawl(
        self,
        job_id: str,
        *,
        poll_interval: float = 1.0,
        timeout: float = 300.0,
        page_size: int = 100,
    ) -> Dict[str, Any]:
        deadline = time.monotonic() + timeout
        while True:
            status = self.get_crawl_status(job_id, page_size=page_size)
            if status.get("status") in ("completed", "failed", "cancelled"):
                return status
            if time.monotonic() > deadline:
                raise OpenScrapeError(
                    f"Timed out waiting for crawl {job_id}", code="TIMEOUT", retryable=True
                )
            time.sleep(max(0.25, poll_interval))

    waitForCrawl = wait_for_crawl

    def map(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/map", body)

    def search(self, query: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"query": query} if isinstance(query, str) else dict(query)
        body.update(options)
        return self._request("POST", "/v1/search", body)

    def extract(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/extract", body)

    def links(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/links", body)

    get_links = links
    getLinks = links

    def screenshot(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/screenshot", body)

    def browser_action(
        self,
        url: Union[str, Mapping[str, Any]],
        actions: Optional[Iterable[Mapping[str, Any]]] = None,
        **options: Any,
    ) -> Dict[str, Any]:
        # Accepts either (url, actions) or a single request mapping,
        # matching the TypeScript SDK's browserAction(requestObject).
        if isinstance(url, Mapping):
            body = dict(url)
            if actions is not None:
                body["actions"] = list(actions)
        else:
            body = {"url": url, "actions": list(actions or [])}
        body.update(options)
        return self._request("POST", "/v1/browser-action", body)

    browserAction = browser_action

    def metadata(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/metadata", body)

    extract_metadata = metadata
    extractMetadata = metadata

    def sitemap(self, url: Union[str, Mapping[str, Any]], **options: Any) -> Dict[str, Any]:
        body = {"url": url} if isinstance(url, str) else dict(url)
        body.update(options)
        return self._request("POST", "/v1/sitemap", body)

    get_sitemap = sitemap
    getSitemap = sitemap

    # Spec-named aliases (same REST contracts).
    scrape_url = scrape
    crawl_website = crawl
    extract_structured = extract
    capture_screenshot = screenshot

    def health(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/health")

    def capabilities(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/capabilities")

    def readiness(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/ready")

    def version(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/version")

    # -- context manager --------------------------------------------------

    def close(self) -> None:
        """No persistent connections are kept; provided for symmetry."""

    def __enter__(self) -> "OpenScrape":
        return self

    def __exit__(self, *exc_info: Any) -> None:
        self.close()


# Mirrors the TypeScript SDK's `OpenScrapeClient` export name.
OpenScrapeClient = OpenScrape
