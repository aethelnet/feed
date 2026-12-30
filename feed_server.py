#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""
Feed Local Companion Server (100% Python stdlib — zero external dependencies).
- Serves the static Offline-First PWA on 127.0.0.1 (default port 8092).
- Provides two stateless, zero-tracking local helper endpoints to bypass browser CORS:
    POST /api/rss/fetch     -> Fetches & parses any RSS 2.0 / Atom feed (auto-discovers feed URL from blog homepages!)
    POST /api/web/distill   -> Fetches any web article URL, strips scripts/ads/nav/chrome -> clean FeedCard blocks
    GET  /api/health        -> Reports server availability to the PWA frontend
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import html
import ipaddress
import json
import math
import mimetypes
import os
import re
import secrets
import socket
import sqlite3
import struct
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from seo_engine import DEFAULT_PUBLIC_ORIGIN, SeoIndexStore

APP_VERSION = "0.183.0"
ROOT_DIR = Path(__file__).resolve().parent


def _default_data_dir() -> Path:
    """Resolve writable runtime data dir: explicit FEED_DATA_DIR, local git checkout, or XDG user data dir."""
    env_dir = os.environ.get("FEED_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    if (ROOT_DIR / ".git").exists() or (ROOT_DIR / ".feed_social.sqlite3").exists():
        if os.access(ROOT_DIR, os.W_OK):
            return ROOT_DIR
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "substrate-feed"
    if os.name == "nt":
        base = os.environ.get("APPDATA", "").strip()
        return (Path(base) if base else Path.home()) / "substrate-feed"
    xdg = os.environ.get("XDG_DATA_HOME", "").strip()
    return (Path(xdg).expanduser() if xdg else Path.home() / ".local" / "share") / "substrate-feed"


DATA_DIR = _default_data_dir()
USER_AGENT = f"FeedLocalReader/{APP_VERSION} (+https://feed.aethelburg.network)"
MAX_FETCH_BYTES = 3_500_000
FETCH_TIMEOUT = 14
IMAGE_FETCH_TIMEOUT = 7
_IMAGE_PROXY_CACHE: dict[str, tuple[float, str, bytes]] = {}
_IMAGE_PROXY_CACHE_LOCK = threading.Lock()
_IMAGE_PROXY_CACHE_TTL_SEC = 600.0
_IMAGE_PROXY_CACHE_MAX_BYTES = 1_500_000

# Strict public static asset allowlist — never expose .git/, feed_server.py, tests/, or dotfiles!
ALLOWED_STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/style.css": "style.css",
    "/app.js": "app.js",
    "/data.js": "data.js",
    "/card-engine.js": "card-engine.js",
    "/i18n.js": "i18n.js",
    "/sheet.js": "sheet.js",
    "/map-lens.js": "map-lens.js",
    "/social.js": "social.js",
    "/qr.js": "qr.js",
    "/p2p.js": "p2p.js",
    "/personal-os.js": "personal-os.js",
    "/sw.js": "sw.js",
    "/seo.css": "seo.css",
    "/seo-bridge.js": "seo-bridge.js",
    "/icon.svg": "icon.svg",
    "/icon-180.png": "icon-180.png",
    "/icon-192.png": "icon-192.png",
    "/icon-512.png": "icon-512.png",
    "/icon-maskable-512.png": "icon-maskable-512.png",
    "/manifest.webmanifest": "manifest.webmanifest",
}

# Only safe raster formats may be proxied on same origin (blocks image/svg+xml XSS!)
SAFE_IMAGE_MIMES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/avif",
}


class TokenBucketLimiter:
    """Zero-dependency thread-safe per-key rate limiter (never persists IPs to disk)."""

    def __init__(self, rate_per_sec: float, capacity: float):
        self.rate = rate_per_sec
        self.capacity = capacity
        self._lock = threading.Lock()
        self._buckets: dict[str, tuple[float, float]] = {}

    def allow(self, key: str, cost: float = 1.0) -> bool:
        now = time.monotonic()
        with self._lock:
            if len(self._buckets) > 4096:
                cutoff = now - 300.0
                self._buckets = {k: v for k, v in self._buckets.items() if v[1] >= cutoff}
            tokens, last = self._buckets.get(key, (self.capacity, now))
            tokens = min(self.capacity, tokens + (now - last) * self.rate)
            if tokens < cost:
                self._buckets[key] = (tokens, now)
                return False
            self._buckets[key] = (tokens - cost, now)
            return True


API_RATE_LIMITER = TokenBucketLimiter(rate_per_sec=1.5, capacity=90.0)
PROXY_RATE_LIMITER = TokenBucketLimiter(rate_per_sec=5.0, capacity=260.0)
COWATCH_CREATE_LIMITER = TokenBucketLimiter(rate_per_sec=0.1, capacity=10.0)
AUDIO_PROXY_SEMAPHORE = threading.BoundedSemaphore(24)
OUTBOUND_PROXY_URL: str = os.environ.get("FEED_PROXY", "").strip()

# Strict app CSP: ZERO 'unsafe-inline' in script-src (engine-level XSS protection for browser ECDSA keys!)
APP_HTML_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https:; "
    "media-src 'self' blob: data: https:; "
    "connect-src 'self' https: http://127.0.0.1:* http://localhost:*; "
    "font-src 'self' data:; "
    "frame-src 'self' https:; "
    "worker-src 'self'; "
    "manifest-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'self'"
)


class PayloadTooLargeError(ValueError):
    """Raised when an HTTP JSON body exceeds the configured byte limit."""


def _normalize_host_port(netloc: str, scheme: str = "") -> str:
    raw = (netloc or "").strip().lower()
    if not raw:
        return ""
    if scheme == "http" and raw.endswith(":80"):
        return raw[:-3]
    if scheme == "https" and raw.endswith(":443"):
        return raw[:-4]
    return raw


BRIDGE_READONLY_ENDPOINTS = (
    "/api/adapters",
    "/api/adapters/query",
    "/api/adapters/context-dive",
    "/api/verify/claim",
)


def is_allowed_bridge_origin(origin_header: str) -> str:
    """Return validated Origin string if allowed to call read-only Feed <-> Aethelnet bridge endpoints, else ''."""
    orig = (origin_header or "").strip()
    if not orig or orig.lower() == "null":
        return ""
    try:
        parsed = urllib.parse.urlparse(orig)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return ""
        if parsed.path not in ("", "/") or parsed.query or parsed.fragment:
            return ""
        host = (parsed.hostname or "").lower()
        canonical = f"{parsed.scheme}://{parsed.netloc}"
    except Exception:
        return ""

    # 1. Public Aethelnet / Aethelburg suite (HTTPS strictly required)
    if parsed.scheme == "https" and (host == "aethelburg.network" or host.endswith(".aethelburg.network")):
        return canonical

    # 2. Local loopback & private Tailscale MagicDNS origins
    if host in ("localhost", "127.0.0.1", "::1") or host.endswith(".ts.net"):
        return canonical

    # 3. Optional explicit allowlist via FEED_BRIDGE_ORIGINS env var
    extra_raw = os.environ.get("FEED_BRIDGE_ORIGINS", "")
    if extra_raw:
        allowed_extras = {item.strip().rstrip("/") for item in extra_raw.split(",") if item.strip()}
        if canonical in allowed_extras:
            return canonical

    return ""


def is_same_origin_request(origin_header: str, host_header: str) -> bool:
    """Allow requests without Origin (same-origin GET/curl/local) or whose Origin host(+port) matches Host."""
    orig = (origin_header or "").strip()
    if not orig:
        return True
    if orig.lower() == "null":
        return False
    try:
        parsed_orig = urllib.parse.urlparse(orig)
        if parsed_orig.scheme not in ("http", "https"):
            return False
        orig_netloc = _normalize_host_port(parsed_orig.netloc, parsed_orig.scheme)
    except Exception:
        return False
    host = _normalize_host_port(host_header, parsed_orig.scheme)
    if not orig_netloc or not host:
        return False
    return orig_netloc == host


def is_allowed_same_site_proxy_request(headers, host_header: str) -> bool:
    """Block cross-site hotlinking/open-proxy abuse on /api/proxy/* & /api/video/subtitles."""
    sec_site = str(headers.get("Sec-Fetch-Site") or "").strip().lower()
    if sec_site == "cross-site":
        return False
    origin = str(headers.get("Origin") or "").strip()
    if origin and not is_same_origin_request(origin, host_header):
        return False
    referer = str(headers.get("Referer") or "").strip()
    if referer:
        try:
            rp = urllib.parse.urlparse(referer)
            ref_origin = f"{rp.scheme}://{rp.netloc}" if rp.scheme and rp.netloc else ""
            if ref_origin and not is_same_origin_request(ref_origin, host_header):
                return False
        except Exception:
            return False
    return True


def _sanitize_host_header(raw_host: str, fallback: str = "127.0.0.1:8092") -> str:
    h = (raw_host or "").strip()
    if h and re.fullmatch(r"[A-Za-z0-9.-]{1,253}(?::\d{1,5})?", h):
        return h
    return fallback


def resolve_allowed_static_path(url_path: str) -> Path | None:
    """Resolve only explicitly allowlisted frontend assets inside ROOT_DIR."""
    clean = urllib.parse.unquote(url_path or "")
    rel = ALLOWED_STATIC_FILES.get(clean)
    if not rel:
        return None
    full = (ROOT_DIR / rel).resolve()
    if full.parent != ROOT_DIR or not full.is_file():
        return None
    return full


def make_cid(seed: str) -> str:
    h = hashlib.blake2b(seed.encode("utf-8", errors="ignore"), digest_size=4).hexdigest()
    return f"blake3:{h}"


def proxy_image_url(raw_img_url: str) -> str:
    u = (raw_img_url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        return ""
    return f"/api/proxy/image?url={urllib.parse.quote(u, safe='')}"


def extract_html_links_and_images(raw_html: str, base_url: str, max_links: int = 5, max_images: int = 3) -> tuple[list[dict], list[str]]:
    """Quickly pull clean outgoing http(s) links and up to max_images meaningful images from an RSS/Atom HTML snippet."""
    if not raw_html:
        return [], []
    imgs: list[str] = []
    seen_imgs: set[str] = set()
    for m in re.finditer(r'(?i)<img[^>]+src=["\']([^"\']+)["\']', raw_html):
        cand = html.unescape(m.group(1)).strip()
        if (
            cand
            and not cand.startswith("data:")
            and not re.search(r"(pixel|tracker|1x1|spacer|feedburner|doubleclick|favicon|avatar|emoji|sprite|\.svg(\?|$))", cand, re.I)
        ):
            full_img = urllib.parse.urljoin(base_url, cand)
            if full_img not in seen_imgs:
                seen_imgs.add(full_img)
                imgs.append(full_img)
                if len(imgs) >= max_images:
                    break
    links: list[dict] = []
    seen_urls: set[str] = {base_url.rstrip("/")}
    for m in re.finditer(r'(?is)<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', raw_html):
        href = html.unescape(m.group(1)).strip()
        label = clean_ws(re.sub(r"<[^>]+>", " ", m.group(2)))[:90]
        if not href or href.startswith(("#", "mailto:", "javascript:")):
            continue
        full = urllib.parse.urljoin(base_url, href)
        if not re.match(r"^https?://", full, re.I):
            continue
        norm = full.rstrip("/")
        if norm in seen_urls or re.search(r"(twitter\.com/intent|facebook\.com/sharer|reddit\.com/submit|linkedin\.com/share)", full, re.I):
            continue
        seen_urls.add(norm)
        dom = (urllib.parse.urlparse(full).hostname or "web").replace("www.", "")
        links.append({
            "id": f"lnk-{make_cid(full).split(':')[1]}",
            "label": label if len(label) >= 4 else dom,
            "url": full,
            "status": "ok",
            "archiveFallback": f"https://web.archive.org/web/*/{full}",
            "isReferencedLink": True,
        })
        if len(links) >= max_links:
            break
    return links, imgs


def extract_html_links_and_image(raw_html: str, base_url: str, max_links: int = 5) -> tuple[list[dict], str]:
    links, imgs = extract_html_links_and_images(raw_html, base_url, max_links=max_links, max_images=1)
    return links, (imgs[0] if imgs else "")


_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_BLOCKED_HOST_SUFFIXES = (".local", ".internal", ".lan", ".home.arpa", ".localhost")
_BLOCKED_HOST_EXACT = {"localhost", "localhost.localdomain", "metadata.google.internal", "metadata"}


def _is_blocked_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Block all private, loopback, link-local, metadata, unspecified, CGNAT, and IPv4-mapped internal IPs."""
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    if (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    ):
        return True
    if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _CGNAT_NET:
        return True
    return False


def validate_public_http_url(raw_url: str, *, allow_local_test: bool = False) -> str:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("URL fehlt")
    if any(ch in url for ch in ("\r", "\n", "\x00")):
        raise ValueError("Ungültige Zeichen in URL")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Nur gültige http:// oder https:// URLs erlaubt")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("URL-Zugangsdaten sind aus Sicherheitsgründen blockiert")
    host = parsed.hostname.strip().lower().rstrip(".")
    if not allow_local_test:
        if host in _BLOCKED_HOST_EXACT or any(host.endswith(sfx) for sfx in _BLOCKED_HOST_SUFFIXES):
            raise ValueError("Lokale/interne Hosts sind aus Sicherheitsgründen blockiert")
        try:
            literal_ip = ipaddress.ip_address(host)
        except ValueError:
            literal_ip = None
        if literal_ip is not None:
            if _is_blocked_ip(literal_ip):
                raise ValueError("Private/lokale IP-Adressen sind aus Sicherheitsgründen blockiert")
        else:
            try:
                infos = socket.getaddrinfo(
                    host,
                    parsed.port or (443 if parsed.scheme == "https" else 80),
                    proto=socket.IPPROTO_TCP,
                )
            except OSError as exc:
                raise ValueError(f"Host nicht auflösbar: {host}") from exc
            for info in infos:
                ip = ipaddress.ip_address(info[4][0])
                if _is_blocked_ip(ip):
                    raise ValueError("Private/lokale IP-Adressen sind aus Sicherheitsgründen blockiert")
    return url


class _SafePublicRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Validate EVERY HTTP redirect hop BEFORE opening a socket (blocks 302 -> 127.0.0.1 / 169.254.169.254 SSRF!)."""

    def __init__(self, *, allow_local_test: bool = False, max_redirects: int = 5):
        super().__init__()
        self.allow_local_test = allow_local_test
        self.max_redirects = max_redirects

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        hops = int(getattr(req, "_feed_redirect_hops", 0)) + 1
        if hops > self.max_redirects:
            raise ValueError("Zu viele Weiterleitungen")
        resolved = urllib.parse.urljoin(req.full_url, str(newurl or "").strip())
        safe_next = validate_public_http_url(resolved, allow_local_test=self.allow_local_test)
        next_req = super().redirect_request(req, fp, code, msg, headers, safe_next)
        if next_req is not None:
            next_req._feed_redirect_hops = hops
            # Strip sensitive headers if crossing origins during a redirect
            old_host = (urllib.parse.urlparse(req.full_url).hostname or "").lower()
            new_host = (urllib.parse.urlparse(safe_next).hostname or "").lower()
            if old_host != new_host:
                for hdr in ("Authorization", "Cookie", "Proxy-Authorization"):
                    next_req.remove_header(hdr)
        return next_req


def safe_urlopen(
    req: urllib.request.Request | str,
    *,
    allow_local_test: bool = False,
    timeout: float = FETCH_TIMEOUT,
    max_redirects: int = 5,
):
    """Hardened urlopen: validates initial URL AND every redirect hop before connecting."""
    target_url = req.full_url if isinstance(req, urllib.request.Request) else str(req)
    validate_public_http_url(target_url, allow_local_test=allow_local_test)
    handlers: list = [_SafePublicRedirectHandler(allow_local_test=allow_local_test, max_redirects=max_redirects)]
    if OUTBOUND_PROXY_URL and not allow_local_test:
        handlers.append(urllib.request.ProxyHandler({"http": OUTBOUND_PROXY_URL, "https": OUTBOUND_PROXY_URL}))
    opener = urllib.request.build_opener(*handlers)
    resp = opener.open(req, timeout=timeout)
    try:
        validate_public_http_url(resp.geturl(), allow_local_test=allow_local_test)
    except Exception:
        resp.close()
        raise
    return resp


def fetch_url_bytes(
    url: str,
    *,
    allow_local_test: bool = False,
    max_bytes: int = MAX_FETCH_BYTES,
    extra_headers: dict[str, str] | None = None,
    timeout: float = FETCH_TIMEOUT,
) -> tuple[bytes, str, str]:
    safe_url = validate_public_http_url(url, allow_local_test=allow_local_test)
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.5",
        "Accept-Language": "de,en;q=0.8",
    }
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(safe_url, headers=headers)
    with safe_urlopen(req, allow_local_test=allow_local_test, timeout=timeout) as resp:
        final_url = resp.geturl()
        ctype = resp.headers.get("Content-Type", "")
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            data = data[:max_bytes]
    return data, ctype, final_url


def _sniff_image_mime(data: bytes) -> str:
    if not data or len(data) < 12:
        return ""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if b"ftypavif" in data[:24] or b"ftypavis" in data[:24]:
        return "image/avif"
    return ""


def fetch_image_bytes_resilient(raw_url: str, *, allow_local_test: bool = False) -> tuple[bytes, str]:
    """Fetch an image with short timeout, magic-byte MIME fallback, hotlink Referer retry, and short LRU cache."""
    key = str(raw_url or "").strip()
    now = time.time()
    with _IMAGE_PROXY_CACHE_LOCK:
        hit = _IMAGE_PROXY_CACHE.get(key)
        if hit and (now - hit[0]) < _IMAGE_PROXY_CACHE_TTL_SEC:
            return hit[2], hit[1]

    img_headers = {"Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"}
    try:
        data, ctype, _ = fetch_url_bytes(
            key,
            allow_local_test=allow_local_test,
            extra_headers=img_headers,
            timeout=IMAGE_FETCH_TIMEOUT,
        )
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            parsed = urllib.parse.urlparse(key)
            origin_ref = f"{parsed.scheme or 'https'}://{parsed.netloc}/" if parsed.netloc else ""
            retry_headers = {**img_headers, **({"Referer": origin_ref} if origin_ref else {})}
            data, ctype, _ = fetch_url_bytes(
                key,
                allow_local_test=allow_local_test,
                extra_headers=retry_headers,
                timeout=IMAGE_FETCH_TIMEOUT,
            )
        else:
            raise

    mime = (ctype.split(";", 1)[0] or "").strip().lower()
    if mime not in SAFE_IMAGE_MIMES:
        sniffed = _sniff_image_mime(data)
        if sniffed in SAFE_IMAGE_MIMES:
            mime = sniffed
        else:
            raise TypeError("Unsupported or unsafe image type")

    if len(data) <= _IMAGE_PROXY_CACHE_MAX_BYTES:
        with _IMAGE_PROXY_CACHE_LOCK:
            if len(_IMAGE_PROXY_CACHE) >= 96:
                oldest = sorted(_IMAGE_PROXY_CACHE.items(), key=lambda kv: kv[1][0])[:24]
                for old_k, _ in oldest:
                    _IMAGE_PROXY_CACHE.pop(old_k, None)
            _IMAGE_PROXY_CACHE[key] = (now, mime, data)
    return data, mime


def resolve_wayback_snapshot(raw_url: str, *, allow_local_test: bool = False) -> str:
    """Resolve the closest archived Wayback Machine snapshot URL for a dead, slow, or expired-DNS link."""
    u = str(raw_url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        raise ValueError("Nur gültige http:// oder https:// URLs erlaubt")
    parsed = urllib.parse.urlparse(u)
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        raise ValueError("Lokale/interne Hosts sind aus Sicherheitsgründen blockiert")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            raise ValueError("Private/lokale IP-Adressen sind aus Sicherheitsgründen blockiert")
    except ValueError as exc:
        if "Sicherheitsgründen" in str(exc):
            raise
    api_url = f"https://archive.org/wayback/available?url={urllib.parse.quote(u, safe='')}"
    raw, ctype, _ = fetch_url_bytes(api_url, allow_local_test=allow_local_test, timeout=7)
    pl = json.loads(decode_bytes(raw, ctype))
    closest = ((pl.get("archived_snapshots") or {}).get("closest") or {}) if isinstance(pl, dict) else {}
    snap_url = str(closest.get("url") or "").strip()
    if snap_url.startswith("http://web.archive.org/"):
        snap_url = "https://" + snap_url[len("http://"):]
    if snap_url and closest.get("available"):
        return snap_url
    return ""


def proxy_audio_url(raw_audio_url: str, *, live: bool = False) -> str:
    u = (raw_audio_url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        return ""
    suffix = "&live=1" if live else ""
    return f"/api/proxy/audio?url={urllib.parse.quote(u, safe='')}{suffix}"


def decode_bytes(raw: bytes, content_type: str = "") -> str:
    m = re.search(r"charset=([a-zA-Z0-9._-]+)", content_type or "", re.I)
    encs = [m.group(1)] if m else []
    encs.extend(["utf-8", "latin-1"])
    for enc in encs:
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode("utf-8", errors="replace")


def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(text or "")).strip()


def clean_source_title(raw: str, fallback: str = "") -> str:
    """Normalize verbose RSS/Atom channel titles like 'tagesschau.de - Die Nachrichten der ARD' -> 'tagesschau.de'."""
    s = clean_ws(raw)
    if s:
        s = re.sub(r"\s*[-–—|·]\s*(Die Nachrichten der ARD|Nachrichten|News|Home|Startseite|RSS|Atom|Feed|Official).*$", "", s, flags=re.I).strip()
        s = re.sub(r"^https?://(www\.)?", "", s, flags=re.I).rstrip("/")
    return (s or clean_ws(fallback) or "Quelle")[:36]


TAG_STOPWORDS = {
    # German
    "aber", "alle", "allem", "allen", "aller", "alles", "also", "andere", "anderen", "anderer", "auch", "auf",
    "aus", "bei", "beim", "bereits", "bis", "dabei", "dadurch", "dafür", "dagegen", "daher", "damit", "danach",
    "dann", "darauf", "daraus", "darin", "darüber", "darum", "das", "dass", "dazu", "dein", "deine", "dem",
    "den", "denn", "der", "deren", "des", "dessen", "dich", "die", "dies", "diese", "diesem", "diesen", "dieser",
    "dieses", "doch", "dort", "durch", "ein", "eine", "einem", "einen", "einer", "eines", "einige", "ersten",
    "etwa", "etwas", "euch", "euer", "für", "ganz", "gegen", "geht", "gibt", "haben", "hatte", "hatten", "heute",
    "hier", "hinter", "ihnen", "ihre", "ihrem", "ihren", "ihrer", "immer", "indem", "ins", "ist", "jahr", "jahre",
    "jahren", "jede", "jedem", "jeden", "jeder", "jedes", "jedoch", "jetzt", "kann", "kein", "keine", "keinen",
    "können", "könnte", "machen", "macht", "manche", "mehr", "mein", "meine", "mit", "muss", "müssen", "nach",
    "neue", "neuem", "neuen", "neuer", "neues", "nicht", "nichts", "noch", "nun", "nur", "oder", "ohne", "sagt",
    "sagte", "schon", "sehr", "sein", "seine", "seinem", "seinen", "seiner", "seit", "selbst", "sich", "sie",
    "sind", "sofort", "sogar", "solche", "soll", "sollen", "sollte", "sondern", "sonst", "sowie", "stand",
    "statt", "über", "uhr", "und", "uns", "unser", "unsere", "unter", "viel", "viele", "vielleicht", "vom",
    "von", "vor", "während", "wann", "war", "waren", "warum", "was", "wegen", "weil", "weit", "weiter", "weitere",
    "welche", "welchem", "welchen", "welcher", "wenn", "wer", "werden", "werde", "wie", "wieder", "will", "wir",
    "wird", "wirst", "wirklich", "wo", "wohl", "wollen", "wollte", "wurde", "wurden", "würde", "zeit", "zum",
    "zur", "zwar", "zwischen",
    # English
    "about", "above", "after", "again", "against", "all", "also", "always", "among", "and", "another", "any",
    "are", "around", "article", "back", "based", "because", "been", "before", "being", "below", "between", "both",
    "but", "can", "cant", "could", "did", "does", "doing", "done", "dont", "down", "during", "each", "even",
    "ever", "every", "few", "first", "for", "from", "full", "further", "general", "get", "gets", "getting",
    "give", "going", "good", "got", "great", "had", "has", "have", "having", "her", "here", "hers", "him", "his",
    "home", "how", "into", "its", "just", "keep", "know", "last", "latest", "less", "like", "little", "long",
    "look", "made", "make", "making", "many", "may", "might", "more", "most", "much", "must", "need", "never",
    "new", "news", "next", "not", "now", "off", "often", "official", "once", "one", "only", "other", "our", "out",
    "over", "own", "part", "people", "per", "post", "posts", "put", "really", "report", "right", "said", "same",
    "say", "says", "see", "she", "should", "show", "since", "some", "something", "still", "story", "such", "take",
    "than", "that", "the", "their", "them", "then", "there", "these", "they", "thing", "things", "think", "this",
    "those", "though", "three", "through", "time", "today", "too", "two", "under", "until", "update", "use",
    "used", "using", "very", "via", "want", "was", "watch", "way", "well", "were", "what", "when", "where",
    "which", "while", "who", "why", "will", "with", "without", "work", "world", "would", "year", "years", "yet",
    "you", "your",
    # Web / feed boilerplate, format labels & conversational fillers
    "http", "https", "www", "com", "org", "net", "html", "htm", "php", "url", "comments", "points", "feed",
    "rss", "atom", "blog", "uncategorized", "none", "null", "true", "false",
    "actually", "absolutely", "noticed", "probably", "someone", "everyone", "anything", "everything",
    "website", "websites", "problem", "problems", "looking", "trying", "wanted", "seems", "looks",
    "maybe", "real", "quite", "rather", "pretty", "better", "best", "worst", "small", "large",
    "using", "build", "built", "building", "create", "creating", "guide", "intro", "introduction",
    "part", "episode", "chapter", "volume", "issue", "review", "notes", "note", "thoughts",
    "released", "release", "version", "complete", "free", "open", "online", "digital", "modern",
    "simple", "easy", "fast", "local", "remote", "daily", "weekly", "monthly", "annual", "study",
    "paper", "research", "book", "books", "photo", "photos", "image", "images", "picture", "audio",
    "video", "track", "song", "album", "stream", "livestream", "radio", "youtube", "bandcamp",
    "audius", "mixcloud", "vimeo", "peertube", "lemmy", "discourse", "marginalia", "smallweb",
    "indieweb", "wikimedia", "wikipedia", "public", "domain", "accessible", "protected", "daisy",
    "library", "lending", "overdrive", "check", "find", "help", "learn", "read", "listen", "start",
    "stop", "change", "changes", "different", "important", "possible", "available", "including",
    "berichtet", "erklärt", "zeigt", "kommt", "bleibt", "stellt", "führt", "bringt", "nennt",
    "fordert", "warnt", "kritisiert", "prüft", "plant", "sucht", "findet", "nutzt", "braucht",
    "gilt", "liegt", "läuft", "zweiten", "dritten", "großen", "kleinen", "guten", "besten",
    "wichtig", "wichtige", "aktuelle", "aktuellen", "teil", "folge", "ausgabe", "artikel",
    "beitrag", "seite", "bild", "bilder", "foto", "fotos", "buch", "bücher", "volltext",
    "forschung", "studie", "studien", "bericht",
    "propose", "proposed", "proposes", "present", "presents", "presented", "shows", "shown",
    "demonstrate", "demonstrates", "introduce", "introduces", "explore", "explores", "exploring",
    "discuss", "discusses", "examine", "examines", "analyze", "analyzes", "provide", "provides",
    "allow", "allows", "enable", "enables", "improve", "improves", "reduce", "reduces",
    "increase", "increases", "accelerate", "accelerates", "require", "requires", "contain",
    "contains", "include", "includes", "support", "supports", "offer", "offers", "become",
    "becomes", "remain", "remains", "suggest", "suggests", "reveal", "reveals", "explain",
    "explains", "describe", "describes", "compare", "compares", "define", "defines", "need",
    "needs", "towards", "beyond", "across", "within", "method", "methods", "approach", "model",
    "models", "system", "systems", "framework", "result", "results", "analysis", "performance",
    "evaluation", "novel", "efficient", "effective", "robust", "scalable", "single", "multi",
    "weist", "lehnt", "setzt", "nimmt", "sieht", "hält", "lässt", "spricht", "schreibt",
    "meldet", "droht", "steigt", "sinkt", "wächst", "zieht", "trifft", "wirft", "greift",
    "sorgt", "ruft", "klagt", "entscheidet", "beschließt", "verlangt", "schlägt", "erwartet",
    "begrüßt", "betont", "antrag", "frage", "thema", "grund", "weise", "ende", "anfang",
    "mitte", "blick", "rolle", "punkt", "zahl", "wert", "form", "platz", "tage", "woche",
    "monat", "menschen", "leute", "leben",
}

# Pure format, platform & catalog boilerplate that belongs in card.format / card.adapterId / card.audioQuality — NOT in Recipe topics!
META_FORMAT_TAGS = {
    "audio", "video", "image", "images", "foto", "fotos", "photo", "photos", "text",
    "paper", "forschung", "buch", "bücher", "book", "books", "volltext", "fulltext",
    "audius", "bandcamp", "mixcloud", "soundcloud", "radio", "livestream", "stream",
    "lossless", "lokal", "local", "peertube", "dailymotion", "vimeo", "discogs",
    "musicbrainz", "freesound", "sample", "samples", "dj-set", "wikimedia", "wikipedia",
    "arena", "are-na", "gallery", "galerie", "smallweb", "indieweb", "marginalia",
    "discourse", "lemmy", "fediverse", "forum", "public-domain", "cc0", "open-access",
    "pdf", "rss", "atom", "web", "feed", "news", "blog", "post", "posts", "article",
    "general", "uncategorized", "home", "music", "musik", "track", "song", "album",
    "mp3", "flac", "wav", "nasa", "accessible-book", "protected-daisy", "in-library",
    "lending-library", "overdrive", "internet-archive", "large-type-books", "youtube",
}

EDITORIAL_TAG_RULES: list[tuple[str, re.Pattern[str]]] = [
    # Transparent negative / noise markers (so 0% Drama / Rausfiltern works on live feeds!)
    ("drama", re.compile(r"\b(?:slams?|blasts?|feud|backlash|outrage|controversy|under\s+fire|fires?\s+back|clapback|scandal|skandal|shitstorm|eklat|drama|netizens?\s+(?:slam|outraged|furious))\b", re.I)),
    ("gerüchte", re.compile(r"\b(?:rumors?|rumours?|allegedly|unconfirmed|dating\s+rumor|leaked|gerüchte?|spekulation(?:en)?|angeblich)\b", re.I)),
    ("hype", re.compile(r"\b(?:goes?\s+viral|breaks?\s+the\s+internet|you\s+won['’]t\s+believe|jaw-?dropping|mind-?blowing|shocks?\s+fans|clickbait|hot\s+take)\b", re.I)),
    # Art, culture, architecture, film, literature & humanities
    ("kunst", re.compile(r"\b(?:kunst(?:werk|geschichte)?|malerei|skulptur|ausstellung|vernissage|fine\s+art|visual\s+art|contemporary\s+art|paintings?|sculptures?|exhibitions?|curat(?:or|ion|ed)|bauhaus|avant-?garde|installation\s+art)\b", re.I)),
    ("fotografie", re.compile(r"\b(?:fotografie|photography|photographer|analog\s+film|35mm|leica|darkroom|gelatin\s+silver|photojournalism|street\s+photography|portrait\s+photography|bildband)\b", re.I)),
    ("architektur", re.compile(r"(?:\b(?:architektur|architects?|architectural|städtebau|baukultur|bauwerk|facade|fassade|brutalis[mt]|pavilions?|timber\s+frame|holzbau|denkmalschutz)\b|(?<!transformer\s)(?<!neural\s)(?<!software\s)(?<!system\s)(?<!network\s)(?<!model\s)(?<!cpu\s)(?<!hardware\s)\barchitecture\b)", re.I)),
    ("urbanismus", re.compile(r"\b(?:urbanis[mt]|urban\s+planning|stadtplanung|stadtentwicklung|gentrifizierung|gentrification|public\s+space|öpnv|public\s+transit|bicycle\s+infrastructure|wohnungsbau|housing\s+crisis)\b", re.I)),
    ("design", re.compile(r"\b(?:typography|typografie|swiss\s+grid|design\s+system|bauhaus|dieter\s+rams|editorial\s+design|graphic\s+design|industrial\s+design|grafikdesign|produktdesign|book\s+design|interaction\s+design)\b", re.I)),
    ("film", re.compile(r"\b(?:cinema|kino|filmmak(?:er|ing)|director|regisseur|cinematography|documentary|dokumentarfilm|screenplay|drehbuch|film\s+festival|berlinale|cannes|arthouse|criterion|35mm\s+print)\b", re.I)),
    ("theater", re.compile(r"\b(?:theater|theatre|bühne|inszenierung|dramaturgie|schauspiel|oper|opera|performance\s+art|tanztheater|volksbühne)\b", re.I)),
    ("literatur", re.compile(r"\b(?:literatur|literature|novels?|roman|erzählung|schriftsteller|buchkritik|literary|poet(?:ry|ik|s)?|lyrik|gedicht(?:e)?|essayistik|verlag|publishing)\b", re.I)),
    ("philosophie", re.compile(r"\b(?:philosoph(?:ie|y|ers?|ical|isch)|epistemolog\w*|ontolog\w*|ethik|ethics|phenomenolog\w*|phänomenolog\w*|dialectic\w*|dialektik|metaphysic\w*|existentialis\w*|stoic\w*|frankfurt\s+school|kritische\s+theorie|žižek|zizek|benjamin|adorno|foucault|arendt|deleuze)\b", re.I)),
    ("geschichte", re.compile(r"\b(?:geschichte|history|histor(?:ian|ians|ical|isch|ische)|archäolog\w*|archaeolog\w*|antike|mittelalter|cold\s+war|kalter\s+krieg|colonial\w*|kolonial\w*|jahrhundert|century|zeitgeschichte|oral\s+history)\b", re.I)),
    ("museum", re.compile(r"\b(?:museum|museen|sammlung|collection\s+care|provenienz|provenance|restitution|kurator\w*|curatorial)\b", re.I)),
    ("kultur", re.compile(r"\b(?:kulturpolitik|cultural\s+policy|kulturgeschichte|subkultur|subculture|gegenkultur|counterculture|popkultur|alltagskultur)\b", re.I)),
    ("handwerk", re.compile(r"\b(?:handwerk|woodworking|tischlerei|keramik|ceramics|pottery|letterpress|buchdruck|bookbinding|buchbinderei|weaving|textil|carpentry|blacksmith|diy|selbstbau|maker)\b", re.I)),
    ("archiv", re.compile(r"\b(?:archive\.org|internet\s+archive|archiv|retro|vintage|preservation|langzeitarchiv)\b", re.I)),
    # Society, politics, economics & media
    ("politik", re.compile(r"\b(?:politik|politics|political|parlament|parliament|bundestag|regierung|government|elections?|wahl(?:en|kampf)?|verfassung|constitution|außenpolitik|foreign\s+policy|gesetzgebung)\b", re.I)),
    ("geopolitik", re.compile(r"\b(?:geopoliti(?:k|cs|cal)|diplomacy|diplomatie|sanktionen|sanctions|nato|united\s+nations|vereinte\s+nationen|seegerichtshof|völkerrecht|international\s+law|sovereignty)\b", re.I)),
    ("gesellschaft", re.compile(r"\b(?:gesellschaft|society|social\s+policy|sozialpolitik|ungleichheit|inequality|gemeinwohl|commons|zivilgesellschaft|civil\s+society|demografie|arbeitswelt|labor\s+union|gewerkschaft)\b", re.I)),
    ("wirtschaft", re.compile(r"\b(?:wirtschaft|economics|economy|inflation|konjunktur|arbeitsmarkt|central\s+bank|ezb|mindestlohn|capitalism|kapitalismus|degrowth|postwachstum|genossenschaft|cooperative)\b", re.I)),
    ("demokratie", re.compile(r"\b(?:demokratie|democracy|democratic|rechtsstaat|rule\s+of\s+law|bürgerbeteiligung|citizen\s+assembly|wahlrecht|menschenrechte|human\s+rights)\b", re.I)),
    ("medien", re.compile(r"\b(?:medienkritik|journalismus|journalism|investigativ\w*|pressefreiheit|press\s+freedom|öffentlich-?rechtlich|public\s+broadcast\w*|medienkompetenz|desinformation|disinformation|propaganda)\b", re.I)),
    ("netzpolitik", re.compile(r"\b(?:netzpolitik|digital\s+rights|überwachung|surveillance|chatkontrolle|open\s+data|net\s+neutrality|netzneutralität|urheberrecht|copyright\s+reform|interoperabilität|dma|dsa)\b", re.I)),
    ("soziologie", re.compile(r"\b(?:soziolog\w*|sociolog\w*|ethnograph\w*|anthropolog\w*|milieu|habitus|klassenfrage|sozialforschung)\b", re.I)),
    ("psychologie", re.compile(r"\b(?:psycholog\w*|neuroscien\w*|neurowissenschaft\w*|kognition|cognition|mental\s+health|psychoanalys\w*|achtsamkeit|burnout|aufmerksamkeit|attention\s+economy)\b", re.I)),
    ("bildung", re.compile(r"\b(?:bildung|education|pädagogik|pedagogy|universität|hochschule|schule|curriculum|didaktik|volkshochschule)\b", re.I)),
    # Ecology, nature, health, astronomy & everyday life
    ("klima", re.compile(r"\b(?:klima(?:wandel|schutz|krise|politik)?|climate\s+(?:change|crisis|policy|science)|co2|decarbon\w*|emissions?|ipcc|globale\s+erwärmung|global\s+warming|gletscher|glacier|permafrost)\b", re.I)),
    ("ökologie", re.compile(r"\b(?:ökolog\w*|ecolog\w*|biodiversit\w*|artenvielfalt|naturschutz|conservation|rewilding|perm[ac]kultur|permaculture|kreislaufwirtschaft|circular\s+economy|nachhaltig\w*|sustainab\w*|waldsterben|moor)\b", re.I)),
    ("energie", re.compile(r"\b(?:energiewende|renewable\s+energy|erneuerbare|photovoltaik|solar\s+power|windkraft|wind\s+energy|wärmepumpe|stromnetz|battery\s+storage|nuclear\s+fusion|kernfusion)\b", re.I)),
    ("landwirtschaft", re.compile(r"\b(?:landwirtschaft|agriculture|agroecolog\w*|agrarkultur|demeter|biodynamic|bodenfruchtbarkeit|soil\s+health|regene?rative\s+farming|saatgut|bauernhof)\b", re.I)),
    ("ernährung", re.compile(r"\b(?:ernährung|nutrition|fermentation|sourdough|sauerteig|gastronomie|culinary|esskultur|food\s+system|kochen|rezeptbuch)\b", re.I)),
    ("medizin", re.compile(r"\b(?:medizin|medicine|medical|clinical\s+trial|klinische\s+studie|epidemiolog\w*|public\s+health|gesundheitswesen|therapie|immunolog\w*|pharmacolog\w*|impfstoff|vaccines?)\b", re.I)),
    ("biologie", re.compile(r"\b(?:biolog\w*|genetics|genetik|crispr|microbiome|mikrobiom|mycolog\w*|pilze|fungi|botany|botanik|evolution|marine\s+biology|meeresbiologie|cellular)\b", re.I)),
    ("astronomie", re.compile(r"\b(?:astronom\w*|astrophysic\w*|exoplanets?|telescopes?|teleskop|james\s+webb|jwst|galaxy|galaxies|galaxie|nebula|black\s+hole|schwarzes\s+loch|supernova|cosmos|kosmos)\b", re.I)),
    ("raumfahrt", re.compile(r"\b(?:raumfahrt|spaceflight|spacecraft|artemis|apollo|iss|international\s+space\s+station|mars\s+rover|orbital|esa|launch\s+vehicle|satellites?|satellit)\b", re.I)),
    # Science & technology (broad, not just audio)
    ("wissenschaft", re.compile(r"\b(?:wissenschaft\w*|scientific|peer-?reviewed|reproducibility|reproduzierbarkeit|forschungsprojekt|interdisziplinär)\b", re.I)),
    ("physik", re.compile(r"\b(?:physik|physics|thermodynamic\w*|electromagnet\w*|relativity|relativität|particle\s+physics|teilchenphysik|optics|optik|fluid\s+dynamics|condensed\s+matter)\b", re.I)),
    ("quanten", re.compile(r"\b(?:quantum|quanten(?:computer|mechanik|physik|kryptografie)?|qubits?|entanglement|verschränkung|superconduct\w*|supraleiter)\b", re.I)),
    ("mathematik", re.compile(r"\b(?:mathematik|mathematics|theorems?|proofs?|topology|topologie|algebra|geometry|geometrie|combinatorics|category\s+theory|stochastic|differential\s+equation)\b", re.I)),
    ("ki", re.compile(r"\b(?:artificial\s+intelligence|künstliche\s+intelligenz|machine\s+learning|maschinelles\s+lernen|deep\s+learning|neural\s+networks?|transformer\s+(?:model|architecture)|large\s+language\s+models?|llms?|diffusion\s+models?|reinforcement\s+learning)\b", re.I)),
    ("software", re.compile(r"\b(?:software\s+engineering|compilers?|databases?|datenbank|distributed\s+systems|algorithm(?:us|en|s)?|programming\s+language|type\s+system|debugging)\b", re.I)),
    ("open-source", re.compile(r"\b(?:open[- ]source|free\s+software|freie\s+software|foss|agpl|gplv3|copyleft|public\s+code|fediverse|activitypub)\b", re.I)),
    ("hardware", re.compile(r"\b(?:hardware|fpga|microcontroller|mikrocontroller|risc-?v|pcb|circuit|schaltplan|embedded\s+systems|raspberry\s+pi|esp32|right\s+to\s+repair)\b", re.I)),
    ("security", re.compile(r"\b(?:cybersecurity|infosec|vulnerabilit\w*|schwachstelle|zero-?day|cryptograph\w*|kryptograf\w*|post-?quantum|penetration\s+test|sandbox|supply\s+chain\s+attack)\b", re.I)),
    ("local-first", re.compile(r"\b(?:local-?first|offline-?first|crdt|sqlite|self-?hosted|peer-?to-?peer)\b", re.I)),
    ("privacy", re.compile(r"\b(?:privacy|datenschutz|e2ee|end-to-end\s+encrypt|encryption|verschlüsselung)\b", re.I)),
    ("rust", re.compile(r"\b(?:rust|rustlang|cargo|wasm|webassembly)\b", re.I)),
    ("linux", re.compile(r"\b(?:linux|kernel|fedora|debian|arch\s+linux|wayland|gnome|kde|silverblue)\b", re.I)),
    ("robotik", re.compile(r"\b(?:robotik|robotics|autonomous\s+robot|humanoid|actuator|mechatronik)\b", re.I)),
    ("kybernetik", re.compile(r"\b(?:kybernetik|cybernetics|systems\s+theory|systemtheorie|feedback\s+loop|whole\s+earth|stafford\s+beer|norbert\s+wiener)\b", re.I)),
    # Specific music, sound & subculture genres (never catch-all #audio!)
    ("dsp", re.compile(r"\b(?:dsp|zero-delay|biquad|oscillator|wavetable|fft|reverb\s+algorithm|audio\s+plugin|vst3|clap\s+plugin)\b", re.I)),
    ("synth", re.compile(r"\b(?:synth(?:esizer)?|eurorack|modular\s+synth|analog\s+synth|tape\s+saturation|tape\s+loop|sequencer|drum\s+machine)\b", re.I)),
    ("klangkunst", re.compile(r"\b(?:sound\s+art|klangkunst|acousmatic|akusmatik|electroacoustic|spatial\s+audio|ambisonic|soundscape|klanginstallation)\b", re.I)),
    ("field-recording", re.compile(r"\b(?:field\s+record(?:ing|ings)?|phonography|nature\s+sounds|hydrophone|contact\s+mic)\b", re.I)),
    ("podcast", re.compile(r"\b(?:podcast|hörspiel|radio\s+feature|radio\s+documentary|audio\s+essay)\b", re.I)),
    ("jazz", re.compile(r"\b(?:jazz|bebop|free\s+jazz|spiritual\s+jazz|modal\s+jazz|saxophone|contrabass|big\s+band)\b", re.I)),
    ("klassik", re.compile(r"\b(?:classical\s+music|klassische\s+musik|kammermusik|chamber\s+music|symphony|sinfonie|string\s+quartet|streichquartett|baroque|barock|neue\s+musik)\b", re.I)),
    ("ambient", re.compile(r"\b(?:ambient|drone\s+music|minimalism|generative\s+music|brian\s+eno)\b", re.I)),
    ("experimental", re.compile(r"\b(?:experimental\s+music|musique\s+concr[eè]te|avant-?garde\s+music|microsound|glitch\s+music|noise\s+music)\b", re.I)),
    ("kpop", re.compile(r"\b(?:k-?pop|bts|blackpink|newjeans|stray\s+kids|seventeen|aespa|le\s+sserafim|ateez|enhypen|twice|itzy|jungkook|jimin|suga|taehyung|jennie|jisoo|hybe|sm\s+entertainment|jyp|yg\s+entertainment)\b", re.I)),
    ("live-vocals", re.compile(r"\b(?:live\s+vocals?|unplugged|tiny\s+desk|acoustic|live\s+session|live\s+band|encore|a\s+cappella|raw\s+mic)\b", re.I)),
    ("choreo", re.compile(r"\b(?:choreo(?:graphy)?|dance\s+practice|practice\s+room|stage\s+mix|performance\s+video)\b", re.I)),
    ("backstage", re.compile(r"\b(?:backstage|behind\s+the\s+scenes|studio\s+diary|making\s+of|rehearsal)\b", re.I)),
    ("032c", re.compile(r"\b(?:032c|st\.?\s*agnes|joerg\s+koch)\b", re.I)),
    ("balenciaga", re.compile(r"\b(?:balenciaga|demna|crist[oó]bal)\b", re.I)),
    ("fashion", re.compile(r"\b(?:fashion|couture|runway|menswear|womenswear|ready-to-wear|rtw|tailoring|margiela|rick\s+owens|issey\s+miyake|dazed|anothermag|mode)\b", re.I)),
    ("runway", re.compile(r"\b(?:runway|catwalk|fashion\s+week|paris\s+fashion|fw2\d|ss2\d|couture)\b", re.I)),
    ("brutalism", re.compile(r"\b(?:brutalis[mt]|monochrome|concrete\s+architecture|beton)\b", re.I)),
    ("nihei", re.compile(r"\b(?:nihei|tsutomu\s+nihei|biomega|abara|knights\s+of\s+sidonia|megastructure)\b", re.I)),
    ("blame", re.compile(r"\b(?:blame!|killy|silicon\s+life|safeguard|megastructure)\b", re.I)),
    ("cyberpunk-90s", re.compile(r"\b(?:serial\s+experiments\s+lain|ghost\s+in\s+the\s+shell|texhnolyze|ergo\s+proxy|akira|angel['’]s\s+egg|mamoru\s+oshii|yoshitoshi\s+abe|cyberpunk)\b", re.I)),
    ("anime", re.compile(r"\b(?:anime|ova|sakuga|studio\s+ghibli|madhouse|production\s+i\.g|gainax|cel\s+animation)\b", re.I)),
    ("manga", re.compile(r"\b(?:manga|seinen|tankobon|kodansha|shonen|mangaka)\b", re.I)),
    ("hip-hop", re.compile(r"\b(?:hip[\s_-]?hop|boom[\s_-]?bap|rap\s+album|beatsmith)\b", re.I)),
    ("lo-fi", re.compile(r"\b(?:lo[\s_-]?fi)\b", re.I)),
    ("post-punk", re.compile(r"\b(?:post[\s_-]?punk)\b", re.I)),
    ("dub-techno", re.compile(r"\b(?:dub[\s_-]?techno)\b", re.I)),
    ("trip-hop", re.compile(r"\b(?:trip[\s_-]?hop)\b", re.I)),
    ("drum-and-bass", re.compile(r"\b(?:drum\s*(?:and|&|n)\s*bass|dnb|jungle)\b", re.I)),
    ("sci-fi", re.compile(r"\b(?:sci[\s_-]?fi|science\s+fiction)\b", re.I)),
]

# v74/v247: Automated Tag Quality Control (canonicalizes noisy variants + bilingual DE/EN topics so Recipes match cleanly!)
TAG_CANONICAL_ALIASES: dict[str, str] = {
    "hiphop": "hip-hop",
    "hip-hop": "hip-hop",
    "hip_hop": "hip-hop",
    "lofi": "lo-fi",
    "lo-fi": "lo-fi",
    "lo_fi": "lo-fi",
    "postpunk": "post-punk",
    "post-punk": "post-punk",
    "dubtechno": "dub-techno",
    "dub-techno": "dub-techno",
    "triphop": "trip-hop",
    "trip-hop": "trip-hop",
    "synthpop": "synth-pop",
    "synth-pop": "synth-pop",
    "dnb": "drum-and-bass",
    "drum-n-bass": "drum-and-bass",
    "drum-and-bass": "drum-and-bass",
    "scifi": "sci-fi",
    "sci-fi": "sci-fi",
    "k-pop": "kpop",
    "shoegazing": "shoegaze",
    "ambient-music": "ambient",
    "electronic-music": "electronic",
    "experimental-music": "experimental",
    "hip-hop-rap": "hip-hop",
    "hiphop-rap": "hip-hop",
    "architecture": "architektur",
    "architectural": "architektur",
    "urbanism": "urbanismus",
    "urban-planning": "urbanismus",
    "photography": "fotografie",
    "photojournalism": "fotografie",
    "art": "kunst",
    "arts": "kunst",
    "fine-art": "kunst",
    "visual-art": "kunst",
    "visual-arts": "kunst",
    "painting": "malerei",
    "paintings": "malerei",
    "sculpture": "skulptur",
    "literature": "literatur",
    "poetry": "lyrik",
    "philosophy": "philosophie",
    "history": "geschichte",
    "politics": "politik",
    "geopolitics": "geopolitik",
    "society": "gesellschaft",
    "economics": "wirtschaft",
    "economy": "wirtschaft",
    "democracy": "demokratie",
    "climate": "klima",
    "climate-change": "klima",
    "ecology": "ökologie",
    "sustainability": "ökologie",
    "nature": "natur",
    "energy": "energie",
    "agriculture": "landwirtschaft",
    "nutrition": "ernährung",
    "food": "ernährung",
    "cooking": "ernährung",
    "medicine": "medizin",
    "health": "medizin",
    "biology": "biologie",
    "astronomy": "astronomie",
    "astrophysics": "astronomie",
    "space": "raumfahrt",
    "spaceflight": "raumfahrt",
    "science": "wissenschaft",
    "physics": "physik",
    "mathematics": "mathematik",
    "math": "mathematik",
    "quantum": "quanten",
    "quantum-computing": "quanten",
    "quantum-physics": "quanten",
    "ai": "ki",
    "artificial-intelligence": "ki",
    "machine-learning": "ki",
    "deep-learning": "ki",
    "llm": "ki",
    "opensource": "open-source",
    "foss": "open-source",
    "cybersecurity": "security",
    "infosec": "security",
    "robotics": "robotik",
    "cybernetics": "kybernetik",
    "cinema": "film",
    "movies": "film",
    "theatre": "theater",
    "culture": "kultur",
    "typography": "typografie",
    "journalism": "medien",
    "media": "medien",
    "education": "bildung",
    "sociology": "soziologie",
    "psychology": "psychologie",
    "craft": "handwerk",
    "sound-art": "klangkunst",
    "field-recordings": "field-recording",
    "synthesizer": "synth",
    "synthesizers": "synth",
    "classical": "klassik",
    "classical-music": "klassik",
}

ARXIV_CATEGORY_TAGS: dict[str, str] = {
    "cs.ai": "ki",
    "cs.lg": "ki",
    "cs.cl": "ki",
    "cs.cv": "ki",
    "cs.ne": "ki",
    "cs.ro": "robotik",
    "cs.cr": "security",
    "cs.hc": "design",
    "cs.cy": "gesellschaft",
    "cs.se": "software",
    "cs.pl": "software",
    "cs.db": "software",
    "cs.dc": "software",
    "cs.os": "software",
    "cs.sd": "dsp",
    "eess.as": "dsp",
    "eess.sp": "dsp",
    "quant-ph": "quanten",
    "astro-ph": "astronomie",
    "cond-mat": "physik",
    "hep-th": "physik",
    "hep-ph": "physik",
    "hep-ex": "physik",
    "gr-qc": "physik",
    "nucl-th": "physik",
    "physics": "physik",
    "math": "mathematik",
    "stat": "mathematik",
    "q-bio": "biologie",
    "q-fin": "wirtschaft",
    "econ": "wirtschaft",
    "nlin": "physik",
}

DOMAIN_TOPIC_HINTS: dict[str, str] = {
    "quantamagazine.org": "wissenschaft",
    "netzpolitik.org": "netzpolitik",
    "archdaily.com": "architektur",
    "dezeen.com": "architektur",
    "hyperallergic.com": "kunst",
    "monopol-magazin.de": "kunst",
    "e-flux.com": "kunst",
    "perlentaucher.de": "literatur",
    "lrb.co.uk": "literatur",
    "aeon.co": "philosophie",
    "carbonbrief.org": "klima",
    "publicdomainreview.org": "geschichte",
    "itsnicethat.com": "design",
    "brandnew": "design",
    "letterformarchive.org": "typografie",
    "mubi.com": "film",
    "criterion.com": "film",
}


def _arxiv_cat_to_tag(cat: str) -> str:
    c = clean_ws(cat or "").lower()
    if not c:
        return ""
    if c in ARXIV_CATEGORY_TAGS:
        return ARXIV_CATEGORY_TAGS[c]
    prefix = c.split(".", 1)[0]
    return ARXIV_CATEGORY_TAGS.get(prefix, "")


TAG_NOISE_FRAGMENTS = {"hip", "hop", "lo", "fi", "sci", "sub", "pre", "non", "pro", "music", "track", "song", "album", "video", "audio", "foto", "photo", "image"}


def _canonicalize_auto_tag(raw: str, *, allow_meta: bool = False) -> str:
    """Clean & canonicalize machine-extracted tags (prevents #hip + #hop splits, duplicates & format/platform pollution)."""
    s = re.sub(r"[^a-z0-9äöüß-]+", "-", clean_ws(raw or "").lower()).strip("-")
    s = re.sub(r"-{2,}", "-", s)
    if not s:
        return ""
    s = TAG_CANONICAL_ALIASES.get(s, s)
    if len(s) < 2 or len(s) > 24 or s.isdigit():
        return ""
    if not allow_meta and (s in TAG_NOISE_FRAGMENTS or s in META_FORMAT_TAGS):
        return ""
    return s


def extract_content_tags(
    title: str,
    body: str,
    domain: str,
    existing_tags: list[str] | None = None,
    *,
    has_audio: bool = False,
    is_youtube: bool = False,
    max_tags: int = 6,
) -> tuple[list[str], list[str]]:
    """Deterministic, 100% local topic tagging from curated taxonomy + explicit subjects + distinctive terms.
    Format & platform labels (audio/video/foto/bandcamp/audius/paper/buch/rss) stay in card.format & card.source,
    never polluting Recipe topics! Returns (tags[:max_tags], text_terms[:10]).
    """
    tags: list[str] = []
    generic_skip = {"rss", "atom", "web", "feed", "news", "general", "uncategorized", "home", "blog", "post"}

    def add_tag(raw: str, *, allow_meta: bool = False) -> None:
        slug = _canonicalize_auto_tag(raw, allow_meta=allow_meta)
        if slug and slug not in tags:
            tags.append(slug)

    # 1. Transparent multidisciplinary topic & negative-filter rules FIRST (checked on title + lead text)
    clean_title = re.sub(r"https?://\S+", " ", title or "")
    clean_body = re.sub(r"https?://\S+", " ", (body or "")[:650])
    haystack = f"{clean_title}\n{clean_body}"
    for tag_slug, pattern in EDITORIAL_TAG_RULES:
        if pattern.search(haystack):
            add_tag(tag_slug)

    # 2. Domain-level editorial hint (only for specialized publications, never generic hosts)
    dom_norm = re.sub(r"^www\.", "", clean_ws(domain or "").lower())
    if dom_norm in DOMAIN_TOPIC_HINTS:
        add_tag(DOMAIN_TOPIC_HINTS[dom_norm])

    # 3. Explicit feed/adapter subjects & genres (filter pure format/platform boilerplate)
    for raw in existing_tags or []:
        raw_low = clean_ws(str(raw or "")).lower()
        # Preserve explicitly tagged Nina Protocol links (distill provenance compatibility)
        allow_m = raw_low == "nina-protocol"
        slug = _canonicalize_auto_tag(raw_low, allow_meta=allow_m)
        if slug and slug not in generic_skip and slug not in tags:
            tags.append(slug)

    # 4. Frequency-weighted distinctive content terms from title (2.5x) & body (1x)
    scores: dict[str, float] = {}
    first_pos: dict[str, int] = {}
    token_re = re.compile(r"[A-Za-zÄÖÜäöüß][A-Za-z0-9ÄÖÜäöüß-]{2,19}")
    host_root = re.sub(r"[^a-z0-9]+", "", (dom_norm.split(".")[0] if dom_norm else ""))

    def scan_text(txt: str, weight: float, base_pos: int) -> None:
        for idx, m in enumerate(token_re.finditer(txt)):
            tok = m.group(0).lower().strip("-")
            if len(tok) < 3 or tok in TAG_STOPWORDS or tok in generic_skip or tok in META_FORMAT_TAGS or tok.isdigit():
                continue
            if re.match(r"^[a-z]-\d", tok):
                continue
            if tok == host_root and len(tok) <= 6:
                continue
            canon = TAG_CANONICAL_ALIASES.get(tok, tok)
            if canon in META_FORMAT_TAGS or canon in TAG_NOISE_FRAGMENTS:
                continue
            scores[canon] = scores.get(canon, 0.0) + weight
            if canon not in first_pos:
                first_pos[canon] = base_pos + idx

    scan_text(clean_title, 2.5, 0)
    scan_text(clean_body, 1.0, 100)

    # Prefer curated taxonomy + repeated/title terms; never pad strong curated cards with single-hit body filler words
    ranked_terms = sorted(scores.keys(), key=lambda t: (-scores[t], first_pos.get(t, 999), t))
    curated_count = len(tags)
    target_cap = max(3, min(max_tags, 5))
    min_kw_score = 2.0 if curated_count >= 2 else 1.0
    for term in ranked_terms:
        if len(tags) >= target_cap:
            break
        if scores.get(term, 0.0) < min_kw_score and len(tags) >= 2:
            continue
        add_tag(term)

    # Keep YouTube origin tag ONLY at the very end when explicitly flagged (frontend Recipe Radar strips it as platform meta)
    if is_youtube and "youtube" not in tags:
        if len(tags) >= max_tags:
            tags = tags[: max_tags - 1]
        tags.append("youtube")

    if not tags and host_root and host_root not in META_FORMAT_TAGS and len(host_root) >= 3:
        tags.append(host_root[:22])

    text_terms = list(dict.fromkeys([*tags, *ranked_terms]))[:10]
    return tags[:max_tags], text_terms


def strip_html_tags(raw: str) -> str:
    if not raw:
        return ""
    s = re.sub(r"(?is)<(script|style|noscript|svg|iframe).*?</\1>", " ", raw)
    s = re.sub(r"(?is)<br\s*/?>", "\n", s)
    s = re.sub(r"(?is)</(p|div|li|blockquote|h[1-6])>", "\n", s)
    s = re.sub(r"(?is)<[^>]+>", " ", s)
    s = html.unescape(s)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in s.splitlines()]
    return "\n".join(ln for ln in lines if ln).strip()


# ==================== UNIFIED EDITORIAL GATE & LINK-ROT CLASSIFIER (v217) ====================
# Single canonical normalizer applied across ALL user RSS/Atom feeds, web distillations & all 24 adapters.
_TRACKING_QUERY_PARAMS = {
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id", "utm_name",
    "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igsh", "igshid",
    "ref", "ref_src", "ref_url", "s", "si", "feature", "spm", "_hsenc", "_hsmi", "mkt_tok",
}
_TRACKING_PIXEL_RE = re.compile(
    r"(?:feeds\.feedburner\.com/~(?:ff|r)/|stats\.wordpress\.com/|pixel\.wp\.com|doubleclick\.net|"
    r"googlesyndication\.com|list-manage\.com/track|mailchimp\.com/.*/open|substackcdn\.com/.*/spacer|"
    r"analytics\.|beacon\.|tracker\.|/1x1\.(?:gif|png)|spacer\.(?:gif|png)|blank\.(?:gif|png)|"
    r"gravatar\.com/avatar/)",
    re.I,
)
_RSS_BOILERPLATE_TAIL_RE = re.compile(
    r"(?is)(?:\s*(?:the post\s+.{0,160}\s+appeared first on\s+.{0,120}\.?|"
    r"der beitrag\s+.{0,160}\s+erschien zuerst auf\s+.{0,120}\.?|"
    r"submitted by\s+/u/[A-Za-z0-9_-]+\s*(?:\[link\]|\s)*\[comments\].*$|"
    r"(?:continue reading|read more|read the full (?:article|story|post)|weiterlesen|mehr lesen|view this post on\s+\S+|discuss on hacker news|comments?)\s*(?:→|»|->|\.\.\.|…)?\s*$))",
)
_PARKED_DOMAIN_RE = re.compile(
    r"\b(?:buy this domain|this domain (?:is|may be) for sale|domain is for sale|inquire about this domain|"
    r"sedo domain parking|sedoparking|afternic|hugedomains|dan\.com|godaddy\.com/domainsearch|"
    r"parked free, courtesy of|this domain has expired|domain expired|renew this domain|"
    r"account suspended|this account has been suspended|website coming soon|"
    r"apache2 (?:ubuntu|debian) default page|welcome to nginx!|default web site page|"
    r"future home of something quite cool|related searches\s+sponsored listings)\b",
    re.I,
)
_SOFT_404_TITLE_RE = re.compile(
    r"^(?:(?:error\s*)?404(?:\b|\s*[-:–|])|page not found|not found|seite nicht gefunden|"
    r"410 gone|403 forbidden|access denied|502 bad gateway|503 service unavailable|"
    r"500 internal server error|domain (?:expired|for sale|parked)|account suspended|"
    r"index of /|welcome to nginx|apache2 .* default page|just a moment\.\.\.|attention required!?)",
    re.I,
)
_SOFT_404_BODY_RE = re.compile(
    r"\b(?:404\s*[-–:]?\s*(?:page\s+)?not found|the page you (?:are looking for|requested) (?:could not be found|does not exist|was moved|has been removed)|"
    r"diese seite (?:existiert nicht|wurde nicht gefunden|konnte nicht gefunden werden)|"
    r"sorry, we couldn['’]t find that page|410 gone|this site can['’]t be reached)\b",
    re.I,
)


def _strip_tracking_params(url: str) -> str:
    """Remove utm_*, fbclid, gclid, ref etc. cleanly from HTTP(S) URLs without altering path or meaningful query args."""
    u = (url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        return u
    try:
        p = urllib.parse.urlparse(u)
        if not p.query:
            return u
        pairs = urllib.parse.parse_qsl(p.query, keep_blank_values=True)
        clean_pairs = [(k, v) for (k, v) in pairs if k.lower() not in _TRACKING_QUERY_PARAMS and not k.lower().startswith("utm_")]
        if len(clean_pairs) == len(pairs):
            return u
        new_q = urllib.parse.urlencode(clean_pairs, doseq=True)
        return urllib.parse.urlunparse((p.scheme, p.netloc, p.path, p.params, new_q, p.fragment))
    except Exception:
        return u


def _is_tracking_pixel_url(url: str) -> bool:
    u = (url or "").strip()
    if not u:
        return True
    # Unwrap local proxy_image_url(/api/proxy/image?url=...)
    if u.startswith("/api/proxy/image?"):
        try:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
            u = (qs.get("url") or [""])[0]
        except Exception:
            pass
    return bool(_TRACKING_PIXEL_RE.search(u))


def _scrub_editorial_boilerplate(text: str) -> str:
    """Decode double-encoded HTML entities, strip zero-width chars, emoji shortcodes & RSS footer boilerplate."""
    if not text:
        return ""
    s = html.unescape(html.unescape(str(text)))
    s = re.sub(r"[\u200b-\u200f\ufeff]", "", s)
    s = s.replace("\u00a0", " ")
    s = re.sub(r"(?<!\w):[a-z0-9_+-]{2,32}:(?!\w)", " ", s, flags=re.I)
    s = re.sub(r"\s*\[\s*(?:\.\.\.|…)\s*\]\s*$", "…", s)
    s = _RSS_BOILERPLATE_TAIL_RE.sub("", s)
    return clean_ws(s)


def _clean_editorial_title(raw_title: str, site_hint: str = "") -> str:
    """Clean double-encoded entities and strip redundant trailing `| Site Name` when already shown in meta/cluster."""
    t = _scrub_editorial_boilerplate(raw_title)
    if not t:
        return "Ohne Titel"
    hint = clean_ws(site_hint or "").lower()
    if hint and len(hint) >= 3:
        for sep in (" | ", " — ", " – ", " - ", " :: ", " · "):
            if sep in t:
                head, tail = t.rsplit(sep, 1)
                tail_l = tail.strip().lower().replace("www.", "")
                if len(head.strip()) >= 14 and (tail_l == hint or hint in tail_l or tail_l in hint):
                    t = head.strip()
                    break
    return _trim_editorial(t, 140) if len(t) > 140 else t


def _extract_rss_editorial_blocks(desc_raw: str, fallback_title: str) -> tuple[str, list[dict]]:
    """Parse RSS/Atom HTML content preserving <blockquote> as native Feed quote blocks and scrubbing boilerplate."""
    if not desc_raw:
        return "", []
    blocks: list[dict] = []
    seen_norm: set[str] = set()

    def _push_block(btype: str, txt: str, cap: int) -> None:
        cleaned = _scrub_editorial_boilerplate(txt)
        if not cleaned or len(cleaned) < 16:
            return
        norm = cleaned.lower()[:90]
        if norm in seen_norm:
            return
        seen_norm.add(norm)
        blocks.append({"type": btype, "text": _trim_editorial(cleaned, cap)})

    # Extract explicit <blockquote> elements as real Swiss editorial quotes first
    for m_q in re.finditer(r"(?is)<blockquote[^>]*>(.*?)</blockquote>", desc_raw):
        if len(blocks) >= 5:
            break
        qt = strip_html_tags(m_q.group(1))
        _push_block("quote", qt, 420)

    no_quotes = re.sub(r"(?is)<blockquote[^>]*>.*?</blockquote>", "\n", desc_raw)
    plain = strip_html_tags(no_quotes)
    for para in plain.split("\n"):
        if len(blocks) >= 6:
            break
        _push_block("text", para, 760)

    lead = ""
    for b in blocks:
        if b["type"] in ("text", "quote"):
            lead = _trim_editorial(b["text"], 235)
            break
    if not lead and fallback_title:
        lead = _trim_editorial(_scrub_editorial_boilerplate(fallback_title), 235)
    return lead, blocks


def classify_editorial_health(card: dict, *, http_status: int | None = None) -> tuple[str, str]:
    """Distinguish Old-Web Gold & substantive editorial cards ('feature') from thin stubs ('thin')
    and dead/parked/soft-404 link rot ('broken') or Wayback rescues ('archived').
    Returns (editorialTier, linkHealth).
    """
    existing_health = str(card.get("linkHealth") or "").strip().lower()
    title = clean_ws(str(card.get("title") or ""))
    body = clean_ws(str(card.get("body") or ""))
    blocks = card.get("blocks") if isinstance(card.get("blocks"), list) else []
    prose_blocks = [
        clean_ws(str(b.get("text") or ""))
        for b in blocks
        if isinstance(b, dict) and b.get("type") in ("text", "quote") and clean_ws(str(b.get("text") or ""))
    ]
    total_prose_chars = sum(len(t) for t in prose_blocks) or len(body)
    combined_sample = f"{title}\n{body}\n{' '.join(prose_blocks[:2])}"

    has_media = bool(
        card.get("coverImage")
        or any(isinstance(b, dict) and b.get("type") in ("audio", "video", "image", "gallery", "formula", "code") for b in blocks)
    )
    has_rich_structure = any(
        isinstance(b, dict) and b.get("type") in ("quote", "code", "formula", "audio", "video", "gallery")
        for b in blocks
    )
    has_hops = bool(card.get("smallWebHops"))

    # 1. Explicit Wayback-rescued archival item
    if existing_health == "archived":
        return "archived", "archived"

    # 2. Broken / Dead / Parked / Soft-404 detection
    if http_status is not None and http_status >= 400:
        return "broken", "broken"
    if existing_health == "broken":
        return "broken", "broken"
    if _SOFT_404_TITLE_RE.search(title):
        return "broken", "broken"
    if _PARKED_DOMAIN_RE.search(combined_sample) and total_prose_chars < 650:
        return "broken", "broken"
    if _SOFT_404_BODY_RE.search(combined_sample) and total_prose_chars < 450 and not has_media:
        return "broken", "broken"

    link_health = existing_health if existing_health in ("live", "unchecked") else ("live" if card.get("isWebDistilled") else "unchecked")

    # 3. Prominent Editorial Feature / Old-Web Gold (rich prose, quotes, code, audio/video/gallery, or blogroll-connected essays)
    if (
        (len(prose_blocks) >= 2 and total_prose_chars >= 220)
        or (total_prose_chars >= 320)
        or (has_rich_structure and (total_prose_chars >= 70 or has_media))
        or (card.get("isWebDistilled") and len(prose_blocks) >= 2 and total_prose_chars >= 140)
        or (has_hops and total_prose_chars >= 120)
    ):
        return "feature", link_health

    # 4. Thin / Unformatted Stub (kept quietly in background until opened/distilled)
    is_nav_like = _looks_like_nav_snippet(body) if "_looks_like_nav_snippet" in globals() else (len(body) < 34)
    if not has_media and (total_prose_chars < 50 or (is_nav_like and len(prose_blocks) <= 1)):
        return "thin", link_health

    return "standard", link_health


def normalize_editorial_card(card: dict, *, http_status: int | None = None) -> dict:
    """Single canonical editorial gate for EVERY Feed card (RSS/Atom, Web Distiller & all 24 Adapters).
    Enforces clean titles, sentence-safe trims, tracking-pixel/param removal, block deduplication & signal-tier tagging.
    """
    if not isinstance(card, dict):
        return card
    site_hint = str(card.get("cluster") or card.get("author") or "")
    card["title"] = _clean_editorial_title(str(card.get("title") or "Ohne Titel"), site_hint)
    if card.get("author"):
        card["author"] = _scrub_editorial_boilerplate(str(card["author"]))[:56]

    # 1. Strip tracking pixels from coverImage & mediaImages
    cov = str(card.get("coverImage") or "").strip()
    if cov and _is_tracking_pixel_url(cov):
        card["coverImage"] = None
    if isinstance(card.get("mediaImages"), list):
        clean_imgs = [u for u in card["mediaImages"] if isinstance(u, str) and u.strip() and not _is_tracking_pixel_url(u)]
        card["mediaImages"] = clean_imgs
        if not card.get("coverImage") and clean_imgs:
            card["coverImage"] = clean_imgs[0]

    # 2. Clean & deduplicate blocks (preserving audio/video/image/gallery/quote/code/formula intact)
    raw_blocks = card.get("blocks") if isinstance(card.get("blocks"), list) else []
    clean_blocks: list[dict] = []
    seen_text_keys: set[str] = set()
    title_norm = re.sub(r"[^a-z0-9äöüß]+", "", card["title"].lower())
    for blk in raw_blocks:
        if not isinstance(blk, dict):
            continue
        btype = blk.get("type")
        if btype == "image":
            iu = str(blk.get("imageUrl") or "").strip()
            if not iu or _is_tracking_pixel_url(iu):
                continue
            clean_blocks.append(blk)
        elif btype == "gallery":
            items = [it for it in (blk.get("items") or []) if isinstance(it, dict) and not _is_tracking_pixel_url(str(it.get("imageUrl") or ""))]
            if len(items) >= 2:
                clean_blocks.append({**blk, "items": items})
            elif len(items) == 1:
                clean_blocks.append({"type": "image", "imageUrl": items[0]["imageUrl"], "caption": items[0].get("caption", "")})
        elif btype in ("text", "quote"):
            raw_t = str(blk.get("text") or "")
            is_heading = raw_t.startswith("**") and raw_t.endswith("**") and len(raw_t) <= 130
            if is_heading:
                ht = _scrub_editorial_boilerplate(raw_t.strip("*"))
                if ht:
                    clean_blocks.append({**blk, "text": f"**{ht}**"})
                continue
            ct = _scrub_editorial_boilerplate(raw_t)
            if not ct:
                continue
            tkey = re.sub(r"[^a-z0-9äöüß]+", "", ct.lower())[:80]
            if tkey and tkey in seen_text_keys:
                continue
            if tkey:
                seen_text_keys.add(tkey)
            clean_blocks.append({**blk, "text": _trim_editorial(ct, 1800 if btype == "text" else 480)})
        else:
            clean_blocks.append(blk)

    # Drop a redundant text block identical to title when richer prose blocks already exist
    prose_cnt = sum(1 for b in clean_blocks if b.get("type") in ("text", "quote"))
    if prose_cnt >= 2 and title_norm:
        clean_blocks = [
            b for b in clean_blocks
            if not (b.get("type") == "text" and re.sub(r"[^a-z0-9äöüß]+", "", str(b.get("text") or "").lower()) == title_norm)
        ]
    if not clean_blocks:
        fallback_b = _scrub_editorial_boilerplate(str(card.get("body") or card["title"]))
        clean_blocks = [{"type": "text", "text": _trim_editorial(fallback_b or card["title"], 235)}]
    card["blocks"] = clean_blocks

    # 3. Clean sentence-safe body teaser (never mid-word truncated)
    raw_body = _scrub_editorial_boilerplate(str(card.get("body") or ""))
    if not raw_body or len(raw_body) < 12:
        first_prose = next(
            (str(b.get("text") or "").strip("*") for b in clean_blocks if b.get("type") in ("text", "quote") and str(b.get("text") or "").strip()),
            card["title"],
        )
        raw_body = _scrub_editorial_boilerplate(first_prose)
    card["body"] = _trim_editorial(raw_body, 235)

    # 4. Clean, strip tracking params & deduplicate outgoingLinks (with guaranteed archiveFallback)
    if isinstance(card.get("outgoingLinks"), list):
        clean_links: list[dict] = []
        seen_lu: set[str] = set()
        for lnk in card["outgoingLinks"]:
            if not isinstance(lnk, dict):
                continue
            u = _strip_tracking_params(str(lnk.get("url") or "").strip())
            if not u:
                continue
            uk = u.rstrip("/").lower()
            if uk in seen_lu:
                continue
            seen_lu.add(uk)
            next_lnk = {**lnk, "url": u}
            if re.match(r"^https?://", u, re.I) and not next_lnk.get("archiveFallback"):
                next_lnk["archiveFallback"] = f"https://web.archive.org/web/*/{u}"
            if next_lnk.get("label"):
                next_lnk["label"] = _scrub_editorial_boilerplate(str(next_lnk["label"]))[:80]
            clean_links.append(next_lnk)
        card["outgoingLinks"] = clean_links

    # 5. Classify Old-Web Gold ('feature') vs. 'standard' vs. 'archived' vs. 'thin' vs. 'broken'
    tier, health = classify_editorial_health(card, http_status=http_status)
    card["editorialTier"] = tier
    card["linkHealth"] = health
    return card


def _pick_best_srcset_url(srcset_raw: str) -> str:
    """Pick the widest / highest-resolution URL candidate from an HTML srcset attribute."""
    if not srcset_raw:
        return ""
    best_url = ""
    best_score = -1.0
    for part in srcset_raw.split(","):
        toks = part.strip().split()
        if not toks:
            continue
        u = toks[0].strip()
        if not u or u.startswith("data:"):
            continue
        score = 1.0
        if len(toks) >= 2:
            desc = toks[1].strip().lower()
            if desc.endswith("w") and desc[:-1].isdigit():
                score = float(int(desc[:-1]))
            elif desc.endswith("x"):
                try:
                    score = float(desc[:-1]) * 1000.0
                except ValueError:
                    pass
        if score > best_score:
            best_score = score
            best_url = u
    return best_url


_UI_ICON_CLASS_RE = re.compile(
    r"\b(noviewer|mw-no-invert|mbox-image|ambox|flagicon|portal-icon|sisterproject|avatar|emoji|favicon|icon|badge)\b",
    re.I,
)
_UI_ICON_URL_RE = re.compile(
    r"("
    r"pixel|tracker|1x1|spacer|favicon|avatar|emoji|sprite|"
    r"static/images/|wikimedia-button|poweredby|special:|"
    r"(?:^|[/_-])(?:icons?|logos?|badges?|buttons?)(?:[._/-]|$)|"
    r"(?:^|[/_-])(?:16x16|20x20|24x24|32x32|40x40|48x48|64x64|80x80|96x96|100x100|120x120)(?:[._-]|$)|"
    r"/(?:[1-9]|[1-9]\d|1[0-3]\d)px-|"
    r"(?:ambox|oojs_ui|edit-clear|padlock|lock[-_]|question_book|commons-logo|"
    r"wikisource|wiktionary|wikiquote|wikibooks|wikinews|wikiversity|wikidata|mediawiki|wikipedia[-_]logo|"
    r"symbol_|flag_of_|crystal_clear|nuvola_|gnome-|loudspeaker|sound[-_]icon|speaker[-_]icon|"
    r"blue_pencil|red_pencil|magnifying_glass|information_icon|disambig|stub_icon|folder_hexagonal|"
    r"check_mark|x_mark|star_full|semi-protection|full-protection)|"
    r"\.svg(?:\?|$)"
    r")",
    re.I,
)
_WIKIMEDIA_HI_THUMB_RE = re.compile(r"upload\.wikimedia\.org/.*/thumb/.*/(?:[2-9]\d{2}|\d{4})px-", re.I)


def _is_ui_icon_or_junk_image(src: str, cls_id: str = "") -> bool:
    s = str(src or "").strip()
    if not s or s.startswith("data:"):
        return True
    if cls_id and _UI_ICON_CLASS_RE.search(cls_id):
        return True
    if _UI_ICON_URL_RE.search(s):
        return True
    # Drop tiny rasterized SVG icons (< 220px) on Wikipedia/MediaWiki while preserving real high-res charts/diagrams
    if re.search(r"\.svg\.png(?:\?|$)", s, re.I) and not re.search(r"/(?:2[2-9]\d|[3-9]\d{2}|\d{4})px-", s, re.I):
        return True
    # Drop generic thumbnail paths EXCEPT Wikimedia high-res scaled photos (>=200px)
    if re.search(r"[-_/]thumb(?:nail)?s?[-_/\.]", s, re.I) and not _WIKIMEDIA_HI_THUMB_RE.search(s):
        return True
    return False


class ArticleDistiller(HTMLParser):
    """Lightweight stdlib HTML distiller stripping nav/ads/scripts into clean structured FeedCard blocks."""

    SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer", "aside", "form", "iframe", "template", "button"}
    VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
    BLOCK_TAGS = {"p", "h1", "h2", "h3", "h4", "blockquote", "pre", "li"}

    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.tag_depth = 0
        self.skip_until_depth: int | None = None
        self.in_title = False
        self.in_main = 0
        self._main_depths: list[int] = []
        self.active_tag: str | None = None
        self.buf: list[str] = []
        self.page_title = ""
        self.meta: dict[str, str] = {}
        self.rss_links: list[dict[str, str]] = []
        self.blogroll_candidates: list[dict[str, str]] = []
        self.blocks_main: list[dict] = []
        self.blocks_all: list[dict] = []
        self.images: list[str] = []
        self.images_main: list[str] = []
        self.image_captions: dict[str, str] = {}
        self._in_picture = False
        self._pic_best_url = ""
        self._pic_best_score = -1
        self._pic_alt = ""
        self.audio_urls: list[str] = []
        self.video_urls: list[str] = []
        self.embed_urls: list[str] = []
        self.active_link_href: str | None = None
        self.active_link_buf: list[str] = []
        self.links_main: list[dict[str, str]] = []
        self.links_all: list[dict[str, str]] = []
        self._seen_link_urls: set[str] = {base_url.rstrip("/")}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
        t = tag.lower()
        attr = {k.lower(): (v or "") for k, v in attrs}
        cls_id = f"{attr.get('class', '')} {attr.get('id', '')}".lower()

        if t == "meta":
            key = (attr.get("property") or attr.get("name") or "").lower().strip()
            val = attr.get("content", "").strip()
            if key and val and key not in self.meta:
                self.meta[key] = val
            return
        if t == "link":
            rel = attr.get("rel", "").lower()
            ltype = attr.get("type", "").lower()
            href = attr.get("href", "").strip()
            if "alternate" in rel and ("rss" in ltype or "atom" in ltype or "xml" in ltype) and href:
                self.rss_links.append({
                    "url": urllib.parse.urljoin(self.base_url, href),
                    "title": attr.get("title", "").strip(),
                    "type": ltype,
                })
            elif ("blogroll" in rel or "opml" in ltype or href.lower().endswith(".opml")) and href:
                self.blogroll_candidates.append({
                    "url": urllib.parse.urljoin(self.base_url, href),
                    "label": attr.get("title", "").strip() or "Blogroll",
                })
            return

        if t == "a":
            href_hop = (attr.get("href") or "").strip()
            if href_hop and not href_hop.startswith(("#", "javascript:", "mailto:", "tel:")):
                full_hop = urllib.parse.urljoin(self.base_url, href_hop)
                hp = (urllib.parse.urlparse(full_hop).path or "").lower()
                if (
                    hp.endswith(".opml")
                    or re.search(r"(?:^|/)(?:blogroll|links|reads|reading|friends|bookmarks|now|uses|feeds|opml|webring)(?:/|\.html?|\.xml|\.opml|$)", hp, re.I)
                ) and len(self.blogroll_candidates) < 8:
                    lbl_hop = clean_ws(attr.get("title") or attr.get("aria-label") or hp.strip("/").split("/")[-1] or "Links")[:60]
                    self.blogroll_candidates.append({"url": full_hop, "label": lbl_hop})

        is_void = t in self.VOID_TAGS
        parent_depth = self.tag_depth
        if not is_void:
            self.tag_depth += 1

        if self.skip_until_depth is not None:
            return
        skip_by_cls = False
        if t not in ("html", "body", "main", "article") and cls_id.strip():
            tokens = [tok for tok in re.split(r"\s+", cls_id.strip()) if tok]
            skip_by_cls = any(
                re.fullmatch(
                    r"(cookie[-_]?banner|cookie[-_]?consent|consent[-_]?banner|sidebar|site[-_]?sidebar|advert(isement)?|ad[-_]?slot|promo[-_]?box|newsletter[-_]?(box|popup|form)|popup|modal|site[-_]?nav|navbar|nav[-_]?menu|breadcrumb(s)?|related[-_]?(articles|stories|posts|links|content|news)|more[-_]?stories|recommendations|vector-dropdown|vector-page-toolbar|vector-page-titlebar-toc|vector-toc|vector-column-start|vector-column-end|vector-header-container|p-lang-btn|mw-jump-link|mw-editsection|mw-indicators|mw-empty-elt|catlinks|printfooter|navbox|navbox-container|navileiste|klappleiste|erweiterte-navigationsleiste|sistersitebox|ambox|mbox-small|noprint|mw-references-wrap|reflist|refbegin|refend|authority-control|normdaten|toc|toccolours)",
                    tok,
                )
                for tok in tokens
            ) or (t == "ol" and "references" in tokens)
        if t == "iframe":
            isrc = (attr.get("src") or attr.get("data-src") or "").strip()
            if isrc:
                full_emb = urllib.parse.urljoin(self.base_url, isrc)
                if re.search(
                    r"(youtube\.com/embed|youtube-nocookie\.com/embed|youtu\.be/|player\.vimeo\.com/video|dailymotion\.com/embed|geo\.dailymotion\.com|mixcloud\.com/widget|w\.soundcloud\.com/player|bandcamp\.com/EmbeddedPlayer|/videos/embed/)",
                    full_emb,
                    re.I,
                ) and full_emb not in self.embed_urls:
                    self.embed_urls.append(full_emb)
        if t in self.SKIP_TAGS or skip_by_cls:
            if not is_void:
                self.skip_until_depth = parent_depth
            return

        if t == "title":
            self.in_title = True
            return
        if not is_void and (t in ("article", "main") or re.search(r"\b(article|post-content|entry-content|story-body|prose|mw-parser-output)\b", cls_id)):
            self._main_depths.append(parent_depth)
            self.in_main = len(self._main_depths)
        if t == "picture":
            self._in_picture = True
            self._pic_best_url = ""
            self._pic_best_score = -1
            self._pic_alt = ""
            return
        if t == "img":
            try:
                w_attr = int(re.sub(r"[^0-9]", "", str(attr.get("width") or "")) or 0)
                h_attr = int(re.sub(r"[^0-9]", "", str(attr.get("height") or "")) or 0)
            except Exception:
                w_attr, h_attr = 0, 0
            if (0 < w_attr < 140) or (0 < h_attr < 100):
                return
            best_ss = _pick_best_srcset_url(attr.get("data-srcset") or attr.get("srcset") or "")
            src = best_ss or attr.get("data-original") or attr.get("data-lazy-src") or attr.get("data-src") or attr.get("src") or ""
            alt_txt = clean_ws(attr.get("alt") or attr.get("title") or "")[:140]
            if src and not _is_ui_icon_or_junk_image(src, cls_id):
                full = urllib.parse.urljoin(self.base_url, src)
                if self._in_picture:
                    if alt_txt and not self._pic_alt:
                        self._pic_alt = alt_txt
                    m_w = re.search(r"(?:[-_/]|w=)(\d{3,4})(?:[px\.\-_&]|$)", full)
                    sc = int(m_w.group(1)) if m_w else 500
                    if sc >= self._pic_best_score:
                        self._pic_best_score = sc
                        self._pic_best_url = full
                else:
                    if full not in self.images:
                        self.images.append(full)
                        if alt_txt:
                            self.image_captions[full] = alt_txt
                    if self.in_main > 0 and full not in self.images_main:
                        self.images_main.append(full)
        if t == "source":
            best_ss = _pick_best_srcset_url(attr.get("srcset") or attr.get("data-srcset") or "")
            stype = attr.get("type", "").lower()
            if best_ss and (not stype or stype.startswith("image/")) and not _is_ui_icon_or_junk_image(best_ss, cls_id):
                full_p = urllib.parse.urljoin(self.base_url, best_ss)
                if self._in_picture:
                    m_w = re.search(r"(?:[-_/]|w=)(\d{3,4})(?:[px\.\-_&]|$)", full_p)
                    sc = int(m_w.group(1)) if m_w else 600
                    # Prefer landscape 16:9 / wide crops over tiny square 1:1 mobile crops
                    if "16x9" in full_p or "16-9" in full_p:
                        sc += 400
                    if sc >= self._pic_best_score:
                        self._pic_best_score = sc
                        self._pic_best_url = full_p
                else:
                    if full_p not in self.images:
                        self.images.append(full_p)
                    if self.in_main > 0 and full_p not in self.images_main:
                        self.images_main.append(full_p)
        if t in ("audio", "source"):
            src = attr.get("src") or ""
            stype = attr.get("type", "").lower()
            if src and (t == "audio" or "audio" in stype or re.search(r"\.(mp3|ogg|opus|m4a|wav)(\?|$)", src, re.I)):
                full_a = urllib.parse.urljoin(self.base_url, src)
                if full_a not in self.audio_urls:
                    self.audio_urls.append(full_a)
        if t in ("video", "source"):
            src = attr.get("src") or ""
            stype = attr.get("type", "").lower()
            if src and (t == "video" or "video" in stype or re.search(r"\.(mp4|webm|ogv|m4v)(\?|$)", src, re.I)):
                full_v = urllib.parse.urljoin(self.base_url, src)
                if full_v not in self.video_urls:
                    self.video_urls.append(full_v)
        if t == "a":
            href = (attr.get("href") or "").strip()
            if href and not href.startswith(("#", "mailto:", "javascript:", "tel:")):
                full_l = urllib.parse.urljoin(self.base_url, href)
                if re.match(r"^https?://", full_l, re.I) and not re.search(
                    r"(twitter\.com/intent|x\.com/intent|facebook\.com/sharer|linkedin\.com/share|/login|/signup|/register|cookie|privacy)",
                    full_l,
                    re.I,
                ):
                    self.active_link_href = full_l
                    self.active_link_buf = []
        if t in self.BLOCK_TAGS and self.active_tag is None:
            self.active_tag = t
            self.buf = []

    def handle_endtag(self, tag: str):
        t = tag.lower()
        if t not in self.VOID_TAGS:
            self.tag_depth = max(0, self.tag_depth - 1)
        if self.skip_until_depth is not None:
            if self.tag_depth <= self.skip_until_depth:
                self.skip_until_depth = None
            return
        if t == "title":
            self.in_title = False
            return
        while self._main_depths and self.tag_depth <= self._main_depths[-1]:
            self._main_depths.pop()
        self.in_main = len(self._main_depths)
        if t == "picture" and self._in_picture:
            self._in_picture = False
            if self._pic_best_url:
                if self._pic_best_url not in self.images:
                    self.images.append(self._pic_best_url)
                if self._pic_alt and self._pic_best_url not in self.image_captions:
                    self.image_captions[self._pic_best_url] = self._pic_alt
                if self.in_main > 0 and self._pic_best_url not in self.images_main:
                    self.images_main.append(self._pic_best_url)
            self._pic_best_url = ""
            self._pic_best_score = -1
            self._pic_alt = ""
            return
        if t == "a" and self.active_link_href:
            href = self.active_link_href
            lbl = clean_ws("".join(self.active_link_buf))[:96]
            self.active_link_href = None
            self.active_link_buf = []
            if self.active_tag == "p":
                if len(lbl) >= 2 and re.match(r"^https?://", href, re.I) and not re.search(r"[\s)<>\"']", href):
                    safe_lbl = lbl.replace("[", "(").replace("]", ")")
                    self.buf.append(f" [{safe_lbl}]({href}) ")
                elif lbl:
                    self.buf.append(f" {lbl} ")
            norm = href.rstrip("/")
            if norm not in self._seen_link_urls and len(lbl) >= 4:
                self._seen_link_urls.add(norm)
                entry = {"url": href, "label": lbl}
                if self.active_tag in ("p", "blockquote"):
                    self.links_all.append(entry)
                    if self.in_main > 0:
                        self.links_main.append(entry)
        if self.active_tag == t:
            if self.active_link_href is not None:
                # Flush any unclosed <a> text cleanly so malformed HTML never drops words
                self.buf.append("".join(self.active_link_buf))
                self.active_link_href = None
                self.active_link_buf = []
            raw = "".join(self.buf)
            self.active_tag = None
            self.buf = []
            text = raw.strip() if t == "pre" else clean_ws(raw)
            if not text:
                return
            if t == "pre" and len(text) >= 12:
                blk = {"type": "code", "code": text[:1600]}
            elif t == "blockquote" and len(text) >= 18:
                blk = {"type": "quote", "text": text[:600], "cite": ""}
            elif t in ("h1", "h2", "h3", "h4") and len(text) >= 3:
                h_clean = re.sub(r"\s*\[\s*(?:bearbeiten(?:\s*\|\s*quelltext bearbeiten)?|quelltext bearbeiten|edit)\s*\]\s*$", "", text, flags=re.I).strip()
                if len(h_clean) < 3 or re.fullmatch(r"(inhaltsverzeichnis|table of contents|contents|navigation)", h_clean, re.I):
                    return
                h_lvl = 1 if t == "h1" else (2 if t == "h2" else 3)
                blk = {"type": "text", "text": f"**{h_clean[:160]}**", "headingLevel": h_lvl}
            elif len(text) >= 28:
                clipped = text[:1400]
                # Never leave a half-cut inline markdown link at the end of a clipped paragraph
                clipped = re.sub(r"\[[^\]\n]*(\([^\)\n]*)?$", "", clipped).rstrip()
                blk = {"type": "text", "text": clipped}
            else:
                return
            self.blocks_all.append(blk)
            if self.in_main > 0:
                self.blocks_main.append(blk)

    def handle_data(self, data: str):
        if self.skip_until_depth is not None:
            return
        if self.in_title:
            self.page_title += data
        if self.active_link_href is not None:
            self.active_link_buf.append(data)
            if self.active_tag == "p":
                return
        if self.active_tag is not None:
            self.buf.append(data)


def extract_youtube_video_id(url: str) -> str:
    """Extract canonical 11-char YouTube video ID from watch, shorts, embed, or youtu.be URLs."""
    try:
        p = urllib.parse.urlparse((url or "").strip())
        host = (p.hostname or "").lower().replace("www.", "").replace("m.", "")
        if host == "youtu.be":
            seg = p.path.strip("/").split("/")[0]
            return seg if re.fullmatch(r"[A-Za-z0-9_-]{11}", seg) else ""
        if host in ("youtube.com", "youtube-nocookie.com", "music.youtube.com"):
            qs = urllib.parse.parse_qs(p.query)
            v = (qs.get("v") or [""])[0]
            if re.fullmatch(r"[A-Za-z0-9_-]{11}", v):
                return v
            m = re.match(r"^/(?:shorts|embed|live)/([A-Za-z0-9_-]{11})", p.path or "")
            if m:
                return m.group(1)
    except Exception:
        pass
    return ""


def extract_vimeo_video_id(url: str) -> str:
    """Extract numeric Vimeo video ID from vimeo.com/<id> or player.vimeo.com/video/<id>."""
    try:
        p = urllib.parse.urlparse((url or "").strip())
        host = (p.hostname or "").lower().replace("www.", "")
        if host not in ("vimeo.com", "player.vimeo.com"):
            return ""
        parts = [x for x in p.path.split("/") if x]
        for seg in reversed(parts):
            if re.fullmatch(r"\d{6,12}", seg):
                return seg
    except Exception:
        pass
    return ""


def extract_dailymotion_video_id(url: str) -> str:
    """Extract Dailymotion video ID from dailymotion.com/video/<id> or dai.ly/<id>."""
    try:
        p = urllib.parse.urlparse((url or "").strip())
        host = (p.hostname or "").lower().replace("www.", "")
        parts = [x for x in p.path.split("/") if x]
        if host == "dai.ly" and parts and re.fullmatch(r"[A-Za-z0-9]{5,12}", parts[0]):
            return parts[0]
        if host == "dailymotion.com" and len(parts) >= 2 and parts[0] == "video":
            vid = parts[1].split("_")[0]
            if re.fullmatch(r"[A-Za-z0-9]{5,12}", vid):
                return vid
    except Exception:
        pass
    return ""


def extract_twitch_target(url: str) -> tuple[str, str] | None:
    """Extract ('channel', name) or ('video', id) from twitch.tv URLs."""
    try:
        p = urllib.parse.urlparse((url or "").strip())
        host = (p.hostname or "").lower().replace("www.", "").replace("m.", "")
        if host != "twitch.tv":
            return None
        parts = [x for x in p.path.split("/") if x]
        if not parts:
            return None
        if parts[0].lower() == "videos" and len(parts) >= 2 and re.fullmatch(r"\d{6,14}", parts[1]):
            return ("video", parts[1])
        reserved = {"directory", "downloads", "jobs", "p", "search", "settings", "subscriptions", "inventory", "wallet", "drops", "turbo", "prime"}
        if parts[0].lower() not in reserved and re.fullmatch(r"[A-Za-z0-9_]{2,26}", parts[0]):
            return ("channel", parts[0].lower())
    except Exception:
        pass
    return None


def extract_mixcloud_key(url: str) -> str:
    """Extract '/user/slug/' key from mixcloud.com URLs."""
    try:
        p = urllib.parse.urlparse((url or "").strip())
        host = (p.hostname or "").lower().replace("www.", "").replace("m.", "")
        if host != "mixcloud.com":
            return ""
        parts = [x for x in p.path.split("/") if x]
        reserved = {"discover", "live", "upload", "select", "pro", "creators", "about", "search", "categories"}
        if len(parts) >= 2 and parts[0].lower() not in reserved:
            return f"/{parts[0]}/{parts[1]}/"
    except Exception:
        pass
    return ""


def is_soundcloud_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse((url or "").strip())
        host = (p.hostname or "").lower().replace("www.", "").replace("m.", "")
        return host == "soundcloud.com" and len([x for x in p.path.split("/") if x]) >= 1
    except Exception:
        return False


def _clamp_aspect_ratio(w: float, h: float, default: float = 1.5) -> float:
    try:
        wf, hf = float(w or 0), float(h or 0)
        if wf > 0 and hf > 0:
            return round(max(0.5, min(2.4, wf / hf)), 4)
    except Exception:
        pass
    return default


def _extract_json_ld_objects(html_text: str) -> list[dict]:
    objs: list[dict] = []
    for m in re.finditer(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html_text or "", re.I | re.S):
        raw = html.unescape(m.group(1).strip())
        if not raw:
            continue
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                objs.append(parsed)
            elif isinstance(parsed, list):
                objs.extend(x for x in parsed if isinstance(x, dict))
        except Exception:
            continue
    return objs


def extract_bandcamp_metadata(html_text: str, url: str) -> dict:
    """Extract authentic Bandcamp tags, artist, cover, and embedded track stream URLs (data-tralbum / JSON-LD)."""
    out: dict = {"artist": "", "title": "", "tags": [], "tracks": [], "trackCount": 0, "cover": ""}
    seen_tags: set[str] = set()

    def add_tag(raw_t: str):
        t = _slug_tag(html.unescape(str(raw_t or "")))
        if t and len(t) >= 2 and t not in seen_tags:
            seen_tags.add(t)
            out["tags"].append(t)

    # 1. Authentic Bandcamp page tags (<a class="tag" ...>ambient</a>)
    for m in re.finditer(r'<a[^>]+class=["\'][^"\']*\btag\b[^"\']*["\'][^>]*>(.*?)</a>', html_text or "", re.I | re.S):
        add_tag(strip_html_tags(m.group(1)))

    # 2. Embedded data-tralbum JSON (contains real artist, album title & direct mp3-128 stream URLs!)
    m_tr = re.search(r'data-tralbum=(["\'])(.*?)\1', html_text or "", re.I | re.S)
    if m_tr:
        try:
            tr = json.loads(html.unescape(m_tr.group(2)))
            if isinstance(tr, dict):
                out["artist"] = clean_ws(str(tr.get("artist") or ""))[:60]
                cur = tr.get("current") if isinstance(tr.get("current"), dict) else {}
                out["title"] = clean_ws(str(cur.get("title") or ""))[:140]
                raw_ti = [x for x in (tr.get("trackinfo") or []) if isinstance(x, dict)]
                out["trackCount"] = len(raw_ti)
                for ti in raw_ti[:6]:
                    fmap = ti.get("file") if isinstance(ti.get("file"), dict) else {}
                    mp3 = str(fmap.get("mp3-128") or fmap.get("mp3-v0") or "").strip()
                    if mp3.startswith("//"):
                        mp3 = "https:" + mp3
                    if mp3 and re.match(r"^https?://", mp3, re.I):
                        dur = max(10, int(round(float(ti.get("duration") or 180))))
                        out["tracks"].append({
                            "title": clean_ws(str(ti.get("title") or out["title"] or "Track"))[:80],
                            "audioUrl": proxy_audio_url(mp3),
                            "directAudioUrl": mp3,
                            "durationSec": dur,
                        })
        except Exception:
            pass

    # 3. JSON-LD fallback for keywords, artist, cover
    for obj in _extract_json_ld_objects(html_text):
        kws = obj.get("keywords")
        if isinstance(kws, list):
            for k in kws:
                add_tag(k)
        elif isinstance(kws, str):
            for k in re.split(r"[,;/#]+", kws):
                add_tag(k)
        if not out["artist"]:
            by = obj.get("byArtist")
            if isinstance(by, dict) and by.get("name"):
                out["artist"] = clean_ws(str(by["name"]))[:60]
        if not out["title"] and obj.get("name"):
            out["title"] = clean_ws(str(obj["name"]))[:140]
        if not out["cover"] and isinstance(obj.get("image"), str):
            out["cover"] = obj["image"]

    return out


def _parse_duration_str(raw: str) -> int:
    """Parse podcast/media durations ('1:04:22', '04:15', '255') into honest whole seconds (0 if unknown)."""
    s = clean_ws(raw or "")
    if not s:
        return 0
    if re.fullmatch(r"\d+(?:\.\d+)?", s):
        return max(0, int(round(float(s))))
    parts = s.split(":")
    if 2 <= len(parts) <= 3 and all(re.fullmatch(r"\d+(?:\.\d+)?", p.strip()) for p in parts):
        nums = [float(p.strip()) for p in parts]
        if len(nums) == 2:
            return max(0, int(round(nums[0] * 60 + nums[1])))
        return max(0, int(round(nums[0] * 3600 + nums[1] * 60 + nums[2])))
    return 0


def extract_nina_metadata(html_text: str, url: str) -> dict:
    """Extract Nina Protocol release title, artist, tags, cover, and audio stream from __NEXT_DATA__ or JSON-LD."""
    out: dict = {"artist": "", "title": "", "tags": [], "audioUrl": "", "durationSec": 0, "cover": ""}
    seen_tags: set[str] = set()

    def add_tag(raw_t: str):
        t = _slug_tag(str(raw_t or ""))
        if t and len(t) >= 2 and t not in seen_tags:
            seen_tags.add(t)
            out["tags"].append(t)

    m_nd = re.search(r'<script[^>]+id=["\']__NEXT_DATA__["\'][^>]*>(.*?)</script>', html_text or "", re.I | re.S)
    if m_nd:
        try:
            nd = json.loads(m_nd.group(1).strip())
            stack = [nd]
            steps = 0
            while stack and steps < 400:
                steps += 1
                cur = stack.pop()
                if isinstance(cur, dict):
                    meta = cur.get("metadata") if isinstance(cur.get("metadata"), dict) else cur
                    if isinstance(meta, dict):
                        props = meta.get("properties") if isinstance(meta.get("properties"), dict) else {}
                        if not out["artist"] and isinstance(props.get("artist"), str):
                            out["artist"] = clean_ws(props["artist"])[:60]
                        if not out["title"] and isinstance(props.get("title"), str):
                            out["title"] = clean_ws(props["title"])[:140]
                        if not out["title"] and isinstance(meta.get("name"), str) and ("animation_url" in meta or "properties" in meta):
                            out["title"] = clean_ws(meta["name"])[:140]
                        if not out["cover"] and isinstance(meta.get("image"), str) and meta["image"].startswith("http"):
                            out["cover"] = meta["image"]
                        anim = meta.get("animation_url")
                        if not out["audioUrl"] and isinstance(anim, str) and anim.startswith("http"):
                            out["audioUrl"] = proxy_audio_url(anim)
                        for fitem in (props.get("files") or []):
                            if isinstance(fitem, dict):
                                u = str(fitem.get("uri") or "")
                                ftype = str(fitem.get("type") or "").lower()
                                if u.startswith("http") and ("audio" in ftype or re.search(r"\.(mp3|wav|flac|ogg|m4a)(\?|$)", u, re.I)):
                                    if not out["audioUrl"]:
                                        out["audioUrl"] = proxy_audio_url(u)
                                if fitem.get("duration"):
                                    try:
                                        out["durationSec"] = max(10, int(round(float(fitem["duration"]))))
                                    except Exception:
                                        pass
                        for tg in (props.get("tags") or cur.get("tags") or []):
                            if isinstance(tg, str):
                                add_tag(tg)
                            elif isinstance(tg, dict) and tg.get("value"):
                                add_tag(tg["value"])
                    for v in cur.values():
                        if isinstance(v, (dict, list)):
                            stack.append(v)
                elif isinstance(cur, list):
                    for v in cur[:30]:
                        if isinstance(v, (dict, list)):
                            stack.append(v)
        except Exception:
            pass

    add_tag("nina-protocol")
    return out


def extract_discogs_metadata(html_text: str, url: str) -> dict:
    """Extract Discogs release artist, title, label, year, genres & styles as tags from JSON-LD / page HTML."""
    out: dict = {"artist": "", "title": "", "tags": [], "era": None, "label": ""}
    seen: set[str] = set()

    def add_tag(raw_t: str):
        t = _slug_tag(html.unescape(str(raw_t or "")))
        if t and len(t) >= 2 and t not in seen:
            seen.add(t)
            out["tags"].append(t)

    for obj in _extract_json_ld_objects(html_text):
        if obj.get("name") and not out["title"]:
            out["title"] = clean_ws(str(obj["name"]))[:140]
        by = obj.get("byArtist") or obj.get("releaseOf", {}).get("byArtist")
        if isinstance(by, dict) and by.get("name") and not out["artist"]:
            out["artist"] = clean_ws(str(by["name"]))[:60]
        elif isinstance(by, list) and by and isinstance(by[0], dict) and by[0].get("name") and not out["artist"]:
            out["artist"] = clean_ws(str(by[0]["name"]))[:60]
        lbl = obj.get("recordLabel")
        if isinstance(lbl, dict) and lbl.get("name") and not out["label"]:
            out["label"] = clean_ws(str(lbl["name"]))[:48]
        elif isinstance(lbl, list) and lbl and isinstance(lbl[0], dict) and lbl[0].get("name") and not out["label"]:
            out["label"] = clean_ws(str(lbl[0]["name"]))[:48]
        dp = str(obj.get("datePublished") or "")
        ym = re.search(r"\b(19\d\d|20\d\d)\b", dp)
        if ym and not out["era"]:
            out["era"] = int(ym.group(1))
        genres = obj.get("genre")
        if isinstance(genres, list):
            for g in genres:
                add_tag(g)
        elif isinstance(genres, str):
            for g in re.split(r"[,;/]+", genres):
                add_tag(g)
    for m in re.finditer(r'href=["\'][^"\']*/style/([^"\'/?#]+)', html_text or "", re.I):
        add_tag(urllib.parse.unquote(m.group(1)))
    add_tag("vinyl")
    return out


class CatalogSubsetParser(HTMLParser):
    """v98 Subset Browser detector: extracts repeated linked catalog grids (>=4 items), safe GET search forms, and next-page links."""

    SKIP_TAGS = {"script", "style", "noscript", "svg", "template", "head"}
    VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
    SEARCH_PARAM_NAMES = {"q", "s", "search", "query", "k", "keyword", "keywords", "term", "terms", "find", "text"}

    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.depth = 0
        self.skip_until: int | None = None
        self.in_a: dict | None = None
        self.a_depth = 0
        self.items_raw: list[dict] = []
        self.next_url = ""
        self.active_form: dict | None = None
        self.search_form: dict | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
        t = tag.lower()
        attr = {k.lower(): (v or "") for k, v in attrs}
        is_void = t in self.VOID_TAGS
        parent_depth = self.depth
        if not is_void:
            self.depth += 1
        if self.skip_until is not None:
            return
        if t in self.SKIP_TAGS:
            if not is_void:
                self.skip_until = parent_depth
            return
        # Safe GET search form detection (never POST/login/checkout!)
        if t == "form" and not self.search_form:
            method = (attr.get("method") or "get").strip().lower()
            action = (attr.get("action") or "").strip()
            if method == "get" and not re.search(r"(login|signin|signup|register|cart|checkout|newsletter|subscribe)", action, re.I):
                full_act = urllib.parse.urljoin(self.base_url, action) if action else self.base_url.split("?", 1)[0]
                if re.match(r"^https?://", full_act, re.I):
                    self.active_form = {"actionUrl": full_act, "paramName": "", "placeholder": "", "hiddenParams": {}}
        if t == "input" and self.active_form is not None:
            itype = (attr.get("type") or "text").strip().lower()
            iname = (attr.get("name") or "").strip()
            if itype == "hidden" and iname and len(self.active_form["hiddenParams"]) < 5:
                self.active_form["hiddenParams"][iname] = (attr.get("value") or "")[:80]
            elif itype in ("search", "text", "") and iname and not self.active_form["paramName"]:
                if itype == "search" or iname.lower() in self.SEARCH_PARAM_NAMES or re.search(r"(search|suche|find|query)", (attr.get("placeholder") or attr.get("aria-label") or iname), re.I):
                    self.active_form["paramName"] = iname
                    self.active_form["placeholder"] = clean_ws(attr.get("placeholder") or attr.get("aria-label") or "")[:64]

        if t == "a":
            href = (attr.get("href") or "").strip()
            rel = (attr.get("rel") or "").lower()
            if href and not href.startswith(("#", "mailto:", "javascript:", "tel:")):
                full = urllib.parse.urljoin(self.base_url, href)
                if re.match(r"^https?://", full, re.I):
                    if not self.next_url and ("next" in rel.split() or re.search(r"[?&]page=\d+", full)):
                        self.next_url = full
                    if not re.search(r"(twitter\.com/intent|x\.com/intent|facebook\.com/sharer|/login|/signup|/register|cookie|privacy|/terms)", full, re.I):
                        self.in_a = {
                            "url": full,
                            "img": "",
                            "texts": [],
                            "title_attr": clean_ws(attr.get("title") or attr.get("aria-label") or "")[:120],
                            "depth": parent_depth,
                        }
                        self.a_depth = self.depth
        elif t == "img" and self.in_a is not None and not self.in_a["img"]:
            best_ss = _pick_best_srcset_url(attr.get("data-srcset") or attr.get("srcset") or "")
            src = best_ss or attr.get("data-original") or attr.get("data-lazy-src") or attr.get("data-src") or attr.get("src") or ""
            if src and not src.startswith("data:") and not re.search(r"(pixel|tracker|1x1|spacer|avatar|icon|logo|badge|emoji|sprite)", src, re.I):
                self.in_a["img"] = urllib.parse.urljoin(self.base_url, src)
                alt = clean_ws(attr.get("alt") or "")[:120]
                if alt and not self.in_a["title_attr"]:
                    self.in_a["title_attr"] = alt

    def handle_endtag(self, tag: str):
        t = tag.lower()
        if t not in self.VOID_TAGS:
            self.depth = max(0, self.depth - 1)
        if self.skip_until is not None:
            if self.depth <= self.skip_until:
                self.skip_until = None
            return
        if t == "form" and self.active_form is not None:
            if self.active_form.get("paramName") and not self.search_form:
                self.search_form = self.active_form
            self.active_form = None
        if t == "a" and self.in_a is not None:
            rec = self.in_a
            self.in_a = None
            raw_lines = [clean_ws(x) for x in rec["texts"] if clean_ws(x)]
            title = raw_lines[0] if raw_lines else rec["title_attr"]
            subtitle = " · ".join(raw_lines[1:3])[:90] if len(raw_lines) >= 2 else ""
            if not self.next_url and re.fullmatch(r"(next|next page|weiter|nächste|›|»|→)", (title or "").lower()):
                self.next_url = rec["url"]
            if rec["img"] and title and len(title) >= 2:
                self.items_raw.append({
                    "url": rec["url"],
                    "title": title[:110],
                    "subtitle": subtitle,
                    "img": rec["img"],
                })

    def handle_data(self, data: str):
        if self.skip_until is not None or self.in_a is None:
            return
        txt = clean_ws(data)
        if txt:
            self.in_a["texts"].append(txt)


def extract_catalog_and_search(html_text: str, base_url: str) -> tuple[list[dict], dict | None, str]:
    """Detect structured visual catalog grids (>=4 items) & safe GET search form for v98 Subset Browser."""
    if not html_text:
        return [], None, ""
    cp = CatalogSubsetParser(base_url)
    try:
        cp.feed(html_text[:450000])
    except Exception:
        pass
    base_norm = base_url.rstrip("/").lower()
    base_host = (urllib.parse.urlparse(base_url).hostname or "").lower().replace("www.", "")
    seen_u: set[str] = set()
    clean_items: list[dict] = []
    for it in cp.items_raw:
        u = it["url"]
        norm = u.rstrip("/").lower()
        if norm == base_norm or norm in seen_u:
            continue
        seen_u.add(norm)
        u_host = (urllib.parse.urlparse(u).hostname or "").lower().replace("www.", "")
        # Prefer items on same domain or direct subdomain (e.g. bandcamp artist subdomains on a label page!)
        same_family = (u_host == base_host) or u_host.endswith("." + base_host) or base_host.endswith("." + u_host)
        if not same_family and len(cp.items_raw) < 8:
            continue
        prox = proxy_image_url(it["img"])
        if not prox:
            continue
        clean_items.append({
            "url": u,
            "title": it["title"],
            "subtitle": it["subtitle"],
            "imageUrl": prox,
        })
        if len(clean_items) >= 36:
            break
    if len(clean_items) < 4:
        return [], cp.search_form, ""
    next_u = cp.next_url if cp.next_url and cp.next_url.rstrip("/").lower() != base_norm else ""
    return clean_items, cp.search_form, next_u


_PDF_SECTION_RE = re.compile(
    r"^(?:(?:\d{1,2}(?:\.\d{1,2})*\.?\s+|[IVX]{1,4}\.\s+)?(?:abstract|introduction|background|related work|methods?|methodology|materials and methods|experiments?|results?|evaluation|discussion|limitations?|conclusion|conclusions|summary|acknowledgements?|references|einleitung|methodik|ergebnisse|diskussion|fazit|zusammenfassung)|\d{1,2}\.\s+[A-ZÄÖÜ][A-Za-zÄÖÜäöüß0-9\s,&:-]{2,64})$",
    re.I,
)


def extract_pdf_text(raw_bytes: bytes) -> str:
    """Extract readable plain text from an Open-Access PDF via pdftotext (stdlib subprocess) or PyMuPDF fallback."""
    if not raw_bytes or not raw_bytes.lstrip()[:5].startswith(b"%PDF-"):
        return ""
    import shutil as _shutil
    import subprocess as _subprocess

    pdftotext_bin = _shutil.which("pdftotext")
    if pdftotext_bin:
        try:
            proc = _subprocess.run(
                [pdftotext_bin, "-nopgbrk", "-enc", "UTF-8", "-", "-"],
                input=raw_bytes,
                capture_output=True,
                timeout=12,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout:
                txt = proc.stdout.decode("utf-8", errors="replace").strip()
                if len(txt) >= 40:
                    return txt
        except Exception:
            pass
    try:
        import fitz  # type: ignore
        doc = fitz.open(stream=raw_bytes, filetype="pdf")
        pages: list[str] = []
        for idx, page in enumerate(doc):
            if idx >= 40:
                break
            pages.append(page.get_text("text") or "")
        doc.close()
        txt = "\n\n".join(pages).strip()
        if len(txt) >= 40:
            return txt
    except Exception:
        pass
    return ""


def _parse_pdf_text_to_blocks(raw_text: str, max_blocks: int = 110) -> tuple[str, list[dict]]:
    """Convert raw PDF text into clean de-hyphenated paragraphs and **Heading** blocks (feeds Reader-TOC)."""
    normalized = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    normalized = re.sub(r"([A-Za-zÄÖÜäöüß])-\n([a-zäöüß])", r"\1\2", normalized)
    raw_paras = re.split(r"\n{2,}", normalized)
    blocks: list[dict] = []
    detected_title = ""
    for para in raw_paras:
        if len(blocks) >= max_blocks:
            break
        lines = [clean_ws(ln) for ln in para.split("\n") if clean_ws(ln)]
        if not lines:
            continue
        joined = clean_ws(" ".join(lines))
        if not joined or re.fullmatch(r"\d{1,4}", joined):
            continue
        if not detected_title and 10 <= len(joined) <= 180 and not _PDF_SECTION_RE.match(joined):
            detected_title = joined
            continue
        if len(joined) <= 84 and _PDF_SECTION_RE.match(joined):
            blocks.append({"type": "text", "text": f"**{joined}**"})
            continue
        if len(lines) >= 2 and len(lines[0]) <= 72 and _PDF_SECTION_RE.match(lines[0]):
            blocks.append({"type": "text", "text": f"**{lines[0]}**"})
            rest = clean_ws(" ".join(lines[1:]))
            if rest and len(blocks) < max_blocks:
                blocks.append({"type": "text", "text": rest[:2400]})
            continue
        blocks.append({"type": "text", "text": joined[:2400]})
    return detected_title, blocks


def distill_pdf_bytes_to_card(raw_bytes: bytes, url: str, fallback_title: str = "") -> dict:
    """Distill an Open-Access PDF into a clean readable Feed paper card with section headings & PDF link."""
    parsed_u = urllib.parse.urlparse(url)
    domain = (parsed_u.hostname or "pdf").replace("www.", "")
    path_name = urllib.parse.unquote(os.path.basename(parsed_u.path or "")).replace(".pdf", "").replace("_", " ").replace("-", " ").strip()
    raw_txt = extract_pdf_text(raw_bytes)
    det_title, blocks = _parse_pdf_text_to_blocks(raw_txt) if raw_txt else ("", [])
    title = (clean_ws(fallback_title) or det_title or path_name or f"PDF · {domain}")[:160]
    if not blocks:
        blocks = [{
            "type": "text",
            "text": "Dieser Open-Access-PDF-Volltext konnte nicht direkt als Text extrahiert werden (z. B. reiner Bild-Scan) — nutze den direkten PDF-Link oben.",
        }]
    lead = next((b["text"] for b in blocks if not b["text"].startswith("**") and len(b["text"]) >= 36), blocks[0]["text"])[:320]
    doi_m = re.search(r"\b(10\.\d{4,9}/[^\s\"'<>)\]]+)", raw_txt[:4000] if raw_txt else "")
    doi_val = doi_m.group(1).rstrip(".,;)") if doi_m else ""
    cid = make_cid(f"pdf:{url}:{title}")
    card_id = f"pdf-{cid.split(':')[1]}"
    wayback = f"https://web.archive.org/web/*/{url}"
    outgoing = [
        {"id": f"lnk-pdf-{cid.split(':')[1]}", "label": f"PDF Volltext ({domain})", "url": url, "status": "ok", "archiveFallback": wayback},
    ]
    if doi_val:
        outgoing.append({"id": f"lnk-doi-{cid.split(':')[1]}", "label": f"DOI · {doi_val}", "url": f"https://doi.org/{doi_val}", "status": "ok"})
    tags, text_terms = extract_content_tags(title, lead, domain, existing_tags=[])
    return {
        "card": {
            "id": card_id,
            "cid": cid,
            "pool": "offen",
            "cluster": domain,
            "minutesAgo": 1,
            "author": domain,
            "initials": "OA",
            "meta": f"Open-Access PDF · {domain}",
            "source": f"PDF · {domain}",
            "color": "#2b6e5b",
            "visibility": "local",
            "isUserLocal": True,
            "isWebDistilled": True,
            "isPaperFulltext": True,
            "format": "paper",
            "doi": doi_val,
            "pdfUrl": url,
            "title": title,
            "body": lead,
            "blocks": blocks,
            "artifact": f"PDF · {cid}",
            "tags": tags,
            "signals": {"text": {"terms": text_terms, "era": None}},
            "calmFriendly": True,
            "outgoingLinks": outgoing,
            "depthFloors": {},
        },
        "discoveredFeeds": [],
    }


_BOT_CHALLENGE_TITLE_RE = re.compile(
    r"^(?:client challenge|just a moment\.{0,3}|attention required!?\s*\|\s*cloudflare|"
    r"access denied|verify you are human|checking your browser|are you a robot\??|"
    r"human verification|bot verification|ddos-guard|one more step|pardon our interruption)$",
    re.I,
)


def _is_bot_challenge_html(html_text: str, title: str = "") -> bool:
    """Detect anti-bot/interstitial challenge HTML pages so Feed never saves bogus 'Client Challenge' cards."""
    t_clean = clean_ws(title or "")
    if t_clean and _BOT_CHALLENGE_TITLE_RE.match(t_clean):
        return True
    sample = (html_text or "")[:12000].lower()
    if "<title>client challenge</title>" in sample:
        return True
    if ("cf-browser-verification" in sample or "cdn-cgi/challenge-platform" in sample) and len(strip_html_tags(sample)) < 600:
        return True
    if ("aws-waf" in sample or "awswaf" in sample or "challenge-container" in sample) and "client challenge" in sample:
        return True
    return False


def _lookup_bandcamp_card_from_public_api(url: str, *, allow_local_test: bool = False) -> dict | None:
    """Resolve a Bandcamp release/artist URL via Bandcamp's public autocomplete catalog API when HTML returns a challenge."""
    try:
        pu = urllib.parse.urlparse(url)
        host = (pu.hostname or "").lower().removeprefix("www.")
        if host != "bandcamp.com" and not host.endswith(".bandcamp.com"):
            return None
        norm_target = f"{host}{pu.path.rstrip('/')}".lower()
        sub = host.removesuffix(".bandcamp.com") if host.endswith(".bandcamp.com") else ""
        slug_parts = [p for p in pu.path.split("/") if p and p not in ("album", "track", "music", "releases")]
        slug_q = re.sub(r"[-_+]+", " ", urllib.parse.unquote(" ".join(slug_parts))).strip()
        queries = []
        if slug_q and sub:
            queries.append(f"{sub} {slug_q}".strip())
        if slug_q:
            queries.append(slug_q)
        if sub:
            queries.append(sub)
        for q in queries[:3]:
            cands = _adapter_bandcamp(q, 8, {}, allow_local_test=allow_local_test)
            for card in cands:
                links = card.get("outgoingLinks") or []
                cand_u = str(links[0].get("url") or "") if links else ""
                if not cand_u:
                    continue
                cpu = urllib.parse.urlparse(cand_u)
                c_norm = f"{(cpu.hostname or '').lower().removeprefix('www.')}{cpu.path.rstrip('/')}".lower()
                if c_norm == norm_target:
                    out = dict(card)
                    out["id"] = f"web-{make_cid(url).split(':')[1]}"
                    out["pool"] = "offen"
                    out["visibility"] = "local"
                    out["isUserLocal"] = True
                    out["isWebDistilled"] = True
                    out["source"] = "Web · Bandcamp"
                    out["meta"] = f"Bandcamp · {out.get('author') or 'importiert'}"
                    out.pop("isLiveAdapter", None)
                    return {"card": out, "discoveredFeeds": []}
    except Exception:
        pass
    return None


def distill_html_to_card(html_text: str, url: str) -> dict:
    parser = ArticleDistiller(url)
    parser.feed(html_text)
    parsed_url = urllib.parse.urlparse(url)
    domain = (parsed_url.hostname or "web").replace("www.", "")
    is_bandcamp = domain == "bandcamp.com" or domain.endswith(".bandcamp.com")
    is_nina = domain == "ninaprotocol.com" or domain.endswith(".ninaprotocol.com")
    is_discogs = domain == "discogs.com" or domain.endswith(".discogs.com")
    yt_vid = extract_youtube_video_id(url)
    vm_vid = extract_vimeo_video_id(url)
    dm_vid = extract_dailymotion_video_id(url)
    mc_key = extract_mixcloud_key(url)
    sc_url = url if is_soundcloud_url(url) else ""
    embed_peertube = ""
    # Also detect embedded video/audio iframes inside blog posts, newspapers & portfolio pages!
    for eurl in parser.embed_urls:
        if not yt_vid:
            yt_vid = extract_youtube_video_id(eurl)
        if not vm_vid:
            vm_vid = extract_vimeo_video_id(eurl)
        if not dm_vid:
            dm_vid = extract_dailymotion_video_id(eurl)
        if not mc_key and "mixcloud.com/widget" in eurl.lower():
            qs_mc = urllib.parse.parse_qs(urllib.parse.urlparse(eurl).query)
            feed_v = (qs_mc.get("feed") or [""])[0]
            if feed_v:
                mc_key = feed_v
        if not embed_peertube and "/videos/embed/" in eurl.lower():
            embed_peertube = eurl
    is_yt_short = bool(yt_vid and "/shorts/" in (parsed_url.path or "").lower())

    bc_meta = extract_bandcamp_metadata(html_text, url) if is_bandcamp else {}
    nina_meta = extract_nina_metadata(html_text, url) if is_nina else {}
    dg_meta = extract_discogs_metadata(html_text, url) if is_discogs else {}

    title = clean_ws(
        bc_meta.get("title")
        or nina_meta.get("title")
        or dg_meta.get("title")
        or parser.meta.get("og:title")
        or parser.meta.get("twitter:title")
        or parser.page_title
        or domain
    )[:140]
    author = clean_ws(
        bc_meta.get("artist")
        or nina_meta.get("artist")
        or dg_meta.get("artist")
        or parser.meta.get("author")
        or parser.meta.get("article:author")
        or parser.meta.get("og:site_name")
        or domain
    )[:42]
    desc = clean_ws(parser.meta.get("og:description") or parser.meta.get("description") or "")

    is_longform_doc = any(
        domain == d or domain.endswith("." + d)
        for d in (
            "wikipedia.org",
            "wikisource.org",
            "wikibooks.org",
            "wikiversity.org",
            "wiktionary.org",
            "gutenberg.org",
            "zeno.org",
            "arxiv.org",
            "plato.stanford.edu",
            "britannica.com",
        )
    )
    max_text_blocks = 400 if is_longform_doc else 120
    raw_blocks = list(parser.blocks_main if len(parser.blocks_main) >= 2 else parser.blocks_all)

    # Drop redundant leading H1 heading that merely repeats the article title (e.g. "Berlin" under "Berlin – Wikipedia")
    def _is_heading_blk(b: dict) -> bool:
        if not isinstance(b, dict) or b.get("type") != "text":
            return False
        t_s = str(b.get("text") or "").strip()
        return t_s.startswith("**") and t_s.endswith("**") and len(t_s) >= 7

    if raw_blocks and _is_heading_blk(raw_blocks[0]) and int(raw_blocks[0].get("headingLevel") or 2) == 1:
        h0_norm = clean_ws(raw_blocks[0]["text"].strip("*")).lower()
        t_norm = clean_ws(re.split(r"\s+[–—|\-]\s+", title, maxsplit=1)[0]).lower()
        if h0_norm == t_norm or h0_norm == clean_ws(title).lower():
            raw_blocks.pop(0)

    # Drop empty boilerplate footnote headings (e.g. "Einzelnachweise" / "References") left empty after skipping footnote lists
    cleaned_blocks: list[dict] = []
    for idx_b, blk in enumerate(raw_blocks):
        if _is_heading_blk(blk):
            h_txt = clean_ws(str(blk.get("text") or "").strip("*"))
            if re.fullmatch(r"(einzelnachweise|references|footnotes|citations|belege|anmerkungen)", h_txt, re.I):
                nxt = raw_blocks[idx_b + 1] if idx_b + 1 < len(raw_blocks) else None
                if nxt is None or _is_heading_blk(nxt):
                    continue
        cleaned_blocks.append(blk)
    raw_blocks = cleaned_blocks

    # Strip trailing empty section headings
    while raw_blocks and _is_heading_blk(raw_blocks[-1]):
        raw_blocks.pop()

    blocks = list(raw_blocks[:max_text_blocks])
    if not blocks and desc:
        blocks = [{"type": "text", "text": desc}]
    if not blocks:
        blocks = [{"type": "text", "text": f"Entschlackter Web-Fund von {domain}."}]

    # v84: Extract progressive MP4/WebM & MP3/M4A/OGG from JSON-LD VideoObject/AudioObject and embedded player configs (Tagesschau/ARD/DLF/blogs!)
    ld_videos: list[str] = []
    ld_audios: list[str] = []
    for obj in _extract_json_ld_objects(html_text):
        otype = str(obj.get("@type") or "").lower()
        c_url = str(obj.get("contentUrl") or "").strip()
        e_url = str(obj.get("embedUrl") or "").strip()
        if "video" in otype:
            if c_url and re.search(r"\.(mp4|webm|ogv)(\?|$)", c_url, re.I):
                ld_videos.append(urllib.parse.urljoin(url, c_url))
            elif e_url and re.match(r"^https?://", e_url, re.I):
                parser.embed_urls.append(e_url)
        elif "audio" in otype or "podcast" in otype:
            if c_url and re.search(r"\.(mp3|m4a|ogg|opus|wav)(\?|$)", c_url, re.I):
                ld_audios.append(urllib.parse.urljoin(url, c_url))
    if not parser.video_urls and not ld_videos:
        unesc_html = html.unescape(html_text[:300000])
        raw_mp4s = re.findall(r'https?://[^\s"\'<>\\,]+?\.(?:mp4|webm)(?:\?[^\s"\'<>\\,]*)?', unesc_html, re.I)
        clean_mp4s = [
            u for u in dict.fromkeys(raw_mp4s)
            if not re.search(r"(csmil|master\.m3u8|preview|sprite|thumb|logo|adserver|doubleclick)", u, re.I)
        ]
        if clean_mp4s:
            # Prefer crisp 720p/960p/1280p progressive variants (e.g. ARD/Tagesschau webl/webxl/webm) over tiny or massive 4K
            def _mp4_rank(u: str) -> int:
                ul = u.lower()
                if "webxl." in ul or "1080" in ul or "720" in ul or "webl." in ul:
                    return 0
                if "webm.h264" in ul or "med" in ul:
                    return 1
                if "webs." in ul or "low" in ul:
                    return 3
                return 2
            clean_mp4s.sort(key=_mp4_rank)
            ld_videos.append(clean_mp4s[0])
    if not parser.audio_urls and not ld_audios:
        unesc_a = html.unescape(html_text[:240000])
        raw_auds = re.findall(r'https?://[^\s"\'<>\\,]+?\.(?:mp3|m4a|ogg|opus)(?:\?[^\s"\'<>\\,]*)?', unesc_a, re.I)
        clean_auds = [
            u for u in dict.fromkeys(raw_auds)
            if not re.search(r"(adserver|doubleclick|jingle|beep|notification)", u, re.I)
        ]
        if clean_auds:
            ld_audios.append(clean_auds[0])

    # v98: Detect structured catalog/collection grids (>=4 visual linked items) + safe GET site search!
    catalog_items, catalog_search, catalog_next_url = extract_catalog_and_search(html_text, url)
    is_catalog_page = len(catalog_items) >= 4 and not (yt_vid or vm_vid or dm_vid or mc_key or embed_peertube or bc_meta.get("tracks"))

    # Prepend crisp cover + up to 12 high-res gallery images (scoped to <article>/<main> when available so sidebar teasers never pollute!)
    scoped_imgs = parser.images_main if parser.images_main else parser.images
    raw_img_cands = [
        bc_meta.get("cover") or "",
        nina_meta.get("cover") or "",
        (f"https://i.ytimg.com/vi/{yt_vid}/mqdefault.jpg" if yt_vid else ""),
        parser.meta.get("og:image") or "",
        parser.meta.get("twitter:image") or "",
        *(scoped_imgs[:14] if scoped_imgs else []),
    ]
    media_images: list[dict] = []
    seen_media: set[str] = set()
    def _img_dedupe_key(abs_url: str) -> str:
        # Collapse responsive variants sharing the same UUID asset ID (e.g. ARD/Tagesschau/Zeit/Behance CDN sizes)
        m_uuid = re.search(r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})", abs_url, re.I)
        if m_uuid:
            return f"uuid:{m_uuid.group(1).lower()}"
        no_q = abs_url.split("?", 1)[0]
        return re.sub(r"(?:[-_](?:\d{2,4}x\d{2,4}|\d{3,4}w?))(?=\.[a-z]{3,4}$)", "", no_q, flags=re.I).lower()

    for rc in raw_img_cands:
        if not rc or _is_ui_icon_or_junk_image(rc):
            continue
        abs_u = urllib.parse.urljoin(url, rc)
        dkey = _img_dedupe_key(abs_u)
        if dkey in seen_media:
            continue
        seen_media.add(dkey)
        prox = proxy_image_url(abs_u)
        if prox:
            cap = parser.image_captions.get(abs_u) or author or domain
            media_images.append({"imageUrl": prox, "caption": cap})
            if len(media_images) >= 12:
                break
    cover_proxied = media_images[0]["imageUrl"] if media_images else (catalog_items[0]["imageUrl"] if catalog_items else "")
    if is_catalog_page:
        # Keep catalog pages focused on the structured catalog grid instead of dumping duplicate thumbnails into a gallery block
        if cover_proxied:
            blocks.insert(0, {"type": "image", "imageUrl": cover_proxied, "caption": title})
    elif len(media_images) >= 2 and not (yt_vid or vm_vid or dm_vid or mc_key or embed_peertube):
        blocks.insert(0, {
            "type": "gallery",
            "items": media_images,
        })
    elif len(media_images) >= 2:
        # Even on video/mix articles, keep secondary photo gallery right below the video block!
        blocks.append({"type": "gallery", "items": media_images})
    elif cover_proxied:
        blocks.insert(0, {"type": "image", "imageUrl": cover_proxied, "caption": media_images[0]["caption"]})

    has_audio = False
    has_video = False
    video_ar = None
    if yt_vid:
        video_ar = 0.5625 if is_yt_short else 1.7778
        blocks.insert(0, {
            "type": "video",
            "provider": "youtube",
            "videoId": yt_vid,
            "embedUrl": f"https://www.youtube-nocookie.com/embed/{yt_vid}?rel=0",
            "posterUrl": cover_proxied or "",
            "aspectRatio": video_ar,
            "label": title[:64],
        })
        has_video = True
    elif vm_vid:
        video_ar = 1.7778
        blocks.insert(0, {
            "type": "video",
            "provider": "vimeo",
            "videoId": vm_vid,
            "embedUrl": f"https://player.vimeo.com/video/{vm_vid}?dnt=1",
            "posterUrl": cover_proxied or "",
            "aspectRatio": video_ar,
            "label": title[:64],
        })
        has_video = True
    elif dm_vid:
        video_ar = 1.7778
        blocks.insert(0, {
            "type": "video",
            "provider": "dailymotion",
            "videoId": dm_vid,
            "embedUrl": f"https://geo.dailymotion.com/player.html?video={dm_vid}",
            "posterUrl": cover_proxied or "",
            "aspectRatio": video_ar,
            "label": title[:64],
        })
        has_video = True
    elif embed_peertube:
        video_ar = 1.7778
        pt_mp4 = _resolve_peertube_mp4_url(embed_peertube)
        pt_blk = {
            "type": "video",
            "provider": "peertube",
            "embedUrl": embed_peertube,
            "posterUrl": cover_proxied or "",
            "aspectRatio": video_ar,
            "label": title[:64],
        }
        if pt_mp4:
            pt_blk["videoUrl"] = pt_mp4
        blocks.insert(0, pt_blk)
        has_video = True
    elif mc_key:
        blocks.insert(0, {
            "type": "video",
            "provider": "mixcloud",
            "embedUrl": f"https://player-widget.mixcloud.com/widget/iframe?hide_cover=1&light=1&feed={urllib.parse.quote(mc_key, safe='')}",
            "posterUrl": cover_proxied or "",
            "aspectRatio": 2.4,
            "label": title[:64],
        })
        has_audio = True
    elif sc_url:
        blocks.insert(0, {
            "type": "video",
            "provider": "soundcloud",
            "embedUrl": f"https://w.soundcloud.com/player/?url={urllib.parse.quote(sc_url, safe='')}&auto_play=false&show_teaser=false",
            "posterUrl": cover_proxied or "",
            "aspectRatio": 2.4,
            "label": title[:64],
        })
        has_audio = True
    elif parser.video_urls or ld_videos or (parser.meta.get("og:video") and re.search(r"\.(mp4|webm|ogv)(\?|$)", parser.meta.get("og:video", ""), re.I)):
        vurl = parser.video_urls[0] if parser.video_urls else (ld_videos[0] if ld_videos else parser.meta.get("og:video", ""))
        blocks.insert(0, {
            "type": "video",
            "provider": "native",
            "videoUrl": vurl,
            "posterUrl": cover_proxied or "",
            "label": title[:64],
        })
        has_video = True
    if not has_audio and (parser.audio_urls or ld_audios):
        aurl = parser.audio_urls[0] if parser.audio_urls else ld_audios[0]
        blocks.insert(0, {
            "type": "audio",
            "label": f"{author} — {title}"[:58],
            "audioUrl": aurl,
            "sourceUrl": url,
            "durationSec": 0,
            "startSec": 0,
            "endSec": 0,
        })
        has_audio = True

    if bc_meta.get("tracks"):
        for tr in reversed(bc_meta["tracks"][:5]):
            blocks.insert(0, {
                "type": "audio",
                "label": tr["title"][:54],
                "audioUrl": tr["audioUrl"],
                "adapterId": "bandcamp",
                "sourceUrl": url,
                "durationSec": tr["durationSec"],
                "startSec": 0,
                "endSec": tr["durationSec"],
            })
        has_audio = True
    elif nina_meta.get("audioUrl"):
        dur = int(nina_meta.get("durationSec") or 0)
        blocks.insert(0, {
            "type": "audio",
            "label": title[:54],
            "audioUrl": nina_meta["audioUrl"],
            "adapterId": "nina",
            "sourceUrl": url,
            "durationSec": dur,
            "startSec": 0,
            "endSec": dur,
        })
        has_audio = True
    elif parser.audio_urls:
        blocks.insert(0, {"type": "audio", "label": title[:48], "audioUrl": parser.audio_urls[0], "durationSec": 0, "startSec": 0, "endSec": 0})
        has_audio = True

    lead_text = next((b["text"] for b in blocks if b["type"] == "text" and not b["text"].startswith("**")), desc)
    body = clean_ws(re.sub(r"\*\*", "", lead_text or desc or title))[:260]
    tags_raw = [t.strip().lower() for t in re.split(r"[,;/#]+", parser.meta.get("keywords", "")) if t.strip()]
    if is_bandcamp:
        tags_raw = [*bc_meta.get("tags", []), *tags_raw]
    elif is_nina:
        tags_raw = [*nina_meta.get("tags", []), *tags_raw]
    elif is_discogs:
        tags_raw = [*dg_meta.get("tags", []), *tags_raw]
    tags, text_terms = extract_content_tags(
        title,
        body,
        domain,
        existing_tags=tags_raw,
        has_audio=has_audio,
        is_youtube=bool(yt_vid),
    )

    cid = make_cid(url + title)
    card_id = f"web-{cid.split(':')[1]}"
    wayback = f"https://web.archive.org/web/*/{url}"
    initials = "".join(w[0] for w in re.split(r"[\s.-]+", author) if w)[:2].upper() or "WB"

    ref_links_src = parser.links_main if len(parser.links_main) >= 2 else parser.links_all
    outgoing_links = [
        {
            "id": f"lnk-{card_id}",
            "label": f"Original ({domain})",
            "url": url,
            "status": "ok",
            "archiveFallback": wayback,
        }
    ]
    seen_out_urls = {url.rstrip("/").lower()}
    for rl in ref_links_src[:6]:
        u_key = rl["url"].rstrip("/").lower()
        if u_key in seen_out_urls:
            continue
        seen_out_urls.add(u_key)
        rcid = make_cid(rl["url"]).split(":")[1]
        outgoing_links.append({
            "id": f"lnk-ref-{rcid}",
            "label": rl["label"],
            "url": rl["url"],
            "status": "ok",
            "archiveFallback": f"https://web.archive.org/web/*/{rl['url']}",
            "isReferencedLink": True,
        })

    # v215: Small-Web Blogroll, OPML & RSS Hop discovery (-2 / -3 depth surfing)
    small_web_hops: list[dict] = []
    _blogroll_path_re = re.compile(
        r"(?:^|/)(?:blogroll|links|reads|reading|friends|bookmarks|now|uses|feeds|opml|webring)(?:/|\.html?|\.xml|\.opml|$)",
        re.I,
    )
    _blogroll_lbl_re = re.compile(r"\b(?:blogroll|links|reads|reading list|friends|opml|rss|atom|webring|indieweb)\b", re.I)
    for rl in [*parser.blogroll_candidates, *parser.links_all]:
        if len(small_web_hops) >= 3:
            break
        u_raw = rl.get("url") or ""
        lbl_raw = rl.get("label") or ""
        u_key = u_raw.rstrip("/").lower()
        if not u_raw or u_key in seen_out_urls:
            continue
        parsed_hop = urllib.parse.urlparse(u_raw)
        hop_path = (parsed_hop.path or "").lower()
        is_opml = hop_path.endswith(".opml") or "opml" in lbl_raw.lower()
        if is_opml or _blogroll_path_re.search(hop_path) or _blogroll_lbl_re.search(lbl_raw):
            seen_out_urls.add(u_key)
            hcid = make_cid(u_raw).split(":")[1]
            hop_kind = "opml" if is_opml else "blogroll"
            hop_entry = {
                "id": f"lnk-hop-{hcid}",
                "label": f"{'OPML' if is_opml else 'Blogroll'} · {lbl_raw[:52] or (parsed_hop.hostname or domain)}",
                "url": u_raw,
                "status": "ok",
                "archiveFallback": f"https://web.archive.org/web/*/{u_raw}",
                "isReferencedLink": True,
                "isBlogrollHop": True,
                "hopKind": hop_kind,
            }
            small_web_hops.append(hop_entry)
            outgoing_links.append(hop_entry)
    for feed_rec in parser.rss_links[:2]:
        f_url = (feed_rec.get("url") or "").strip()
        f_key = f_url.rstrip("/").lower()
        if not f_url or f_key in seen_out_urls:
            continue
        seen_out_urls.add(f_key)
        hcid = make_cid(f_url).split(":")[1]
        hop_entry = {
            "id": f"lnk-rss-{hcid}",
            "label": f"RSS · {clean_ws(feed_rec.get('title') or domain)[:52]}",
            "url": f_url,
            "status": "ok",
            "archiveFallback": f"https://web.archive.org/web/*/{f_url}",
            "isReferencedLink": True,
            "isBlogrollHop": True,
            "hopKind": "rss",
        }
        small_web_hops.append(hop_entry)
        outgoing_links.append(hop_entry)

    src_label = (
        "Bandcamp" if is_bandcamp
        else "Nina Protocol" if is_nina
        else "YouTube" if yt_vid
        else "Vimeo" if vm_vid
        else "Dailymotion" if dm_vid
        else "Discogs" if is_discogs
        else domain
    )
    fmt = "video" if has_video else ("audio" if has_audio else ("image" if cover_proxied else "text"))

    distilled_card = normalize_editorial_card({
            "id": card_id,
            "cid": cid,
            "pool": "offen",
            "cluster": src_label,
            "minutesAgo": 1,
            "author": author,
            "initials": initials,
            "meta": f"Katalog · {len(catalog_items)} Einträge" if is_catalog_page else f"{src_label} · {dg_meta.get('era') or 'importiert'}",
            "source": f"Web · {src_label}",
            "color": "#2b7a68" if (is_bandcamp or is_nina) else ("#b4783c" if is_discogs else "#3d6b7d"),
            "visibility": "local",
            "isUserLocal": True,
            "isWebDistilled": True,
            "distillVersion": 2,
            "isCatalogPage": is_catalog_page,
            "catalogItems": catalog_items if is_catalog_page else [],
            "catalogSearch": catalog_search,
            "catalogNextUrl": catalog_next_url if is_catalog_page else "",
            "canLookupAudio": bool((is_discogs or is_bandcamp) and not has_audio),
            "coverImage": cover_proxied or None,
            "mediaImages": media_images,
            "aspectRatio": video_ar,
            "format": fmt,
            "title": title,
            "body": body,
            "blocks": blocks,
            "artifact": f"{src_label} · {len(blocks)} Bausteine · {cid}",
            "tags": tags[:8],
            "signals": {"text": {"terms": text_terms, "era": dg_meta.get("era")}},
            "calmFriendly": True,
            "outgoingLinks": outgoing_links,
            "smallWebHops": small_web_hops,
            "depthFloors": {},
        })
    return {
        "card": distilled_card,
        "discoveredFeeds": parser.rss_links[:4],
    }


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1].lower() if "}" in tag else tag.lower()


def _child_text(elem: ET.Element, *names: str) -> str:
    for wanted in (n.lower() for n in names):
        for ch in elem:
            if _strip_ns(ch.tag) == wanted:
                txt = "".join(ch.itertext()).strip()
                if txt:
                    return txt
    return ""


def _parse_minutes_ago(date_str: str) -> int:
    if not date_str:
        return 60
    s = date_str.strip()
    try:
        dt = parsedate_to_datetime(s)
        diff = max(1, int((time.time() - dt.timestamp()) / 60))
        return min(diff, 60 * 24 * 365)
    except Exception:
        pass
    try:
        iso = s.replace("Z", "+00:00")
        from datetime import datetime
        dt = datetime.fromisoformat(iso)
        diff = max(1, int((time.time() - dt.timestamp()) / 60))
        return min(diff, 60 * 24 * 365)
    except Exception:
        return 120


def parse_rss_or_atom(xml_text: str, feed_url: str, max_items: int = 12) -> dict:
    clean_xml = xml_text.lstrip("\ufeff \t\r\n")
    root = ET.fromstring(clean_xml)
    rtag = _strip_ns(root.tag)
    parsed_url = urllib.parse.urlparse(feed_url)
    domain = (parsed_url.hostname or "rss").replace("www.", "")

    feed_title = domain
    cards: list[dict] = []

    if rtag == "rss" or rtag == "rdf":
        channel = next((ch for ch in root if _strip_ns(ch.tag) == "channel"), root)
        feed_title = clean_source_title(_child_text(channel, "title"), domain)
        items = [ch for ch in channel if _strip_ns(ch.tag) == "item"]
        if not items and rtag == "rdf":
            items = [ch for ch in root if _strip_ns(ch.tag) == "item"]
        for it in items[:max_items]:
            title = clean_ws(_child_text(it, "title") or "Ohne Titel")[:140]
            link = clean_ws(_child_text(it, "link") or feed_url)
            desc_raw = _child_text(it, "encoded", "description", "summary")
            desc_plain = strip_html_tags(desc_raw)
            author = clean_source_title(_child_text(it, "creator", "author"), feed_title)
            pub = _child_text(it, "pubdate", "date", "updated")
            mins = _parse_minutes_ago(pub)
            cats = [clean_ws("".join(ch.itertext())).lower() for ch in it if _strip_ns(ch.tag) == "category"]
            # Check for audio, video & multiple image enclosures / media:thumbnail / media:content / inline <img> + outgoing links
            audio_url = ""
            video_url = ""
            raw_imgs: list[str] = []
            for ch in it.iter():
                stag = _strip_ns(ch.tag)
                if stag == "enclosure":
                    etype = ch.attrib.get("type", "").lower()
                    eurl = ch.attrib.get("url", "").strip()
                    if "audio" in etype and eurl and not audio_url:
                        audio_url = eurl
                    elif "video" in etype and eurl and not video_url:
                        video_url = eurl
                    elif "image" in etype and eurl and eurl not in raw_imgs:
                        raw_imgs.append(eurl)
                elif stag == "thumbnail" and ch.attrib.get("url"):
                    turl = ch.attrib.get("url", "").strip()
                    if turl and turl not in raw_imgs:
                        raw_imgs.append(turl)
                elif stag == "content" and ch.attrib.get("url"):
                    ctype_attr = ch.attrib.get("type", "").lower()
                    med_attr = ch.attrib.get("medium", "").lower()
                    curl = ch.attrib.get("url", "").strip()
                    if ("video" in ctype_attr or med_attr == "video") and curl and not video_url:
                        video_url = curl
                    elif ("image" in ctype_attr or med_attr == "image") and curl and curl not in raw_imgs:
                        raw_imgs.append(curl)
            ref_links, desc_imgs = extract_html_links_and_images(desc_raw, link, max_images=6)
            for di in desc_imgs:
                if di not in raw_imgs:
                    raw_imgs.append(di)
            media_images = [p for p in (proxy_image_url(u) for u in raw_imgs[:6] if not _is_tracking_pixel_url(u)) if p]
            cover_proxied = media_images[0] if media_images else ""
            body_preview, blocks = _extract_rss_editorial_blocks(desc_raw, title)
            if not blocks:
                blocks = [{"type": "text", "text": title}]
            tags, text_terms = extract_content_tags(
                title,
                body_preview,
                domain,
                existing_tags=cats,
                has_audio=bool(audio_url),
            )
            if len(media_images) >= 2:
                blocks.insert(0, {"type": "gallery", "items": [{"imageUrl": u, "caption": feed_title} for u in media_images]})
            elif cover_proxied:
                blocks.insert(0, {"type": "image", "imageUrl": cover_proxied, "caption": feed_title})
            if video_url:
                blocks.insert(0, {"type": "video", "provider": "native", "videoUrl": video_url, "posterUrl": cover_proxied or "", "label": title[:54]})
            if audio_url:
                it_dur = _parse_duration_str(_child_text(it, "duration"))
                blocks.insert(0, {"type": "audio", "label": title[:48], "audioUrl": audio_url, "durationSec": it_dur, "startSec": 0, "endSec": it_dur})
            cid = make_cid(link + title)
            card_id = f"rss-{cid.split(':')[1]}"
            initials = "".join(w[0] for w in re.split(r"[\s.-]+", feed_title) if w)[:2].upper() or "RS"
            cards.append({
                "id": card_id,
                "cid": cid,
                "pool": "offen",
                "cluster": feed_title,
                "minutesAgo": mins,
                "author": author,
                "initials": initials,
                "meta": f"RSS · {feed_title}",
                "source": f"RSS · {domain}",
                "color": "#b4783c",
                "visibility": "local",
                "isUserLocal": False,
                "isRssItem": True,
                "rssFeedUrl": feed_url,
                "coverImage": cover_proxied or None,
                "mediaImages": media_images,
                "format": "audio" if audio_url else ("video" if video_url else ("image" if cover_proxied else "text")),
                "title": title,
                "body": body_preview,
                "blocks": blocks,
                "artifact": f"RSS · {domain} · {cid}",
                "tags": tags[:6],
                "signals": {"text": {"terms": text_terms, "era": None}},
                "calmFriendly": True,
                "outgoingLinks": [
                    {
                        "id": f"lnk-{card_id}",
                        "label": f"{feed_title} · Original",
                        "url": link,
                        "status": "ok",
                        "archiveFallback": f"https://web.archive.org/web/*/{link}",
                    },
                    *ref_links,
                ],
                "depthFloors": {},
            })
    elif rtag == "feed":
        feed_title = clean_source_title(_child_text(root, "title"), domain)
        entries = [ch for ch in root if _strip_ns(ch.tag) == "entry"]
        for en in entries[:max_items]:
            title = clean_ws(_child_text(en, "title") or "Ohne Titel")[:140]
            link = ""
            for ch in en:
                if _strip_ns(ch.tag) == "link":
                    href = ch.attrib.get("href", "").strip()
                    rel = ch.attrib.get("rel", "alternate").lower()
                    if href and (rel == "alternate" or not link):
                        link = href
            link = link or feed_url
            desc_raw = _child_text(en, "content", "summary")
            desc_plain = strip_html_tags(desc_raw)
            author = feed_title
            for ch in en:
                if _strip_ns(ch.tag) == "author":
                    nm = _child_text(ch, "name")
                    if nm:
                        author = clean_ws(nm)[:38]
                        break
            pub = _child_text(en, "published", "updated")
            mins = _parse_minutes_ago(pub)
            atom_cats = []
            for ch in en:
                if _strip_ns(ch.tag) == "category":
                    term = (ch.attrib.get("term") or ch.attrib.get("label") or "").lower().strip()
                    if term:
                        atom_cats.append(term)
            # Support multiple media:thumbnail, YouTube Atom <yt:videoId>, and inline <img> + outgoing links!
            raw_imgs: list[str] = []
            yt_vid = ""
            for ch in en.iter():
                stag = _strip_ns(ch.tag)
                if stag == "thumbnail" and ch.attrib.get("url"):
                    turl = ch.attrib.get("url", "").strip()
                    if turl and turl not in raw_imgs:
                        raw_imgs.append(turl)
                elif stag == "videoid" and (ch.text or "").strip() and not yt_vid:
                    yt_vid = (ch.text or "").strip()
            if not raw_imgs and yt_vid:
                raw_imgs.append(f"https://i.ytimg.com/vi/{yt_vid}/hqdefault.jpg")
            ref_links, desc_imgs = extract_html_links_and_images(desc_raw, link, max_images=3)
            for di in desc_imgs:
                if di not in raw_imgs:
                    raw_imgs.append(di)
            media_images = [p for p in (proxy_image_url(u) for u in raw_imgs[:3] if not _is_tracking_pixel_url(u)) if p]
            cover_proxied = media_images[0] if media_images else ""
            body_preview, blocks = _extract_rss_editorial_blocks(desc_raw, title)
            if not blocks:
                blocks = [{"type": "text", "text": title}]
            tags, text_terms = extract_content_tags(
                title,
                body_preview,
                domain,
                existing_tags=atom_cats,
                is_youtube=bool(yt_vid or "youtube.com" in domain),
            )
            if cover_proxied:
                blocks.insert(0, {"type": "image", "imageUrl": cover_proxied, "caption": feed_title})
            if yt_vid:
                blocks.insert(0, {
                    "type": "video",
                    "provider": "youtube",
                    "videoId": yt_vid,
                    "embedUrl": f"https://www.youtube-nocookie.com/embed/{yt_vid}?rel=0",
                    "posterUrl": cover_proxied or "",
                    "label": title[:64],
                })
            cid = make_cid(link + title)
            card_id = f"rss-{cid.split(':')[1]}"
            initials = "".join(w[0] for w in re.split(r"[\s.-]+", feed_title) if w)[:2].upper() or "AT"
            cards.append({
                "id": card_id,
                "cid": cid,
                "pool": "offen",
                "cluster": feed_title,
                "minutesAgo": mins,
                "author": author,
                "initials": initials,
                "meta": f"Atom · {feed_title}",
                "source": f"Atom · {domain}",
                "color": "#4e5d8c",
                "visibility": "local",
                "isUserLocal": False,
                "isRssItem": True,
                "rssFeedUrl": feed_url,
                "coverImage": cover_proxied or None,
                "mediaImages": media_images,
                "format": "video" if yt_vid else ("image" if cover_proxied else "text"),
                "title": title,
                "body": body_preview,
                "blocks": blocks,
                "artifact": f"Atom · {domain} · {cid}",
                "tags": tags[:6],
                "signals": {"text": {"terms": text_terms, "era": None}},
                "calmFriendly": True,
                "outgoingLinks": [
                    {
                        "id": f"lnk-{card_id}",
                        "label": f"{feed_title} · Original",
                        "url": link,
                        "status": "ok",
                        "archiveFallback": f"https://web.archive.org/web/*/{link}",
                    },
                    *ref_links,
                ],
                "depthFloors": {},
            })
    else:
        raise ValueError("Kein gültiges RSS- oder Atom-XML erkannt")

    cards = [normalize_editorial_card(c) for c in cards]
    return {"feedTitle": feed_title, "feedUrl": feed_url, "cards": cards}


def resolve_smart_feed_url(raw_input: str, *, allow_local_test: bool = False) -> tuple[str, str]:
    """Resolve user-friendly shorthands & channel URLs into open RSS/Atom feeds (zero API keys).
    Returns (resolved_url, fallback_feed_url_if_html_autodiscovery_empty).
    """
    s = str(raw_input or "").strip()
    if not s:
        return "", ""

    # 1. Reddit shorthand: r/synthesizers or /r/synthesizers
    m_sub = re.fullmatch(r"/?r/([A-Za-z0-9_]{2,40})/?", s, flags=re.I)
    if m_sub:
        return f"https://www.reddit.com/r/{m_sub.group(1)}/.rss", ""

    # 2. Mastodon / Fediverse handle: @user@mastodon.social
    m_fedi = re.fullmatch(r"@?([A-Za-z0-9_.-]{1,64})@([A-Za-z0-9.-]+\.[A-Za-z]{2,24})", s)
    if m_fedi and s.startswith("@"):
        return f"https://{m_fedi.group(2).lower()}/@{m_fedi.group(1)}.rss", ""

    # 2b. Lemmy community shorthand: !synthesizers@lemmy.world
    m_lemmy = re.fullmatch(r"!([A-Za-z0-9_.-]{1,64})@([A-Za-z0-9.-]+\.[A-Za-z]{2,24})", s)
    if m_lemmy:
        return f"https://{m_lemmy.group(2).lower()}/feeds/c/{m_lemmy.group(1)}.xml?sort=Active", ""

    url = s if re.match(r"^https?://", s, flags=re.I) else f"https://{s}"
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return url, ""
    host = (parsed.hostname or "").lower()
    path = parsed.path or "/"

    # 3. Full Reddit subreddit URL -> /.rss
    if host in ("reddit.com", "www.reddit.com", "old.reddit.com", "np.reddit.com"):
        m_rurl = re.match(r"^/r/([A-Za-z0-9_]{2,40})(/|$)", path, flags=re.I)
        if m_rurl and not path.lower().endswith(".rss"):
            return f"https://www.reddit.com/r/{m_rurl.group(1)}/.rss", ""

    # 4. YouTube channel ID -> official Atom feed (zero API key!)
    if host in ("youtube.com", "www.youtube.com", "m.youtube.com"):
        m_ch = re.match(r"^/channel/(UC[A-Za-z0-9_-]{10,40})(/|$)", path)
        if m_ch:
            return f"https://www.youtube.com/feeds/videos.xml?channel_id={m_ch.group(1)}", ""
        # YouTube @handle / custom channel -> let fetch_rss_with_autodiscovery extract channel_id from HTML safely
        return url, ""

    # 5. Mastodon / ActivityPub profile URL: https://mastodon.social/@user -> .rss
    non_fedi_at_hosts = ("youtube.com", "www.youtube.com", "m.youtube.com", "tiktok.com", "www.tiktok.com", "instagram.com", "www.instagram.com", "medium.com", "www.medium.com", "threads.net", "www.threads.net")
    if host and host not in non_fedi_at_hosts:
        m_at = re.fullmatch(r"/@([A-Za-z0-9_.-]{1,64})/?", path)
        if m_at:
            return f"https://{host}/@{m_at.group(1)}.rss", ""

    # 6. GitHub repo URL -> fallback releases.atom if no <link rel="alternate"> is found
    if host in ("github.com", "www.github.com"):
        m_gh = re.fullmatch(r"/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/?", path)
        if m_gh and m_gh.group(1).lower() not in ("topics", "explore", "trending", "settings", "orgs", "marketplace"):
            return url, f"https://github.com/{m_gh.group(1)}/{m_gh.group(2)}/releases.atom"

    # 7. Lemmy community URL -> official Atom feed fallback
    m_lc = re.fullmatch(r"/c/([A-Za-z0-9_.-]{2,64})/?", path)
    if host and m_lc and host not in ("youtube.com", "www.youtube.com"):
        return url, f"https://{host}/feeds/c/{m_lc.group(1)}.xml?sort=Active"

    # 8. Discourse forum category/root -> .rss / /latest.rss fallback
    m_dc = re.fullmatch(r"/c/([A-Za-z0-9_/-]{2,120})/?", path)
    if host and m_dc and not path.lower().endswith(".rss"):
        return url, f"https://{host}/c/{m_dc.group(1).strip('/')}.rss"
    if host in ("llllllll.co", "community.vcvrack.com", "forum.mod.audio", "community.monome.org") and path in ("", "/"):
        return url, f"https://{host}/latest.rss"

    return url, ""


def extract_youtube_channel_feed_from_html(html_text: str) -> str:
    """Extract official YouTube Atom feed URL from a YouTube @handle / channel HTML page."""
    if not html_text:
        return ""
    m_rss = re.search(r'https://www\.youtube\.com/feeds/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{10,40})', html_text)
    if m_rss:
        return f"https://www.youtube.com/feeds/videos.xml?channel_id={m_rss.group(1)}"
    m_cid = re.search(r'"(?:externalId|channelId|browseId)"\s*:\s*"(UC[A-Za-z0-9_-]{10,40})"', html_text)
    if m_cid:
        return f"https://www.youtube.com/feeds/videos.xml?channel_id={m_cid.group(1)}"
    return ""


def fetch_rss_with_autodiscovery(url: str, max_items: int = 12, *, allow_local_test: bool = False) -> dict:
    resolved_url, fallback_feed = resolve_smart_feed_url(url, allow_local_test=allow_local_test)
    raw, ctype, final_url = fetch_url_bytes(resolved_url, allow_local_test=allow_local_test)
    text = decode_bytes(raw, ctype)
    # Try direct RSS/Atom XML parse first
    try:
        return parse_rss_or_atom(text, final_url, max_items=max_items)
    except Exception:
        # Auto-discover <link rel="alternate" type="application/rss+xml|atom+xml"> from HTML homepage!
        parser = ArticleDistiller(final_url)
        parser.feed(text)
        feed_href = parser.rss_links[0]["url"] if parser.rss_links else ""
        if not feed_href:
            p_fin = urllib.parse.urlparse(final_url)
            if (p_fin.hostname or "").lower() in ("youtube.com", "www.youtube.com", "m.youtube.com"):
                feed_href = extract_youtube_channel_feed_from_html(text)
        if not feed_href and fallback_feed:
            feed_href = fallback_feed
        if not feed_href:
            raise ValueError("Kein RSS- oder Atom-Feed unter dieser URL gefunden")
        raw2, ctype2, final_feed_url = fetch_url_bytes(feed_href, allow_local_test=allow_local_test)
        return parse_rss_or_atom(decode_bytes(raw2, ctype2), final_feed_url, max_items=max_items)


# ==================== FORMAT-AGNOSTIC SOURCE ADAPTERS (STANDARD FeedCard[] OUTPUT) ====================
ADAPTER_CATALOG: list[dict] = [
    {"id": "local_media", "label": "Lokale Mediathek", "modality": "audio", "requiresKey": False, "desc": "Eigene lokale FLAC/MP3/WAV/MP4-Ordner (100 % privat, rein lokal)"},
    {"id": "audius", "label": "Audius", "modality": "audio", "requiresKey": False, "desc": "Volle freie Indie-Tracks & Streams (ohne Key, keine 30s-Previews)"},
    {"id": "bandcamp", "label": "Bandcamp", "modality": "audio", "requiresKey": False, "desc": "Alben, Tracks & echte Bandcamp-Tags (ohne Key)"},
    {"id": "archive_audio", "label": "Internet Archive Audio", "modality": "audio", "requiresKey": False, "desc": "Volle freie Audio-Aufnahmen, Konzerte & Sessions (Public Domain)"},
    {"id": "radio_browser", "label": "Live Radio", "modality": "audio", "requiresKey": False, "desc": "Weltweite freie Radio-Livestreams (NTS, FIP, ByteFM, KEXP · ohne Key)"},
    {"id": "mixcloud", "label": "Mixcloud Sets", "modality": "audio", "requiresKey": False, "desc": "Volle DJ-Sets & Radio-Archive (NTS, Rinse, Dublab · ohne Key)"},
    {"id": "musicbrainz", "label": "MusicBrainz", "modality": "audio", "requiresKey": False, "desc": "Offener Musik-Katalog (Labels, Jahre, Releases)"},
    {"id": "discogs", "label": "Discogs", "modality": "audio", "requiresKey": True, "keyName": "discogs", "desc": "Vinyl/Labels/Sub-Styles (eigener Personal Token)"},
    {"id": "freesound", "label": "Freesound", "modality": "audio", "requiresKey": True, "keyName": "freesound", "desc": "Samples & Field Recordings (eigener API-Key)"},
    {"id": "arena", "label": "Are.na", "modality": "image", "requiresKey": False, "desc": "Kuratierte Design-, Foto- & Referenz-Kanäle als Galerie (ohne Key)"},
    {"id": "wikimedia", "label": "Wikimedia Commons", "modality": "image", "requiresKey": False, "desc": "Offenes Foto-, Architektur- & Zeitgeschichts-Archiv (ohne Key)"},
    {"id": "artic", "label": "Art Institute Chicago", "modality": "image", "requiresKey": False, "desc": "Public-Domain-Kunst, Druckgrafik & Fotografie (ohne Key)"},
    {"id": "cleveland_art", "label": "Cleveland Museum CC0", "modality": "image", "requiresKey": False, "desc": "Zeitlose Public-Domain-Malerei, Skulptur & Druckgrafik (CC0 · ohne Key)"},
    {"id": "nasa", "label": "NASA Archiv", "modality": "image", "requiresKey": False, "desc": "Gemeinfreie Raumfahrt-, Teleskop- & Archiv-Fotografie (ohne Key)"},
    {"id": "openverse", "label": "Openverse Fotos", "modality": "image", "requiresKey": False, "desc": "Freie CC-Fotografie (Flickr, Museen, Archive — ohne Key)"},
    {"id": "archive_video", "label": "Internet Archive Film", "modality": "video", "requiresKey": False, "desc": "Freie Filme, Dokus & 16mm-Archive als natives MP4 (ohne Key)"},
    {"id": "peertube", "label": "PeerTube", "modality": "video", "requiresKey": False, "desc": "Unabhängiges Fediverse-Video & Langform-Vorträge (ohne Key)"},
    {"id": "youtube", "label": "YouTube", "modality": "video", "requiresKey": True, "keyName": "youtube", "desc": "Video-Suche als Privacy-Embed (eigener API-Key)"},
    {"id": "openlibrary", "label": "OpenLibrary", "modality": "book", "requiresKey": False, "desc": "Bücher, Cover & gemeinfreier Volltext (ohne Key)"},
    {"id": "arxiv", "label": "arXiv", "modality": "paper", "requiresKey": False, "desc": "Forschungspapiere & Abstracts (ohne Key)"},
    {"id": "smallweb", "label": "Small Web", "modality": "text", "requiresKey": False, "desc": "Kagi Small Web & Wiby — handgeschriebene Blogs & unabhängiges Netz (ohne Key)"},
    {"id": "marginalia", "label": "Marginalia", "modality": "text", "requiresKey": False, "keyName": "marginalia", "desc": "Nicht-kommerzielle Indie-Web-Suche (ohne Key, optionaler eigener API-Key)"},
    {"id": "discourse", "label": "Indie-Foren", "modality": "forum", "requiresKey": False, "desc": "Offene Discourse-Foren (llllllll.co, VCV Rack & site:domain.org · ohne Key)"},
    {"id": "lemmy", "label": "Lemmy", "modality": "forum", "requiresKey": False, "desc": "Unabhängige Fediverse-Communities & Diskussionen (ohne Key)"},
]


def _slug_tag(raw: str) -> str:
    return _canonicalize_auto_tag(raw)


def _adapter_link(url: str, label: str) -> list[dict]:
    u = (url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        return []
    return [{
        "id": f"lnk-{make_cid(u).split(':')[1]}",
        "label": clean_ws(label)[:80] or "Quelle",
        "url": u,
        "status": "ok",
        "archiveFallback": f"https://web.archive.org/web/*/{u}",
    }]


# ==================== SAFE LOOPBACK-ONLY LOCAL MEDIA LIBRARY (v73) ====================
DEFAULT_LOCAL_MEDIA_CFG = DATA_DIR / ".feed_local_media.json"
LOCAL_AUDIO_EXTS = {".mp3", ".flac", ".wav", ".ogg", ".opus", ".m4a", ".aac"}
LOCAL_VIDEO_EXTS = {".mp4", ".webm", ".ogv", ".mov"}
LOCAL_MEDIA_MIMES = {
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".ogv": "video/ogg",
    ".mov": "video/quicktime",
}


def _read_local_audio_duration(path: Path, file_size: int) -> int:
    """Zero-dependency pure-Python exact duration reader for FLAC, WAV, and MP3 (returns 0 if unknown — never invents fake length)."""
    try:
        with path.open("rb") as fh:
            head = fh.read(65536)
    except Exception:
        return 0
    if len(head) < 16:
        return 0
    # 1. FLAC STREAMINFO (block type 0, 34 bytes: sample rate 20 bits + channels 3 + bps 5 + total samples 36 bits)
    if head[:4] == b"fLaC" and len(head) >= 42:
        btype = head[4] & 0x7F
        blen = int.from_bytes(head[5:8], "big")
        if btype == 0 and blen >= 34 and len(head) >= 8 + 34:
            si = head[8:42]
            val64 = int.from_bytes(si[10:18], "big")
            sample_rate = (val64 >> 44) & 0xFFFFF
            total_samples = val64 & 0xFFFFFFFFF
            if sample_rate > 0 and total_samples > 0:
                return max(1, int(round(total_samples / sample_rate)))
        return 0
    # 2. WAV RIFF/WAVE header (fmt byte_rate + data chunk size)
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        pos = 12
        byte_rate = 0
        data_sz = 0
        while pos + 8 <= len(head):
            cid = head[pos:pos + 4]
            csz = struct.unpack_from("<I", head, pos + 4)[0]
            pos += 8
            if cid == b"fmt " and pos + 16 <= len(head):
                byte_rate = struct.unpack_from("<I", head, pos + 8)[0]
            elif cid == b"data":
                data_sz = csz
                break
            pos += csz + (csz & 1)
        if byte_rate > 0 and data_sz > 0:
            return max(1, int(round(data_sz / byte_rate)))
        return 0
    # 3. MP3 (skip ID3v2 header, locate MPEG1/2 Layer III sync frame -> Xing VBR frames or CBR bitrate)
    pos = 0
    if head[:3] == b"ID3" and len(head) >= 10:
        sz = head[6:10]
        pos = 10 + (((sz[0] & 0x7F) << 21) | ((sz[1] & 0x7F) << 14) | ((sz[2] & 0x7F) << 7) | (sz[3] & 0x7F))
    mpeg1_l3_br = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
    mpeg2_l3_br = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
    mpeg1_sr = [44100, 48000, 32000, 0]
    mpeg2_sr = [22050, 24000, 16000, 0]
    scan_end = min(len(head) - 4, pos + 8192)
    while pos < scan_end:
        if head[pos] == 0xFF and (head[pos + 1] & 0xE0) == 0xE0:
            ver_id = (head[pos + 1] >> 3) & 0x03
            layer = (head[pos + 1] >> 1) & 0x03
            br_idx = (head[pos + 2] >> 4) & 0x0F
            sr_idx = (head[pos + 2] >> 2) & 0x03
            if ver_id in (2, 3) and layer == 1 and 1 <= br_idx <= 14 and sr_idx <= 2:
                sr = mpeg1_sr[sr_idx] if ver_id == 3 else mpeg2_sr[sr_idx]
                br_kbps = mpeg1_l3_br[br_idx] if ver_id == 3 else mpeg2_l3_br[br_idx]
                spf = 1152 if ver_id == 3 else 576
                # Check Xing / Info VBR header inside first frame
                frame_slice = head[pos:pos + 200]
                for tag in (b"Xing", b"Info"):
                    ti = frame_slice.find(tag)
                    if ti >= 0 and ti + 12 <= len(frame_slice):
                        flags = struct.unpack_from(">I", frame_slice, ti + 4)[0]
                        if flags & 0x01:
                            frames = struct.unpack_from(">I", frame_slice, ti + 8)[0]
                            if frames > 0 and sr > 0:
                                return max(1, int(round((frames * spf) / sr)))
                audio_bytes = max(0, file_size - pos)
                if br_kbps > 0 and audio_bytes > 512:
                    return max(1, int(round((audio_bytes * 8) / (br_kbps * 1000))))
                break
        pos += 1
    return 0


def _read_local_audio_tags(path: Path) -> dict[str, str]:
    """Zero-dependency pure-Python metadata reader for FLAC Vorbis comments & ID3v2 tags."""
    tags: dict[str, str] = {}
    try:
        with path.open("rb") as fh:
            head = fh.read(65536)
    except Exception:
        return tags
    if len(head) < 12:
        return tags
    # 1. FLAC VORBIS_COMMENT (block type 4)
    if head[:4] == b"fLaC":
        pos = 4
        while pos + 4 <= len(head):
            hdr = head[pos]
            is_last = bool(hdr & 0x80)
            btype = hdr & 0x7F
            blen = int.from_bytes(head[pos + 1:pos + 4], "big")
            pos += 4
            if btype == 4 and pos + blen <= len(head):
                blk = head[pos:pos + blen]
                try:
                    cpos = 0
                    vlen = struct.unpack_from("<I", blk, cpos)[0]
                    cpos += 4 + vlen
                    cnt = struct.unpack_from("<I", blk, cpos)[0]
                    cpos += 4
                    for _ in range(min(cnt, 48)):
                        if cpos + 4 > len(blk):
                            break
                        clen = struct.unpack_from("<I", blk, cpos)[0]
                        cpos += 4
                        if cpos + clen > len(blk):
                            break
                        raw_kv = blk[cpos:cpos + clen].decode("utf-8", "replace")
                        cpos += clen
                        if "=" in raw_kv:
                            k, v = raw_kv.split("=", 1)
                            kl = k.strip().lower()
                            val = clean_ws(v)[:140]
                            if val and kl in ("artist", "albumartist", "title", "album", "date", "year", "genre"):
                                tags.setdefault(kl, val)
                except Exception:
                    pass
                break
            pos += blen
            if is_last:
                break
        if "artist" not in tags and "albumartist" in tags:
            tags["artist"] = tags["albumartist"]
        return tags
    # 2. ID3v2.3 / ID3v2.4 frames (TPE1, TIT2, TALB, TYER/TDRC, TCON)
    if head[:3] == b"ID3" and len(head) >= 10:
        ver_major = head[3]
        if ver_major in (3, 4):
            sz_bytes = head[6:10]
            tag_size = ((sz_bytes[0] & 0x7F) << 21) | ((sz_bytes[1] & 0x7F) << 14) | ((sz_bytes[2] & 0x7F) << 7) | (sz_bytes[3] & 0x7F)
            end = min(len(head), 10 + tag_size)
            pos = 10
            frame_map = {"TPE1": "artist", "TPE2": "albumartist", "TIT2": "title", "TALB": "album", "TYER": "year", "TDRC": "date", "TCON": "genre"}
            while pos + 10 <= end:
                fid = head[pos:pos + 4].decode("latin-1", "ignore")
                if not re.fullmatch(r"[A-Z0-9]{4}", fid):
                    break
                fraw = head[pos + 4:pos + 8]
                if ver_major == 4:
                    flen = ((fraw[0] & 0x7F) << 21) | ((fraw[1] & 0x7F) << 14) | ((fraw[2] & 0x7F) << 7) | (fraw[3] & 0x7F)
                else:
                    flen = int.from_bytes(fraw, "big")
                pos += 10
                if flen <= 0 or pos + flen > end:
                    break
                if fid in frame_map:
                    payload = head[pos:pos + flen]
                    enc = payload[0] if payload else 0
                    txt_bytes = payload[1:]
                    try:
                        if enc == 0:
                            s = txt_bytes.decode("latin-1", "replace")
                        elif enc == 1:
                            s = txt_bytes.decode("utf-16", "replace")
                        elif enc == 2:
                            s = txt_bytes.decode("utf-16-be", "replace")
                        else:
                            s = txt_bytes.decode("utf-8", "replace")
                        val = clean_ws(s.replace("\x00", " "))[:140]
                        if val:
                            tags.setdefault(frame_map[fid], val)
                    except Exception:
                        pass
                pos += flen
            if "artist" not in tags and "albumartist" in tags:
                tags["artist"] = tags["albumartist"]
    return tags


def _parse_local_media_filename(path: Path) -> tuple[str, str, str]:
    """Derive clean (artist, title, album) fallback from filename & parent folder names."""
    stem = re.sub(r"^\s*\d{1,3}[\.\-\s_]+", "", path.stem).strip() or path.stem
    stem_clean = stem.replace("_", " ").strip()
    artist = ""
    title = stem_clean
    album = ""
    if " - " in stem_clean:
        p0, p1 = stem_clean.split(" - ", 1)
        if p0.strip() and p1.strip():
            artist, title = p0.strip(), p1.strip()
    parent_name = path.parent.name if path.parent else ""
    grand_name = path.parent.parent.name if path.parent and path.parent.parent else ""
    if not artist and parent_name and parent_name.lower() not in ("music", "musik", "downloads", "audio", "videos", "movies", "media", "soulseek", "complete"):
        if " - " in parent_name:
            pa, pb = parent_name.split(" - ", 1)
            artist, album = pa.strip(), pb.strip()
        else:
            album = parent_name
            if grand_name and grand_name.lower() not in ("music", "musik", "downloads", "audio", "videos", "movies", "media", "soulseek", "complete", "home"):
                artist = grand_name
    elif parent_name and not album and parent_name.lower() not in ("music", "musik", "downloads", "audio", "videos", "movies", "media"):
        album = parent_name
    return clean_ws(artist)[:60], clean_ws(title)[:140], clean_ws(album)[:90]


class LocalMediaLibrary:
    """Strictly local-only media folder scanner & token-indexed streamer (never exposed to remote clients)."""

    def __init__(self, config_path: Path | None = None, initial_dirs: list[str] | None = None):
        self.config_path = config_path or DEFAULT_LOCAL_MEDIA_CFG
        self._lock = threading.Lock()
        self.media_dirs: list[Path] = []
        self.items: dict[str, dict] = {}
        self.last_scan_ts: float = 0.0
        self._load_config()
        if initial_dirs:
            self.set_dirs(initial_dirs, persist=False)

    def _load_config(self):
        if not self.config_path.exists():
            return
        try:
            raw = json.loads(self.config_path.read_text(encoding="utf-8"))
            dirs = raw.get("dirs") if isinstance(raw, dict) else []
            if isinstance(dirs, list) and dirs:
                self.set_dirs([str(d) for d in dirs if str(d).strip()], persist=False)
        except Exception:
            pass

    def _save_config(self):
        try:
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            self.config_path.write_text(
                json.dumps({"dirs": [str(p) for p in self.media_dirs]}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def set_dirs(self, raw_dirs: list[str], *, persist: bool = True) -> dict:
        valid: list[Path] = []
        for raw in raw_dirs:
            s = str(raw or "").strip()
            if not s:
                continue
            p = Path(s).expanduser().resolve()
            if not p.exists() or not p.is_dir():
                raise ValueError(f"Ordner nicht gefunden: {s}")
            if p not in valid:
                valid.append(p)
        with self._lock:
            self.media_dirs = valid
        if persist:
            self._save_config()
        self.rescan()
        return self.status()

    def rescan(self, max_files: int = 6000) -> int:
        with self._lock:
            roots = list(self.media_dirs)
        indexed: dict[str, dict] = {}
        count = 0
        for root in roots:
            if not root.exists() or not root.is_dir():
                continue
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames[:] = [d for d in dirnames if not d.startswith(".")]
                for fname in filenames:
                    if fname.startswith("."):
                        continue
                    ext = Path(fname).suffix.lower()
                    if ext not in LOCAL_AUDIO_EXTS and ext not in LOCAL_VIDEO_EXTS:
                        continue
                    fpath = (Path(dirpath) / fname).resolve()
                    try:
                        if not fpath.is_relative_to(root):
                            continue
                        st = fpath.stat()
                    except Exception:
                        continue
                    token = hashlib.sha256(str(fpath).encode("utf-8")).hexdigest()[:16]
                    kind = "video" if ext in LOCAL_VIDEO_EXTS else "audio"
                    meta = _read_local_audio_tags(fpath) if kind == "audio" else {}
                    dur_sec = _read_local_audio_duration(fpath, int(st.st_size)) if kind == "audio" else 0
                    fb_artist, fb_title, fb_album = _parse_local_media_filename(fpath)
                    artist = meta.get("artist") or fb_artist or "Lokal"
                    title = meta.get("title") or fb_title or fpath.stem
                    album = meta.get("album") or fb_album or ""
                    yr_raw = meta.get("date") or meta.get("year") or ""
                    ym = re.search(r"\b(19\d\d|20\d\d)\b", yr_raw)
                    era = int(ym.group(1)) if ym else None
                    genre = _slug_tag(meta.get("genre") or "")
                    search_blob = f"{artist} {title} {album} {fname} {fpath.parent.name} {genre}".lower()
                    indexed[token] = {
                        "token": token,
                        "path": str(fpath),
                        "root": str(root),
                        "filename": fname,
                        "ext": ext,
                        "mime": LOCAL_MEDIA_MIMES.get(ext) or mimetypes.guess_type(fname)[0] or ("video/mp4" if kind == "video" else "audio/mpeg"),
                        "kind": kind,
                        "size": int(st.st_size),
                        "mtime": int(st.st_mtime),
                        "durationSec": dur_sec,
                        "artist": artist,
                        "title": title,
                        "album": album,
                        "era": era,
                        "genre": genre,
                        "searchBlob": search_blob,
                    }
                    count += 1
                    if count >= max_files:
                        break
                if count >= max_files:
                    break
        with self._lock:
            self.items = indexed
            self.last_scan_ts = time.time()
        return count

    def status(self) -> dict:
        with self._lock:
            audio_cnt = sum(1 for it in self.items.values() if it["kind"] == "audio")
            video_cnt = sum(1 for it in self.items.values() if it["kind"] == "video")
            return {
                "enabled": len(self.media_dirs) > 0,
                "dirs": [str(p) for p in self.media_dirs],
                "fileCount": len(self.items),
                "audioCount": audio_cnt,
                "videoCount": video_cnt,
                "lastScan": int(self.last_scan_ts),
            }

    def resolve_item(self, token: str) -> dict | None:
        tid = re.sub(r"[^a-f0-9]+", "", (token or "").strip().lower())
        if len(tid) != 16:
            return None
        with self._lock:
            entry = self.items.get(tid)
            roots = list(self.media_dirs)
        if not entry:
            return None
        fpath = Path(entry["path"]).resolve()
        if not fpath.exists() or not fpath.is_file():
            return None
        if not any(fpath.is_relative_to(r) for r in roots):
            return None
        return entry

    def search(self, query: str, limit: int = 6) -> list[dict]:
        with self._lock:
            vals = list(self.items.values())
        if not vals:
            return []
        q_norm = clean_ws(query).lower()
        q_tokens = [t for t in re.split(r"[\s\-_/,.;:]+", q_norm) if len(t) >= 2]
        scored: list[tuple[float, dict]] = []
        for it in vals:
            if not q_tokens:
                scored.append((float(it["mtime"]), it))
                continue
            blob = it["searchBlob"]
            hits = 0
            score = 0.0
            for tok in q_tokens:
                if tok in blob:
                    hits += 1
                    if tok in it["title"].lower() or tok in it["artist"].lower():
                        score += 3.0
                    else:
                        score += 1.2
            if q_norm in blob:
                score += 4.0
            if hits > 0 and (len(q_tokens) <= 2 and hits == len(q_tokens) or hits >= max(1, (len(q_tokens) + 1) // 2)):
                scored.append((score, it))
        scored.sort(key=lambda pair: (-pair[0], -pair[1]["mtime"]))
        cards: list[dict] = []
        for _, it in scored[:limit]:
            stream_url = f"/api/local-media/stream?id={it['token']}"
            artist = it["artist"]
            title = it["title"]
            album = it["album"]
            era = it["era"]
            ext_lbl = it["ext"].lstrip(".").upper()
            size_mb = round(it["size"] / (1024 * 1024), 1)
            blocks: list[dict] = []
            if it["kind"] == "video":
                blocks.append({
                    "type": "video",
                    "provider": "local",
                    "adapterId": "local_media",
                    "videoUrl": stream_url,
                    "isLocalMediaFile": True,
                    "aspectRatio": 1.7778,
                    "label": f"{artist} — {title}"[:72],
                })
            else:
                dur_loc = int(it.get("durationSec") or 0)
                blocks.append({
                    "type": "audio",
                    "adapterId": "local_media",
                    "trackId": it["token"],
                    "isLocalMediaFile": True,
                    "label": f"{artist} — {title}"[:72],
                    "audioUrl": stream_url,
                    "durationSec": dur_loc,
                    "startSec": 0,
                    "endSec": dur_loc,
                })
            body = f"{artist}{f' · {album}' if album and album.lower() != title.lower() else ''} ({ext_lbl} · {size_mb} MB · nur lokal)"
            blocks.append({"type": "text", "text": body})
            cid = make_cid(f"local:{it['token']}")
            is_lossless = ext_lbl in ("FLAC", "WAV", "AIFF", "ALAC")
            tags, loc_terms = extract_content_tags(
                title,
                f"{artist} {album}",
                "local",
                existing_tags=[it["genre"]],
                max_tags=5,
            )
            cards.append({
                "id": f"ad-loc-{it['token'][:10]}",
                "cid": cid,
                "pool": "local_media",
                "adapterId": "local_media",
                "isLiveAdapter": True,
                "isLocalMediaFile": True,
                "isUserLocal": True,
                "localFileName": it["filename"],
                "format": it["kind"],
                **({"audioQuality": "lossless"} if is_lossless else {}),
                "cluster": "Lokale Mediathek",
                "author": artist,
                "initials": (artist[:2] or "LO").upper(),
                "color": "#556b5d",
                "title": title,
                "body": body,
                "meta": f"Lokal · {ext_lbl}{f' · {era}' if era else ''}",
                "tags": list(dict.fromkeys(tags))[:6],
                "minutesAgo": 5,
                "visibility": "local",
                "blocks": blocks,
                "outgoingLinks": [],
                "signals": {"text": {"terms": [t for t in [_slug_tag(artist), _slug_tag(album), it["genre"]] if t], "era": era}},
            })
        return cards


_DEFAULT_LOCAL_MEDIA: LocalMediaLibrary | None = None
_DEFAULT_LOCAL_MEDIA_LOCK = threading.Lock()


def get_default_local_media_library() -> LocalMediaLibrary:
    global _DEFAULT_LOCAL_MEDIA
    with _DEFAULT_LOCAL_MEDIA_LOCK:
        if _DEFAULT_LOCAL_MEDIA is None:
            _DEFAULT_LOCAL_MEDIA = LocalMediaLibrary()
        return _DEFAULT_LOCAL_MEDIA


def _adapter_local_media(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    lib = get_default_local_media_library()
    return lib.search(query, limit=limit)


def _adapter_audius(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Full-length independent music tracks via Audius public API (zero key, direct MP3 stream)."""
    q = urllib.parse.quote(query)
    raw, ctype, _ = fetch_url_bytes(
        f"https://api.audius.co/v1/tracks/search?query={q}&limit={max(limit, 6)}",
        allow_local_test=allow_local_test,
    )
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for item in (payload.get("data") or []):
        if len(cards) >= limit:
            break
        if item.get("is_streamable") is False:
            continue
        tid = str(item.get("id") or "").strip()
        title = clean_ws(str(item.get("title") or ""))[:140]
        user = item.get("user") if isinstance(item.get("user"), dict) else {}
        artist = clean_ws(str(user.get("name") or user.get("handle") or "Audius"))[:56]
        if not tid or not title:
            continue
        dur = max(15, int(item.get("duration") or 180))
        genre = clean_ws(str(item.get("genre") or ""))
        mood = clean_ws(str(item.get("mood") or ""))
        art_obj = item.get("artwork") if isinstance(item.get("artwork"), dict) else {}
        cover_raw = str(art_obj.get("480x480") or art_obj.get("150x150") or "").strip()
        cover = proxy_image_url(cover_raw) if cover_raw else ""
        permalink = str(item.get("permalink") or "").strip()
        link = f"https://audius.co{permalink}" if permalink.startswith("/") else f"https://audius.co/tracks/{tid}"
        stream_raw = f"https://api.audius.co/v1/tracks/{urllib.parse.quote(tid, safe='')}/stream"
        blocks: list[dict] = [{
            "type": "audio",
            "adapterId": "audius",
            "trackId": tid,
            "sourceUrl": link,
            "label": f"{artist} — {title}"[:72],
            "audioUrl": proxy_audio_url(stream_raw),
            "durationSec": dur,
            "startSec": 0,
            "endSec": dur,
        }]
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"{artist} — {title}"})
        desc = clean_ws(str(item.get("description") or ""))[:200]
        body = desc or f"{artist}{f' · {genre}' if genre else ''} ({dur // 60}:{dur % 60:02d})"
        blocks.append({"type": "text", "text": body})
        cid = make_cid(f"audius:{tid}")
        tags, au_terms = extract_content_tags(title, f"{artist} {desc}", "audius.co", existing_tags=[genre, mood], max_tags=5)
        cards.append({
            "id": f"ad-au-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "audius",
            "isLiveAdapter": True,
            "format": "audio",
            "cluster": "Audius",
            "author": artist,
            "initials": (artist[:2] or "AU").upper(),
            "color": "#5d4a8a",
            "coverImage": cover or None,
            "title": title,
            "body": body,
            "meta": f"Audius · {dur // 60}:{dur % 60:02d}{f' · {genre}' if genre else ''}",
            "tags": tags,
            "minutesAgo": 14,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": _adapter_link(link, f"Audius · {artist} — {title}"),
            "signals": {"text": {"terms": au_terms, "era": None}},
        })
    return cards


def _adapter_radio_browser(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Live worldwide independent radio streams via Radio Browser API (NTS, FIP, ByteFM, KEXP, Dublab — zero key)."""
    q_enc = urllib.parse.quote(query)
    stations: list[dict] = []
    # Query by station name first, then supplement by genre/tag if needed
    for param in (f"name={q_enc}", f"tag={q_enc}"):
        if len(stations) >= limit:
            break
        try:
            raw, ctype, _ = fetch_url_bytes(
                f"https://de1.api.radio-browser.info/json/stations/search?{param}&limit={limit}&hidebroken=true&order=votes&reverse=true",
                allow_local_test=allow_local_test,
            )
            arr = json.loads(decode_bytes(raw, ctype))
            if isinstance(arr, list):
                stations.extend(arr)
        except Exception:
            continue
    seen_uuids: set[str] = set()
    cards: list[dict] = []
    for st in stations:
        if len(cards) >= limit:
            break
        uid = str(st.get("stationuuid") or "").strip()
        if not uid or uid in seen_uuids:
            continue
        stream = str(st.get("url_resolved") or st.get("url") or "").strip()
        if not re.match(r"^https?://", stream, re.I) or re.search(r"\.(m3u8?|pls)(\?|$)", stream, re.I):
            continue
        seen_uuids.add(uid)
        name = clean_ws(str(st.get("name") or ""))[:120]
        if not name:
            continue
        country = clean_ws(str(st.get("country") or st.get("countrycode") or ""))[:32]
        codec = clean_ws(str(st.get("codec") or "STREAM")).upper()[:12]
        bitrate = int(st.get("bitrate") or 0)
        homepage = str(st.get("homepage") or "").strip()
        favicon_raw = str(st.get("favicon") or "").strip()
        cover = proxy_image_url(favicon_raw) if favicon_raw and not favicon_raw.lower().endswith(".svg") else ""
        raw_tags = [t.strip() for t in str(st.get("tags") or "").split(",") if t.strip()]
        tags, rb_terms = extract_content_tags(name, " ".join(raw_tags[:6]), "radio-browser.info", existing_tags=raw_tags[:5], max_tags=5)
        blocks: list[dict] = [{
            "type": "audio",
            "adapterId": "radio_browser",
            "trackId": uid,
            "isLiveStream": True,
            "sourceUrl": homepage or stream,
            "label": f"LIVE · {name}"[:72],
            "audioUrl": proxy_audio_url(stream, live=True),
            "durationSec": 0,
            "startSec": 0,
            "endSec": 0,
        }]
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": name})
        meta_bits = ["Live Radio"]
        if country:
            meta_bits.append(country)
        if bitrate:
            meta_bits.append(f"{bitrate}k {codec}")
        elif codec:
            meta_bits.append(codec)
        body = f"Live-Radiostream ({' · '.join(meta_bits[1:]) or 'Webradio'}){f' · Tags: {', '.join(raw_tags[:4])}' if raw_tags else ''}"
        blocks.append({"type": "text", "text": body})
        cid = make_cid(f"radio:{uid}")
        cards.append({
            "id": f"ad-rb-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "radio_browser",
            "isLiveAdapter": True,
            "isLiveStream": True,
            "format": "audio",
            "cluster": "Live Radio",
            "author": country or "Webradio",
            "initials": "FM",
            "color": "#a85232",
            "coverImage": cover or None,
            "title": name,
            "body": body,
            "meta": " · ".join(meta_bits),
            "tags": tags,
            "minutesAgo": 1,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": _adapter_link(homepage, f"Radio · {name}") if homepage else [],
            "signals": {"text": {"terms": tags, "era": None}},
        })
    return cards


def _adapter_mixcloud(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Full-length DJ mixes & radio archive shows via Mixcloud open search API (zero key)."""
    q = urllib.parse.quote(query)
    raw, ctype, _ = fetch_url_bytes(
        f"https://api.mixcloud.com/search/?q={q}&type=cloudcast&limit={limit}",
        allow_local_test=allow_local_test,
    )
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for item in (payload.get("data") or [])[:limit]:
        mkey = str(item.get("key") or "").strip()
        title = clean_ws(str(item.get("name") or ""))[:140]
        user = item.get("user") if isinstance(item.get("user"), dict) else {}
        author = clean_ws(str(user.get("name") or user.get("username") or "Mixcloud"))[:56]
        link = str(item.get("url") or "").strip()
        if not mkey or not title:
            continue
        dur = max(60, int(item.get("audio_length") or 3600))
        pics = item.get("pictures") if isinstance(item.get("pictures"), dict) else {}
        cover_raw = str(pics.get("extra_large") or pics.get("large") or pics.get("medium") or "").strip()
        cover = proxy_image_url(cover_raw) if cover_raw else ""
        m_tags = [str(tg.get("name") or "") for tg in (item.get("tags") or [])[:5] if isinstance(tg, dict)]
        tags, mc_terms = extract_content_tags(title, f"{author} {' '.join(m_tags)}", "mixcloud.com", existing_tags=m_tags[:5], max_tags=5)
        embed_url = f"https://player-widget.mixcloud.com/widget/iframe?hide_cover=1&light=1&feed={urllib.parse.quote(mkey, safe='')}"
        dur_txt = f"{dur // 3600}h {(dur % 3600) // 60:02d}m" if dur >= 3600 else f"{dur // 60}:{dur % 60:02d}"
        blocks: list[dict] = [{
            "type": "video",
            "provider": "mixcloud",
            "videoId": mkey,
            "embedUrl": embed_url,
            "posterUrl": cover,
            "durationSec": dur,
            "aspectRatio": 1.7778,
            "label": f"Mixcloud · {title}"[:72],
        }]
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"{author} — {title}"})
        body = f"{author} · DJ-Set / Radio-Show ({dur_txt}){f' · {', '.join(m_tags[:4])}' if m_tags else ''}"
        blocks.append({"type": "text", "text": body})
        cid = make_cid(f"mixcloud:{mkey}")
        cards.append({
            "id": f"ad-mc-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "mixcloud",
            "isLiveAdapter": True,
            "format": "audio",
            "cluster": "Mixcloud",
            "author": author,
            "initials": "MC",
            "color": "#445a7c",
            "coverImage": cover or None,
            "title": title,
            "body": body,
            "meta": f"Mixcloud · {dur_txt}",
            "tags": tags,
            "minutesAgo": 30,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": _adapter_link(link or f"https://www.mixcloud.com{mkey}", f"Mixcloud · {title}"),
            "signals": {"text": {"terms": tags, "era": None}},
        })
    return cards


def _adapter_cleveland_art(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Timeless Public-Domain (CC0) paintings, sculptures & prints from the Cleveland Museum of Art (zero key)."""
    q = urllib.parse.quote(query)
    raw, ctype, _ = fetch_url_bytes(
        f"https://openaccess-api.clevelandart.org/api/artworks/?q={q}&has_image=1&cc0=1&limit={limit}",
        allow_local_test=allow_local_test,
    )
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for item in (payload.get("data") or [])[:limit]:
        aid = str(item.get("id") or "").strip()
        title = clean_ws(str(item.get("title") or ""))[:140]
        web_img = ((item.get("images") or {}).get("web") or {})
        img_raw = str(web_img.get("url") or "").strip()
        if not aid or not title or not img_raw:
            continue
        img_u = proxy_image_url(img_raw)
        if not img_u:
            continue
        ar = _clamp_aspect_ratio(web_img.get("width"), web_img.get("height"), 1.0)
        creators = [clean_ws(str(c.get("description") or "")) for c in (item.get("creators") or []) if isinstance(c, dict) and c.get("description")]
        artist = (creators[0].split("(")[0].strip() if creators else "") or clean_ws(str(item.get("culture") or "Cleveland Museum"))[:52]
        date_s = clean_ws(str(item.get("creation_date") or ""))[:32]
        ym = re.search(r"\b(1[4-9]\d\d|20\d\d)\b", date_s)
        era = int(ym.group(1)) if ym else None
        tech = clean_ws(str(item.get("technique") or item.get("type") or ""))[:90]
        desc = clean_ws(str(item.get("wall_description") or item.get("fun_fact") or ""))[:220]
        body = desc or " · ".join(x for x in (artist, date_s, tech, "CC0 Public Domain") if x)
        link = str(item.get("url") or f"https://www.clevelandart.org/art/{aid}").strip()
        cid = make_cid(f"cma:{aid}")
        art_hints = ["kunst", str(item.get("type") or ""), str(item.get("department") or ""), str(item.get("culture") or "")]
        tags, cma_terms = extract_content_tags(title, body, "clevelandart.org", existing_tags=art_hints, max_tags=5)
        cards.append({
            "id": f"ad-cma-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "cleveland_art",
            "isLiveAdapter": True,
            "format": "image",
            "aspectRatio": ar,
            "coverImage": img_u,
            "cluster": "Cleveland Museum CC0",
            "author": artist[:48],
            "initials": "CM",
            "color": "#7b5e3b",
            "title": title,
            "body": body,
            "meta": f"Cleveland CC0{f' · {date_s}' if date_s else ''}",
            "tags": tags,
            "minutesAgo": 60,
            "visibility": "public",
            "blocks": [
                {"type": "image", "imageUrl": img_u, "aspectRatio": ar, "caption": f"{artist} — {title} ({date_s or 'CC0'})"},
                {"type": "text", "text": body},
            ],
            "outgoingLinks": _adapter_link(link, f"Cleveland Museum · {title}"),
            "signals": {"text": {"terms": cma_terms, "era": era}},
        })
    return cards


def _adapter_nasa(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Timeless Public-Domain space, Earth & science photography from NASA Image Library (zero key)."""
    q = urllib.parse.quote(query)
    raw, ctype, _ = fetch_url_bytes(
        f"https://images-api.nasa.gov/search?q={q}&media_type=image&page_size={limit}",
        allow_local_test=allow_local_test,
    )
    payload = json.loads(decode_bytes(raw, ctype))
    items = ((payload.get("collection") or {}).get("items") or [])[:limit]
    cards: list[dict] = []
    for it in items:
        data_arr = it.get("data") or []
        links_arr = it.get("links") or []
        if not data_arr or not links_arr:
            continue
        d = data_arr[0] if isinstance(data_arr[0], dict) else {}
        lnk = links_arr[0] if isinstance(links_arr[0], dict) else {}
        nid = str(d.get("nasa_id") or "").strip()
        title = clean_ws(str(d.get("title") or nid))[:140]
        img_raw = str(lnk.get("href") or "").strip()
        if not nid or not img_raw:
            continue
        img_u = proxy_image_url(img_raw)
        if not img_u:
            continue
        center = clean_ws(str(d.get("center") or "NASA"))[:32]
        date_c = str(d.get("date_created") or "")[:10]
        ym = re.search(r"\b(19\d\d|20\d\d)\b", date_c)
        era = int(ym.group(1)) if ym else None
        desc = clean_ws(strip_html_tags(str(d.get("description") or "")))[:220] or f"NASA Public-Domain Archiv ({center})"
        kws = [str(k) for k in (d.get("keywords") or []) if k and not re.match(r"^[A-Z]{2,5}[_-]\d", str(k))]
        tags, ns_terms = extract_content_tags(title, desc, "nasa.gov", existing_tags=[*kws[:5], "raumfahrt"], max_tags=5)
        page_url = f"https://images.nasa.gov/details/{urllib.parse.quote(nid, safe='')}"
        cid = make_cid(f"nasa:{nid}")
        cards.append({
            "id": f"ad-ns-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "nasa",
            "isLiveAdapter": True,
            "format": "image",
            "aspectRatio": 1.3333,
            "coverImage": img_u,
            "cluster": "NASA Archiv",
            "author": f"NASA · {center}",
            "initials": "NA",
            "color": "#2f4a6b",
            "title": title,
            "body": desc,
            "meta": f"NASA Public Domain{f' · {era}' if era else ''}",
            "tags": tags,
            "minutesAgo": 45,
            "visibility": "public",
            "blocks": [
                {"type": "image", "imageUrl": img_u, "aspectRatio": 1.3333, "caption": f"{title}{f' ({date_c})' if date_c else ''}"},
                {"type": "text", "text": desc},
            ],
            "outgoingLinks": _adapter_link(page_url, f"NASA · {title}"),
            "signals": {"text": {"terms": ns_terms, "era": era}},
        })
    return cards


def _adapter_archive_audio(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    clean_q = clean_ws(query)
    has_bool = bool(re.search(r'\b(AND|OR|NOT)\b|[:"]', clean_q))
    terms = [re.sub(r"[^a-zA-Z0-9äöüßÄÖÜ_-]+", "", w) for w in clean_q.split()]
    terms = [t for t in terms if len(t) >= 2]

    def _run_ia_query(q_expr: str, sort_downloads: bool) -> list[dict]:
        params = {
            "q": q_expr,
            "fl[]": ["identifier", "title", "creator", "year", "description", "subject", "format"],
            "rows": str(limit),
            "page": "1",
            "output": "json",
        }
        if sort_downloads:
            params["sort[]"] = "downloads desc"
        qs = urllib.parse.urlencode(params, doseq=True)
        raw, ctype, _ = fetch_url_bytes(f"https://archive.org/advancedsearch.php?{qs}", allow_local_test=allow_local_test)
        payload = json.loads(decode_bytes(raw, ctype))
        return ((payload.get("response") or {}).get("docs") or [])[:limit]

    docs: list[dict] = []
    if not has_bool and len(terms) >= 2:
        # Strict AND + relevance sort prevents multi-word music queries (e.g. "fly anakin") from pulling unrelated high-download SEO uploads!
        docs = _run_ia_query(f"({' AND '.join(terms)}) AND mediatype:(audio)", sort_downloads=False)
    if not docs:
        docs = _run_ia_query(f"({clean_q}) AND mediatype:(audio)", sort_downloads=True)
    cards: list[dict] = []
    for d in docs:
        ident = str(d.get("identifier") or "").strip()
        title = clean_ws(str(d.get("title") or ident))
        if not ident or not title:
            continue
        creator_raw = d.get("creator")
        author = clean_ws(creator_raw[0] if isinstance(creator_raw, list) and creator_raw else str(creator_raw or "Internet Archive"))
        year_raw = str(d.get("year") or "").strip()
        ym = re.search(r"\b(1[89]\d\d|20[0-2]\d)\b", year_raw)
        era = int(ym.group(1)) if ym else None
        desc_raw = d.get("description")
        desc = clean_ws(strip_html_tags(desc_raw[0] if isinstance(desc_raw, list) and desc_raw else str(desc_raw or "")))[:220]
        subj = d.get("subject")
        subj_list = subj if isinstance(subj, list) else ([subj] if isinstance(subj, str) else [])
        raw_fmts = d.get("format")
        fmt_list = [str(f).strip().lower() for f in (raw_fmts if isinstance(raw_fmts, list) else ([raw_fmts] if raw_fmts else []))]
        # Block D: Skip Archive.org's ugly auto-generated spectrogram/waveform thumbnails unless real JPEG/Item Image cover art exists!
        has_real_cover = any(f in ("jpeg", "jpeg thumb", "item image") for f in fmt_list)
        is_lossless = any(f in ("flac", "24bit flac", "wave", "apple lossless", "aiff") for f in fmt_list)
        tags, ia_terms = extract_content_tags(title, desc, "archive.org", existing_tags=[str(s) for s in subj_list[:5]], max_tags=4 if is_lossless else 5)
        if is_lossless and "lossless" not in tags:
            tags.append("lossless")
        cover = proxy_image_url(f"https://archive.org/services/img/{urllib.parse.quote(ident, safe='')}") if has_real_cover else ""
        item_url = f"https://archive.org/details/{urllib.parse.quote(ident, safe='')}"
        cid = make_cid(f"ia-audio:{ident}")
        blocks = [
            {
                "type": "audio",
                "label": title[:54],
                "archiveIdentifier": ident,
                "durationSec": 0,
                "startSec": 0,
                "endSec": 0,
            },
        ]
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"archive.org · {ident}"})
        if desc:
            blocks.append({"type": "text", "text": desc})
        cards.append({
            "id": f"ad-ia-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "archive",
            "adapterId": "archive_audio",
            "isLiveAdapter": True,
            "isArchiveHarvest": True,
            "archiveIdentifier": ident,
            "format": "audio",
            **({"audioQuality": "lossless"} if is_lossless else {}),
            **({"coverImage": cover} if cover else {}),
            "cluster": "Internet Archive",
            "author": author[:48],
            "initials": "IA",
            "color": "#3d6b7d",
            "title": title[:140],
            "body": desc or f"{author}{f' ({era})' if era else ''} · Freier Audio-Stream auf archive.org",
            "meta": f"Archive Audio{' · Lossless' if is_lossless else ''}{f' · {era}' if era else ''}",
            "tags": tags[:5],
            "minutesAgo": 25,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": _adapter_link(item_url, f"archive.org/{ident}"),
            "signals": {"text": {"terms": ia_terms, "era": era}},
        })
    return cards


def _adapter_musicbrainz(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    q = urllib.parse.quote(query)
    raw, ctype, _ = fetch_url_bytes(
        f"https://musicbrainz.org/ws/2/release/?query={q}&limit={limit}&fmt=json",
        allow_local_test=allow_local_test,
        extra_headers={"Accept": "application/json"},
    )
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for rel in (payload.get("releases") or [])[:limit]:
        mbid = str(rel.get("id") or "").strip()
        title = clean_ws(str(rel.get("title") or ""))
        if not mbid or not title:
            continue
        credits = rel.get("artist-credit") or []
        artist = clean_ws(" ".join(str(c.get("name") or "") for c in credits if isinstance(c, dict))) or "Unbekannt"
        date_str = str(rel.get("date") or "")
        ym = re.search(r"\b(1[89]\d\d|20[0-2]\d)\b", date_str)
        era = int(ym.group(1)) if ym else None
        labels = [clean_ws(str((li.get("label") or {}).get("name") or "")) for li in (rel.get("label-info") or []) if isinstance(li, dict)]
        labels = [l for l in labels if l]
        country = str(rel.get("country") or "").strip()
        rel_tags = [str(tg.get("name") or "") for tg in (rel.get("tags") or []) if isinstance(tg, dict) and tg.get("name")]
        body_parts = [artist]
        if labels:
            body_parts.append(labels[0])
        if era:
            body_parts.append(str(era))
        if country:
            body_parts.append(country)
        body = " · ".join(body_parts)
        tags, mb_terms = extract_content_tags(title, body, "musicbrainz.org", existing_tags=rel_tags[:5], max_tags=5)
        url = f"https://musicbrainz.org/release/{mbid}"
        cid = make_cid(f"mb:{mbid}")
        cards.append({
            "id": f"ad-mb-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "musicbrainz",
            "isLiveAdapter": True,
            "canLookupAudio": True,
            "cluster": "MusicBrainz",
            "author": artist[:48],
            "initials": "MB",
            "color": "#8e5ea2",
            "title": title[:140],
            "body": body,
            "meta": f"MusicBrainz{f' · {era}' if era else ''}",
            "tags": tags,
            "minutesAgo": 30,
            "visibility": "public",
            "blocks": [{"type": "text", "text": body}],
            "outgoingLinks": _adapter_link(url, f"MusicBrainz · {title}"),
            "signals": {"text": {"terms": tags, "era": era}},
        })
    return cards


def _adapter_discogs(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    token = str((keys or {}).get("discogs") or "").strip()
    if not token:
        raise ValueError("Discogs Personal Token fehlt (in Quellen -> Optionale API-Keys eintragen)")
    qs = urllib.parse.urlencode({"q": query, "type": "release", "per_page": str(limit)})
    raw, ctype, _ = fetch_url_bytes(
        f"https://api.discogs.com/database/search?{qs}",
        allow_local_test=allow_local_test,
        extra_headers={"Authorization": f"Discogs token={token}", "Accept": "application/json"},
    )
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for item in (payload.get("results") or [])[:limit]:
        did = str(item.get("id") or "")
        title = clean_ws(str(item.get("title") or ""))
        if not title:
            continue
        parts = [p.strip() for p in title.split(" - ", 1)]
        author = parts[0] if len(parts) == 2 else "Discogs"
        rel_title = parts[1] if len(parts) == 2 else title
        year_raw = str(item.get("year") or "")
        era = int(year_raw) if year_raw.isdigit() else None
        labels = [clean_ws(str(x)) for x in (item.get("label") or [])[:2]]
        styles = [clean_ws(str(x)) for x in ((item.get("style") or []) + (item.get("genre") or []))[:4]]
        cover = proxy_image_url(str(item.get("cover_image") or item.get("thumb") or ""))
        uri = str(item.get("uri") or "").strip()
        full_url = urllib.parse.urljoin("https://www.discogs.com", uri) if uri else ""
        tags, dg_terms = extract_content_tags(rel_title, f"{author} {' '.join(styles)}", "discogs.com", existing_tags=styles, max_tags=5)
        body_bits = []
        if labels:
            body_bits.append(labels[0])
        if era:
            body_bits.append(str(era))
        if styles:
            body_bits.append(" / ".join(styles[:3]))
        body = " · ".join(body_bits) or author
        blocks: list[dict] = []
        if cover and "spacer.gif" not in cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"Discogs · {title}"})
        blocks.append({"type": "text", "text": body})
        cid = make_cid(f"discogs:{did}:{title}")
        cards.append({
            "id": f"ad-dg-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "discogs",
            "isLiveAdapter": True,
            "canLookupAudio": True,
            "cluster": "Discogs",
            "author": author[:48],
            "initials": "DG",
            "color": "#b4783c",
            "title": rel_title[:140],
            "body": body,
            "meta": f"Discogs{f' · {era}' if era else ''}",
            "tags": tags,
            "minutesAgo": 20,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": _adapter_link(full_url, f"Discogs · {title}"),
            "signals": {"text": {"terms": tags, "era": era}},
        })
    return cards


def _adapter_freesound(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    api_key = str((keys or {}).get("freesound") or "").strip()
    if not api_key:
        raise ValueError("Freesound API-Key fehlt (in Quellen -> Optionale API-Keys eintragen)")
    qs = urllib.parse.urlencode({
        "query": query,
        "page_size": str(limit),
        "fields": "id,name,username,tags,duration,description,previews,url",
    })
    raw, ctype, _ = fetch_url_bytes(
        f"https://freesound.org/apiv2/search/text/?{qs}",
        allow_local_test=allow_local_test,
        extra_headers={"Authorization": f"Token {api_key}", "Accept": "application/json"},
    )
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for item in (payload.get("results") or [])[:limit]:
        fid = str(item.get("id") or "")
        title = clean_ws(str(item.get("name") or ""))
        if not title:
            continue
        author = clean_ws(str(item.get("username") or "Freesound"))
        dur = max(1, int(round(float(item.get("duration") or 12))))
        previews = item.get("previews") or {}
        prev_url = str(previews.get("preview-hq-mp3") or previews.get("preview-lq-mp3") or "").strip()
        desc = clean_ws(strip_html_tags(str(item.get("description") or "")))[:200]
        fs_raw_tags = [str(x) for x in (item.get("tags") or [])[:5] if x]
        tags, fs_terms = extract_content_tags(title, desc, "freesound.org", existing_tags=fs_raw_tags, max_tags=5)
        blocks: list[dict] = []
        if prev_url:
            blocks.append({
                "type": "audio",
                "label": title[:54],
                "audioUrl": proxy_audio_url(prev_url),
                "durationSec": min(dur, 120),
                "startSec": 0,
                "endSec": min(dur, 120),
            })
        blocks.append({"type": "text", "text": desc or f"{author} · {dur}s Sample auf Freesound"})
        cid = make_cid(f"freesound:{fid}")
        cards.append({
            "id": f"ad-fs-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "freesound",
            "isLiveAdapter": True,
            "cluster": "Freesound",
            "author": author[:42],
            "initials": "FS",
            "color": "#2f855a",
            "title": title[:140],
            "body": desc or f"{author} · {dur}s",
            "meta": f"Freesound · {dur}s",
            "tags": tags[:5],
            "minutesAgo": 18,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": _adapter_link(str(item.get("url") or ""), f"Freesound · {title}"),
            "signals": {"text": {"terms": tags, "era": None}},
        })
    return cards


_BOOK_TEXT_CACHE: dict[str, tuple[float, str, str]] = {}


def _parse_book_chunk_to_blocks(raw_text: str, offset: int = 0, chunk_chars: int = 32000) -> tuple[list[dict], int, int]:
    """Reflow plain-text / DjVu OCR book into clean paragraphs + **Heading** chapter blocks for Reader-TOC."""
    txt = str(raw_text or "").replace("\r\n", "\n").replace("\r", "\n")
    total = len(txt)
    if total == 0:
        return [], 0, 0
    start = max(0, min(int(offset or 0), total))
    end = min(total, start + max(4000, min(int(chunk_chars or 32000), 60000)))
    if end < total:
        # Advance cleanly to next paragraph break so we never cut mid-sentence
        nxt_break = txt.find("\n\n", end)
        if nxt_break != -1 and nxt_break - end <= 1800:
            end = nxt_break + 2
    seg = txt[start:end]
    raw_paras = re.split(r"\n{2,}", seg)
    blocks: list[dict] = []
    chap_re = re.compile(
        r"^(?:(?:CHAPTER|KAPITEL|PART|TEIL|BOOK|BUCH|ACT|AKT|SECTION|ABSCHNITT)\s+[IVXLCDM0-9A-Za-z.\-: ]{1,48}|[IVXLCDM]{1,6}\.?)$",
        re.I,
    )
    for rp in raw_paras:
        lines = [ln.strip() for ln in rp.split("\n") if ln.strip()]
        if not lines:
            continue
        joined = re.sub(r"-\s+", "", " ".join(lines))
        joined = clean_ws(joined)
        if len(joined) < 2:
            continue
        # Skip pure page numbers or OCR artifacts
        if re.fullmatch(r"[\d\s.\-–—|]+", joined):
            continue
        alpha_chars = sum(1 for ch in joined if ch.isalpha())
        is_clean_allcaps = (
            len(lines) == 1
            and 4 <= len(joined) <= 84
            and joined.isupper()
            and alpha_chars >= 4
            and alpha_chars / max(1, len(joined.replace(" ", ""))) >= 0.72
            and not re.search(r"[\\^~|<>{}\[\]=]", joined)
        )
        is_heading = len(joined) <= 96 and (bool(chap_re.match(joined)) or is_clean_allcaps)
        if is_heading:
            blocks.append({"type": "text", "text": f"**{joined[:120]}**"})
        elif len(joined) >= 18:
            blocks.append({"type": "text", "text": joined[:2400]})
    return blocks, end, total


def _download_ia_book_text(ident: str, *, allow_local_test: bool = False) -> tuple[str, str]:
    meta_raw, meta_ct, _ = fetch_url_bytes(
        f"https://archive.org/metadata/{urllib.parse.quote(ident, safe='')}/files",
        allow_local_test=allow_local_test,
    )
    meta_json = json.loads(decode_bytes(meta_raw, meta_ct))
    files = meta_json.get("result") if isinstance(meta_json, dict) else []
    cand_files = [
        str(f.get("name") or "")
        for f in (files or [])
        if isinstance(f, dict)
        and str(f.get("name") or "").lower().endswith(("_djvu.txt", ".txt"))
        and not str(f.get("name") or "").lower().endswith(("_meta.txt", "_files.txt", "_scandata.txt"))
    ]
    cand_files.sort(key=lambda n: (0 if n.lower().endswith("_djvu.txt") else 1, len(n)))
    if not cand_files:
        raise ValueError("Kein freier Volltext für dieses Buch auf archive.org verfügbar")
    fname = cand_files[0]
    dl_url = f"https://archive.org/download/{urllib.parse.quote(ident, safe='')}/{urllib.parse.quote(fname, safe='/')}"
    txt_raw, txt_ct, _ = fetch_url_bytes(dl_url, allow_local_test=allow_local_test, max_bytes=4_000_000)
    return fname, decode_bytes(txt_raw, txt_ct)


def fetch_readable_book_chunk(ia_id: str, offset: int = 0, *, title_hint: str = "", allow_local_test: bool = False) -> dict:
    """Fetch public-domain book full-text from Internet Archive into clean Reader blocks (with TOC headings)."""
    ident = str(ia_id or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{2,120}", ident):
        raise ValueError("Ungültige Buch-ID")
    now = time.time()
    cached = _BOOK_TEXT_CACHE.get(ident)
    resolved_ia = ident
    if cached and now - cached[0] < 3600:
        _, fname, full_txt, resolved_ia = cached
    else:
        fname = ""
        full_txt = ""
        last_err: Exception | None = None
        try:
            fname, full_txt = _download_ia_book_text(ident, allow_local_test=allow_local_test)
        except Exception as exc:
            last_err = exc
        # Fallback: if OpenLibrary's primary IA scan is lend-only (401/403), look up an open public-domain text copy on archive.org!
        if not full_txt and title_hint:
            clean_t = re.sub(r'["()]+', " ", clean_ws(title_hint))[:90]
            if clean_t:
                qs = urllib.parse.urlencode({
                    "q": f'title:({clean_t}) AND mediatype:(texts) AND NOT collection:(inlibrary OR printdisabled)',
                    "fl[]": ["identifier", "format"],
                    "sort[]": "downloads desc",
                    "rows": "5",
                    "output": "json",
                }, doseq=True)
                try:
                    sr_raw, sr_ct, _ = fetch_url_bytes(f"https://archive.org/advancedsearch.php?{qs}", allow_local_test=allow_local_test)
                    sr_docs = ((json.loads(decode_bytes(sr_raw, sr_ct)).get("response") or {}).get("docs") or [])
                    for d in sr_docs:
                        cand_id = str(d.get("identifier") or "").strip()
                        fmts = [str(f).lower() for f in (d.get("format") or [])]
                        if not cand_id or not any("txt" in f for f in fmts):
                            continue
                        try:
                            fname, full_txt = _download_ia_book_text(cand_id, allow_local_test=allow_local_test)
                            resolved_ia = cand_id
                            break
                        except Exception as exc2:
                            last_err = exc2
                except Exception as exc3:
                    last_err = exc3
        if not full_txt:
            raise last_err or ValueError("Kein freier Volltext verfügbar")
        if len(_BOOK_TEXT_CACHE) >= 8:
            oldest_k = min(_BOOK_TEXT_CACHE.items(), key=lambda kv: kv[1][0])[0]
            _BOOK_TEXT_CACHE.pop(oldest_k, None)
        _BOOK_TEXT_CACHE[ident] = (now, fname, full_txt, resolved_ia)
    blocks, next_off, total = _parse_book_chunk_to_blocks(full_txt, offset=offset)
    return {
        "ok": True,
        "ia": resolved_ia,
        "file": fname,
        "blocks": blocks,
        "offset": max(0, int(offset or 0)),
        "nextOffset": next_off,
        "totalChars": total,
        "hasMore": next_off < total,
        "sourceUrl": f"https://archive.org/details/{urllib.parse.quote(resolved_ia, safe='')}",
    }


def _adapter_openlibrary(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    qs = urllib.parse.urlencode({
        "q": query,
        "limit": str(limit),
        "fields": "key,title,author_name,first_publish_year,cover_i,subject,ia,public_scan_b,ebook_access",
    })
    raw, ctype, _ = fetch_url_bytes(f"https://openlibrary.org/search.json?{qs}", allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for doc in (payload.get("docs") or [])[:limit]:
        key = str(doc.get("key") or "").strip()
        title = clean_ws(str(doc.get("title") or ""))
        if not title:
            continue
        authors = [clean_ws(str(a)) for a in (doc.get("author_name") or [])[:2]]
        author = ", ".join(authors) or "OpenLibrary"
        era = int(doc["first_publish_year"]) if str(doc.get("first_publish_year") or "").isdigit() else None
        cover_id = doc.get("cover_i")
        cover = proxy_image_url(f"https://covers.openlibrary.org/b/id/{cover_id}-M.jpg") if cover_id else ""
        subjs = [
            clean_ws(str(s)) for s in (doc.get("subject") or [])[:8]
            if not re.search(r"(?:accessible\s+book|protected\s+daisy|in\s+library|lending\s+library|overdrive|internet\s+archive|large\s+type)", str(s or ""), re.I)
        ][:5]
        ia_list = [str(x).strip() for x in (doc.get("ia") or []) if str(x).strip()]
        # Prefer non-lend-only open Archive scans (avoid *0000* lend-only scans when an open scan exists!)
        ia_list.sort(key=lambda x: (1 if "0000" in x else 0, len(x)))
        ebook_access = str(doc.get("ebook_access") or "").strip().lower()
        is_readable = bool((doc.get("public_scan_b") or ebook_access == "public") and ia_list)
        ia_id = ia_list[0] if is_readable else ""
        body = f"{author}{f' · {era}' if era else ''}{f' · ' + ', '.join(subjs[:3]) if subjs else ''}"
        tags, ol_terms = extract_content_tags(title, body, "openlibrary.org", existing_tags=subjs, max_tags=5)
        blocks: list[dict] = []
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"Buchcover · {title}"})
        blocks.append({"type": "text", "text": body})
        url = f"https://openlibrary.org{key}" if key.startswith("/") else ""
        links = _adapter_link(url, f"OpenLibrary · {title}")
        if ia_id:
            links.append({
                "id": f"lnk-ia-{make_cid(ia_id).split(':')[1]}",
                "label": f"Volltext · archive.org/{ia_id}",
                "url": f"https://archive.org/details/{urllib.parse.quote(ia_id, safe='')}",
                "status": "ok",
            })
        cid = make_cid(f"ol:{key}:{title}")
        cards.append({
            "id": f"ad-ol-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "openlibrary",
            "isLiveAdapter": True,
            "format": "text",
            **({"archiveBookId": ia_id, "isReadableBook": True} if is_readable else {}),
            **({"coverImage": cover} if cover else {}),
            "cluster": "OpenLibrary",
            "author": author[:48],
            "initials": "OL",
            "color": "#7b5e3b",
            "title": title[:140],
            "body": body,
            "meta": f"Buch · {'Volltext' if is_readable else 'Katalog'}{f' · {era}' if era else ''}",
            "tags": tags,
            "minutesAgo": 40,
            "visibility": "public",
            "blocks": blocks,
            "outgoingLinks": links,
            "signals": {"text": {"terms": ol_terms, "era": era}},
        })
    return cards


def _adapter_arxiv(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    cards: list[dict] = []
    try:
        qs = urllib.parse.urlencode({"search_query": f"all:{query}", "start": "0", "max_results": str(limit)})
        raw, ctype, _ = fetch_url_bytes(f"https://export.arxiv.org/api/query?{qs}", allow_local_test=allow_local_test)
        root = ET.fromstring(decode_bytes(raw, ctype).strip())
        for entry in root:
            if _strip_ns(entry.tag) != "entry":
                continue
            title = clean_ws(_child_text(entry, "title"))
            summary = clean_ws(_child_text(entry, "summary"))
            entry_id = clean_ws(_child_text(entry, "id"))
            published = clean_ws(_child_text(entry, "published"))
            ym = re.search(r"\b(19\d\d|20[0-2]\d)\b", published)
            era = int(ym.group(1)) if ym else None
            authors = []
            cat_tags = []
            for ch in entry:
                stag = _strip_ns(ch.tag)
                if stag == "author":
                    nm = clean_ws(_child_text(ch, "name"))
                    if nm:
                        authors.append(nm)
                elif stag in ("category", "primary_category"):
                    ct = _arxiv_cat_to_tag(ch.attrib.get("term", ""))
                    if ct and ct not in cat_tags:
                        cat_tags.append(ct)
            author = ", ".join(authors[:2]) + (" et al." if len(authors) > 2 else "") if authors else "arXiv"
            if not title:
                continue
            cid = make_cid(f"arxiv:{entry_id or title}")
            out_links = _adapter_link(entry_id, f"arXiv · {title}")
            # v84: Attach official arXiv HTML full-paper URL so users can read papers + figures right inside Feed!
            m_axid = re.search(r"arxiv\.org/abs/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)", entry_id or "", re.I)
            if m_axid:
                html_paper_url = f"https://arxiv.org/html/{m_axid.group(1)}"
                out_links = _adapter_link(html_paper_url, f"Volltext HTML · arXiv {m_axid.group(1)}") + out_links
            ax_tags, ax_terms = extract_content_tags(title, summary, "arxiv.org", existing_tags=cat_tags, max_tags=5)
            cards.append({
                "id": f"ad-ax-{cid.split(':')[1]}",
                "cid": cid,
                "pool": "adapter",
                "adapterId": "arxiv",
                "isLiveAdapter": True,
                "format": "paper",
                "cluster": "arXiv",
                "author": author[:48],
                "initials": "AX",
                "color": "#554b8a",
                "title": title[:140],
                "body": summary[:230],
                "meta": f"arXiv Paper{f' · {era}' if era else ''}",
                "tags": ax_tags,
                "minutesAgo": 35,
                "visibility": "public",
                "blocks": [{"type": "text", "text": summary[:1200] or title}],
                "outgoingLinks": out_links,
                "signals": {"text": {"terms": ax_terms, "era": era}},
            })
            if len(cards) >= limit:
                break
    except Exception:
        pass
    # Fast zero-key Crossref fallback whenever export.arxiv.org throttles or times out!
    if not cards:
        cr_qs = urllib.parse.urlencode({"query": query, "rows": str(limit)})
        raw, ctype, _ = fetch_url_bytes(f"https://api.crossref.org/works?{cr_qs}", allow_local_test=allow_local_test)
        payload = json.loads(decode_bytes(raw, ctype))
        for it in ((payload.get("message") or {}).get("items") or [])[:limit]:
            if not isinstance(it, dict):
                continue
            titles = it.get("title") or []
            title = clean_ws(str(titles[0] if titles else ""))[:140]
            url = str(it.get("URL") or "").strip()
            if not title or not url:
                continue
            auths = []
            for a in (it.get("author") or [])[:2]:
                if isinstance(a, dict):
                    nm = clean_ws(f"{a.get('given', '')} {a.get('family', '')}")
                    if nm:
                        auths.append(nm)
            author = ", ".join(auths) or clean_ws(str(it.get("publisher") or "Crossref"))[:48]
            abstract = clean_ws(strip_html_tags(str(it.get("abstract") or "")))[:1000]
            pub_parts = ((it.get("issued") or {}).get("date-parts") or [[]])[0]
            era = int(pub_parts[0]) if pub_parts and str(pub_parts[0]).isdigit() else None
            cr_subjs = [clean_ws(str(s)) for s in (it.get("subject") or [])[:4] if s]
            cr_tags, cr_terms = extract_content_tags(title, abstract, "crossref.org", existing_tags=cr_subjs, max_tags=5)
            cid = make_cid(f"crossref:{url}")
            cards.append({
                "id": f"ad-ax-{cid.split(':')[1]}",
                "cid": cid,
                "pool": "adapter",
                "adapterId": "arxiv",
                "isLiveAdapter": True,
                "format": "paper",
                "cluster": "Forschung",
                "author": author[:48],
                "initials": "AX",
                "color": "#554b8a",
                "title": title,
                "body": (abstract[:230] if abstract else f"{author} · {it.get('publisher') or 'Paper'}"),
                "meta": f"Paper{f' · {era}' if era else ''}",
                "tags": cr_tags,
                "minutesAgo": 35,
                "visibility": "public",
                "blocks": [{"type": "text", "text": abstract or f"{title} — {author}"}],
                "outgoingLinks": _adapter_link(url, f"Paper · {title}"),
                "signals": {"text": {"terms": cr_terms, "era": era}},
            })
    return cards


def _adapter_bandcamp(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Bandcamp public catalog search via official JSON autocomplete (with legacy HTML fallback)."""
    cards: list[dict] = []
    seen_urls: set[str] = set()
    # 1. Primary path: Bandcamp public fuzzysearch JSON API (zero HTML bot interstitials!)
    try:
        qs_j = urllib.parse.urlencode({"q": query, "param_with_locations": "true"})
        raw_j, ctype_j, _ = fetch_url_bytes(
            f"https://bandcamp.com/api/fuzzysearch/2/app_autocomplete?{qs_j}",
            allow_local_test=allow_local_test,
        )
        jdata = json.loads(decode_bytes(raw_j, ctype_j))
        rows = jdata.get("results") if isinstance(jdata, dict) else []
        # Prefer albums ('a') and tracks ('t') over generic artist/label profiles ('b')
        rows_sorted = sorted(
            [r for r in (rows or []) if isinstance(r, dict)],
            key=lambda r: 0 if r.get("type") == "a" else (1 if r.get("type") == "t" else 2),
        )
        for it in rows_sorted:
            if len(cards) >= limit:
                break
            raw_u = str(it.get("url") or "").strip()
            # Bandcamp fuzzysearch occasionally doubles the origin prefix ('https://x.bandcamp.comhttps://x.bandcamp.com/album/...')
            item_url = re.sub(r"^https?://[^/]+(?=https?://)", "", raw_u).split("?", 1)[0].strip()
            title = clean_ws(str(it.get("name") or ""))[:140]
            if not title or not re.match(r"^https?://", item_url, re.I) or item_url in seen_urls:
                continue
            seen_urls.add(item_url)
            artist = clean_ws(str(it.get("band_name") or it.get("name") or "Bandcamp"))[:54]
            art_id = it.get("art_id")
            img_id = it.get("img_id")
            direct_img = str(it.get("img") or "").strip()
            if direct_img.startswith("//"):
                direct_img = "https:" + direct_img
            cover_raw = (
                f"https://f4.bcbits.com/img/a{art_id}_10.jpg" if art_id
                else (
                    direct_img
                    if re.match(r"^https?://", direct_img, re.I)
                    else (f"https://f4.bcbits.com/img/{str(img_id).zfill(10)}_10.jpg" if img_id else "")
                )
            )
            cover = proxy_image_url(cover_raw) if cover_raw else ""
            raw_tag_list = it.get("tag_names") if isinstance(it.get("tag_names"), list) else []
            tags, bc_terms = extract_content_tags(title, f"{artist} {' '.join(str(t) for t in raw_tag_list[:6])}", "bandcamp.com", existing_tags=[str(t) for t in raw_tag_list[:6] if t], max_tags=5)
            loc = clean_ws(str(it.get("location") or ""))[:40]
            bc_type = str(it.get("type") or "").strip().lower()
            bc_id = str(it.get("id") or "").strip()
            bc_band_id = str(it.get("band_id") or "").strip()
            is_playable_release = bc_type in ("a", "t")
            bc_embed = (
                f"https://bandcamp.com/EmbeddedPlayer/{'album' if bc_type == 'a' else 'track'}={bc_id}/size=large/bgcol=ffffff/linkcol=181816/tracklist=false/artwork=small/transparent=true/"
                if is_playable_release and bc_id.isdigit()
                else ""
            )
            cid = make_cid(f"bandcamp:{item_url}")
            blocks: list[dict] = []
            if is_playable_release:
                blocks.append(
                    {
                        "type": "audio",
                        "label": f"{artist} — {title}"[:64],
                        "audioUrl": None,
                        **({"audioEmbedUrl": bc_embed, "audioProvider": "bandcamp"} if bc_embed else {}),
                        **({"bandcampBandId": bc_band_id} if bc_band_id.isdigit() else {}),
                        **({"bandcampTralbumId": bc_id, "bandcampTralbumType": bc_type} if bc_id.isdigit() else {}),
                        "adapterId": "bandcamp",
                        "sourceUrl": item_url,
                        "durationSec": 0,
                        "startSec": 0,
                        "endSec": 0,
                    }
                )
            if cover:
                blocks.append({"type": "image", "imageUrl": cover, "caption": f"Bandcamp · {artist}"})
            sub_desc = " · ".join(x for x in [artist, loc, ", ".join(str(t) for t in raw_tag_list[:4])] if x) or (
                "Bandcamp Release" if is_playable_release else "Bandcamp Artist / Label"
            )
            blocks.append({"type": "text", "text": sub_desc})
            cards.append({
                "id": f"ad-bc-{cid.split(':')[1]}",
                "cid": cid,
                "pool": "adapter",
                "adapterId": "bandcamp",
                "isLiveAdapter": True,
                "format": "audio" if is_playable_release else ("image" if cover else "text"),
                "cluster": "Bandcamp",
                "author": artist,
                "initials": "BC",
                "color": "#2b7a68",
                "title": title,
                "body": sub_desc[:180],
                "meta": (
                    f"Bandcamp{f' · {loc}' if loc else ''}"
                    if is_playable_release
                    else f"Bandcamp · Profil{f' · {loc}' if loc else ''}"
                ),
                "tags": tags,
                "minutesAgo": 12,
                "visibility": "public",
                "coverImage": cover or None,
                "blocks": blocks,
                "outgoingLinks": _adapter_link(item_url, f"Bandcamp · {title}"),
                "signals": {"text": {"terms": tags, "era": None}},
            })
    except Exception:
        pass
    if cards:
        return cards

    # 2. Legacy HTML search fallback (keeps offline fixture tests compatible)
    qs = urllib.parse.urlencode({"q": query, "item_type": "a"})
    raw, ctype, _ = fetch_url_bytes(f"https://bandcamp.com/search?{qs}", allow_local_test=allow_local_test)
    page = decode_bytes(raw, ctype)
    for blk in re.findall(r'<li[^>]+class=["\'][^"\']*searchresult[^"\']*["\'][^>]*>(.*?)</li>', page, re.I | re.S):
        m_head = re.search(r'<div[^>]+class=["\'][^"\']*heading[^"\']*["\'][^>]*>.*?<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', blk, re.I | re.S)
        if not m_head:
            continue
        item_url = html.unescape(m_head.group(1)).split("?", 1)[0].strip()
        title = clean_ws(strip_html_tags(m_head.group(2)))[:140]
        if not title or not re.match(r"^https?://", item_url, re.I):
            continue
        m_sub = re.search(r'<div[^>]+class=["\'][^"\']*subhead[^"\']*["\'][^>]*>(.*?)</div>', blk, re.I | re.S)
        sub_txt = clean_ws(strip_html_tags(m_sub.group(1))) if m_sub else ""
        artist = re.sub(r"^by\s+", "", sub_txt, flags=re.I)[:54] or "Bandcamp"
        m_img = re.search(r'<div[^>]+class=["\'][^"\']*art[^"\']*["\'][^>]*>.*?<img[^>]+src=["\']([^"\']+)["\']', blk, re.I | re.S)
        cover = proxy_image_url(html.unescape(m_img.group(1))) if m_img else ""
        m_tags = re.search(r'<div[^>]+class=["\'][^"\']*tags[^"\']*["\'][^>]*>(.*?)</div>', blk, re.I | re.S)
        raw_tags = re.sub(r"^tags:\s*", "", clean_ws(strip_html_tags(m_tags.group(1))), flags=re.I) if m_tags else ""
        tags, bc_h_terms = extract_content_tags(title, f"{artist} {raw_tags}", "bandcamp.com", existing_tags=re.split(r"[,;/]+", raw_tags), max_tags=5)
        m_rel = re.search(r"\b(19\d\d|20\d\d)\b", blk)
        era = int(m_rel.group(1)) if m_rel else None
        cid = make_cid(f"bandcamp:{item_url}")
        blocks: list[dict] = [
            {
                "type": "audio",
                "label": f"{artist} — {title}"[:64],
                "audioUrl": None,
                "adapterId": "bandcamp",
                "sourceUrl": item_url,
                "durationSec": 0,
                "startSec": 0,
                "endSec": 0,
            }
        ]
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"Bandcamp · {artist}"})
        blocks.append({"type": "text", "text": f"{artist} · {raw_tags or 'Bandcamp Release'}"})
        cards.append({
            "id": f"ad-bc-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "bandcamp",
            "isLiveAdapter": True,
            "format": "audio",
            "cluster": "Bandcamp",
            "author": artist,
            "initials": "BC",
            "color": "#2b7a68",
            "title": title,
            "body": f"{artist}{f' · {raw_tags[:120]}' if raw_tags else ''}",
            "meta": f"Bandcamp{f' · {era}' if era else ''}",
            "tags": tags,
            "minutesAgo": 12,
            "visibility": "public",
            "coverImage": cover or None,
            "blocks": blocks,
            "outgoingLinks": _adapter_link(item_url, f"Bandcamp · {title}"),
            "signals": {"text": {"terms": tags, "era": era}},
        })
        if len(cards) >= limit:
            break
    return cards


def _adapter_nina(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Nina Protocol public API search -> playable independent releases with cover & tags."""
    payload_bytes = json.dumps({"query": query}).encode("utf-8")
    req = urllib.request.Request(
        "https://api.ninaprotocol.com/v1/search",
        data=payload_bytes,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "Feed-LocalFirst/1.0 (+https://github.com/aethelnet/feed)",
        },
    )
    with safe_urlopen(req, allow_local_test=allow_local_test, timeout=10) as resp:
        data = json.loads(resp.read(MAX_FETCH_BYTES).decode("utf-8", errors="replace"))
    releases = (data.get("releases") or []) if isinstance(data, dict) else []
    cards: list[dict] = []
    for rel in releases[:limit]:
        if not isinstance(rel, dict):
            continue
        meta = rel.get("metadata") if isinstance(rel.get("metadata"), dict) else {}
        props = meta.get("properties") if isinstance(meta.get("properties"), dict) else {}
        slug = str(rel.get("slug") or rel.get("publicKey") or "").strip()
        title = clean_ws(str(props.get("title") or meta.get("name") or rel.get("title") or ""))[:140]
        if not title:
            continue
        artist = clean_ws(str(props.get("artist") or rel.get("artist") or "Nina Protocol"))[:54]
        cover_raw = str(meta.get("image") or rel.get("image") or "").strip()
        cover = proxy_image_url(cover_raw) if cover_raw.startswith("http") else ""
        audio_raw = str(meta.get("animation_url") or "").strip()
        if not audio_raw:
            for fi in (props.get("files") or []):
                if isinstance(fi, dict) and str(fi.get("uri") or "").startswith("http"):
                    audio_raw = str(fi["uri"])
                    break
        audio_u = proxy_audio_url(audio_raw) if audio_raw.startswith("http") else ""
        dur = 210
        raw_tags = [str(x) for x in (props.get("tags") or []) if x][:5]
        tags, nn_terms = extract_content_tags(title, f"{artist} {' '.join(raw_tags)}", "ninaprotocol.com", existing_tags=raw_tags, max_tags=5)
        rel_url = f"https://www.ninaprotocol.com/releases/{urllib.parse.quote(slug)}" if slug else "https://www.ninaprotocol.com"
        cid = make_cid(f"nina:{slug or title}")
        blocks: list[dict] = []
        if audio_u:
            blocks.append({
                "type": "audio",
                "label": f"{artist} — {title}"[:64],
                "audioUrl": audio_u,
                "adapterId": "nina",
                "sourceUrl": rel_url,
                "durationSec": dur,
                "startSec": 0,
                "endSec": dur,
            })
        if cover:
            blocks.append({"type": "image", "imageUrl": cover, "caption": f"Nina Protocol · {artist}"})
        desc = clean_ws(str(meta.get("description") or f"{artist} · Nina Protocol"))[:220]
        blocks.append({"type": "text", "text": desc})
        cards.append({
            "id": f"ad-nn-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "nina",
            "isLiveAdapter": True,
            "format": "audio" if audio_u else ("image" if cover else "text"),
            "cluster": "Nina Protocol",
            "author": artist,
            "initials": "NP",
            "color": "#1a1a1a",
            "title": title,
            "body": desc,
            "meta": "Nina Protocol",
            "tags": tags,
            "minutesAgo": 15,
            "visibility": "public",
            "coverImage": cover or None,
            "blocks": blocks,
            "outgoingLinks": _adapter_link(rel_url, f"Nina · {title}"),
            "signals": {"text": {"terms": tags, "era": None}},
        })
    return cards


def _adapter_youtube(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """YouTube Data API v3 search using user's optional API key -> privacy-enhanced youtube-nocookie cards."""
    api_key = str((keys or {}).get("youtube") or "").strip()
    if not api_key:
        raise ValueError("YouTube API-Key fehlt (in Quellen -> API-Keys eintragen; einzelne YouTube-Links & Kanal-Feeds gehen auch ohne Key)")
    qs = urllib.parse.urlencode({
        "part": "snippet",
        "type": "video",
        "videoEmbeddable": "true",
        "maxResults": str(limit),
        "q": query,
        "key": api_key,
    })
    raw, ctype, _ = fetch_url_bytes(f"https://www.googleapis.com/youtube/v3/search?{qs}", allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    cards: list[dict] = []
    for item in (payload.get("items") or [])[:limit]:
        vid = str((item.get("id") or {}).get("videoId") or "").strip()
        sn = item.get("snippet") or {}
        if not vid or not sn:
            continue
        title = clean_ws(html.unescape(str(sn.get("title") or "")))[:140]
        chan = clean_ws(html.unescape(str(sn.get("channelTitle") or "YouTube")))[:48]
        desc = clean_ws(html.unescape(str(sn.get("description") or "")))[:240]
        if not _query_matches_text(query, f"{title} {chan} {desc}"):
            continue
        thumbs = sn.get("thumbnails") or {}
        thumb_raw = (thumbs.get("medium") or thumbs.get("high") or thumbs.get("default") or {}).get("url") or f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"
        cover = proxy_image_url(thumb_raw)
        watch_url = f"https://www.youtube.com/watch?v={vid}"
        tags, terms = extract_content_tags(title, desc, "youtube.com", is_youtube=True)
        cid = make_cid(f"youtube:{vid}")
        blocks = [
            {
                "type": "video",
                "provider": "youtube",
                "videoId": vid,
                "embedUrl": f"https://www.youtube-nocookie.com/embed/{vid}?rel=0",
                "posterUrl": cover or "",
                "label": title[:64],
            },
            {"type": "text", "text": desc or f"{chan} · YouTube"},
        ]
        if cover:
            blocks.insert(1, {"type": "image", "imageUrl": cover, "caption": chan})
        cards.append({
            "id": f"ad-yt-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "youtube",
            "isLiveAdapter": True,
            "format": "video",
            "cluster": "YouTube",
            "author": chan,
            "initials": "YT",
            "color": "#3d6b7d",
            "title": title,
            "body": desc or chan,
            "meta": f"YouTube · {chan}",
            "tags": tags[:6],
            "minutesAgo": 15,
            "visibility": "public",
            "coverImage": cover or None,
            "blocks": blocks,
            "outgoingLinks": _adapter_link(watch_url, f"YouTube · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


def _adapter_arena(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Are.na curated channel search -> multi-image Gallery cards (up to 6 images per channel)."""
    q = urllib.parse.quote(query)
    url = f"https://api.are.na/v2/search/channels?q={q}&per={min(max(limit, 1), 6)}"
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    channels = payload.get("channels") if isinstance(payload, dict) else []
    cards: list[dict] = []
    for ch in (channels or [])[:limit]:
        if not isinstance(ch, dict):
            continue
        slug = str(ch.get("slug") or "").strip()
        title = clean_ws(str(ch.get("title") or ""))[:120]
        if not slug or not title:
            continue
        user = ch.get("user") if isinstance(ch.get("user"), dict) else {}
        curator = clean_ws(str(user.get("full_name") or user.get("username") or "Are.na"))[:60]
        ch_len = int(ch.get("length") or 0)
        ch_url = f"https://www.are.na/{urllib.parse.quote(str(user.get('slug') or 'channel'))}/{urllib.parse.quote(slug)}"
        gallery_items: list[dict] = []
        try:
            c_raw, c_type, _ = fetch_url_bytes(
                f"https://api.are.na/v2/channels/{urllib.parse.quote(slug)}/contents?per=10",
                allow_local_test=allow_local_test,
            )
            c_data = json.loads(decode_bytes(c_raw, c_type))
            for blk in (c_data.get("contents") or []):
                if not isinstance(blk, dict):
                    continue
                img_obj = blk.get("image")
                if not isinstance(img_obj, dict):
                    continue
                disp = (img_obj.get("display") or img_obj.get("large") or img_obj.get("original") or {})
                img_u = str(disp.get("url") or "").strip() if isinstance(disp, dict) else ""
                if not img_u:
                    continue
                prox = proxy_image_url(img_u)
                if prox:
                    b_cap = clean_ws(str(blk.get("title") or blk.get("generated_title") or ""))[:90]
                    gallery_items.append({"imageUrl": prox, "caption": b_cap or title})
                    if len(gallery_items) >= 6:
                        break
        except Exception:
            pass
        if not gallery_items:
            continue
        cover = gallery_items[0]["imageUrl"]
        desc = clean_ws(str((ch.get("metadata") or {}).get("description") or ""))[:220] or f"Are.na Kanal von {curator} ({ch_len} Blöcke)"
        tags, terms = extract_content_tags(title, desc, "are.na", existing_tags=[])
        cid = make_cid(f"arena:{slug}")
        blocks: list[dict] = []
        if len(gallery_items) >= 2:
            blocks.append({"type": "gallery", "items": gallery_items})
        else:
            blocks.append({"type": "image", "imageUrl": cover, "caption": gallery_items[0].get("caption") or title})
        blocks.append({"type": "text", "text": desc})
        cards.append({
            "id": f"ad-ar-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "arena",
            "isLiveAdapter": True,
            "format": "image",
            "cluster": "Are.na",
            "author": curator,
            "initials": "AR",
            "color": "#3d5a4c",
            "title": title,
            "body": desc,
            "meta": f"Are.na · {len(gallery_items)} Bilder · {ch_len} Blöcke",
            "tags": tags[:6],
            "minutesAgo": 20,
            "visibility": "public",
            "coverImage": cover,
            "mediaImages": [it["imageUrl"] for it in gallery_items],
            "galleryFrameCount": len(gallery_items),
            "blocks": blocks,
            "outgoingLinks": _adapter_link(ch_url, f"Are.na · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


def _adapter_wikimedia(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Wikimedia Commons open photography & architecture archive."""
    q = urllib.parse.quote(query)
    url = (
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search"
        f"&gsrsearch={q}&gsrnamespace=6&gsrlimit={min(max(limit * 2, 4), 16)}"
        "&prop=imageinfo&iiprop=url|extmetadata|size|mime&iiurlwidth=1200&format=json"
    )
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    pages = list(((payload.get("query") or {}).get("pages") or {}).values()) if isinstance(payload, dict) else []
    cards: list[dict] = []
    for p in pages:
        if len(cards) >= limit:
            break
        if not isinstance(p, dict):
            continue
        ii_list = p.get("imageinfo") or []
        if not ii_list or not isinstance(ii_list[0], dict):
            continue
        ii = ii_list[0]
        mime = str(ii.get("mime") or "").lower()
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            continue
        img_raw = str(ii.get("thumburl") or ii.get("url") or "").strip()
        if not img_raw:
            continue
        cover = proxy_image_url(img_raw)
        if not cover:
            continue
        raw_title = re.sub(r"^File:", "", str(p.get("title") or ""), flags=re.I)
        title = clean_ws(re.sub(r"\.[a-z0-9]{2,5}$", "", raw_title, flags=re.I).replace("_", " "))[:120] or "Wikimedia Foto"
        ext = ii.get("extmetadata") if isinstance(ii.get("extmetadata"), dict) else {}
        artist = clean_ws(strip_html_tags(str((ext.get("Artist") or {}).get("value") or "")))[:60] or "Wikimedia Commons"
        lic = clean_ws(strip_html_tags(str((ext.get("LicenseShortName") or {}).get("value") or "")))[:32]
        desc = clean_ws(strip_html_tags(str((ext.get("ImageDescription") or {}).get("value") or "")))[:220] or f"{title} ({artist})"
        ar = _clamp_aspect_ratio(ii.get("width"), ii.get("height"), 1.5)
        page_url = str(ii.get("descriptionurl") or f"https://commons.wikimedia.org/wiki/{urllib.parse.quote(str(p.get('title') or ''))}")
        tags, terms = extract_content_tags(title, desc, "commons.wikimedia.org", existing_tags=[])
        cid = make_cid(f"wikimedia:{p.get('pageid') or title}")
        cards.append({
            "id": f"ad-wm-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "wikimedia",
            "isLiveAdapter": True,
            "format": "image",
            "cluster": "Wikimedia Commons",
            "author": artist,
            "initials": "WM",
            "color": "#506478",
            "title": title,
            "body": desc,
            "meta": f"Wikimedia{(' · ' + lic) if lic else ''}",
            "tags": tags[:6],
            "minutesAgo": 30,
            "visibility": "public",
            "coverImage": cover,
            "mediaImages": [cover],
            "aspectRatio": ar,
            "blocks": [
                {"type": "image", "imageUrl": cover, "caption": f"{artist}{(' · ' + lic) if lic else ''}", "aspectRatio": ar},
                {"type": "text", "text": desc},
            ],
            "outgoingLinks": _adapter_link(page_url, f"Wikimedia · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


def _adapter_artic(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Art Institute of Chicago public-domain IIIF art, design & photography archive."""
    q = urllib.parse.quote(query)
    url = (
        f"https://api.artic.edu/api/v1/artworks/search?q={q}&limit={min(max(limit * 2, 4), 16)}"
        "&fields=id,title,artist_display,date_display,image_id,thumbnail,medium_display,term_titles"
    )
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    iiif_base = str(((payload.get("config") or {}).get("iiif_url")) or "https://www.artic.edu/iiif/2").rstrip("/")
    rows = payload.get("data") if isinstance(payload, dict) else []
    cards: list[dict] = []
    for r in (rows or []):
        if len(cards) >= limit:
            break
        if not isinstance(r, dict):
            continue
        img_id = str(r.get("image_id") or "").strip()
        if not img_id:
            continue
        img_raw = f"{iiif_base}/{img_id}/full/843,/0/default.jpg"
        cover = proxy_image_url(img_raw)
        if not cover:
            continue
        aid = r.get("id")
        title = clean_ws(str(r.get("title") or "Artwork"))[:120]
        artist_full = clean_ws(str(r.get("artist_display") or "").split("\n")[0])[:68] or "Art Institute of Chicago"
        date_disp = clean_ws(str(r.get("date_display") or ""))[:28]
        medium = clean_ws(str(r.get("medium_display") or ""))[:140]
        thumb = r.get("thumbnail") if isinstance(r.get("thumbnail"), dict) else {}
        ar = _clamp_aspect_ratio(thumb.get("width"), thumb.get("height"), 1.25)
        raw_terms = [str(x).lower() for x in (r.get("term_titles") or []) if x]
        body = " · ".join(x for x in (artist_full, date_disp, medium) if x)[:220]
        tags, terms = extract_content_tags(title, body, "artic.edu", existing_tags=[*raw_terms[:4], "kunst"])
        era_m = re.search(r"\b(1[5-9]\d\d|20\d\d)\b", date_disp)
        era = int(era_m.group(1)) if era_m else None
        cid = make_cid(f"artic:{aid}")
        art_url = f"https://www.artic.edu/artworks/{aid}"
        cards.append({
            "id": f"ad-ai-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "artic",
            "isLiveAdapter": True,
            "isArchiveHarvest": True,
            "format": "image",
            "cluster": "Art Institute Chicago",
            "author": artist_full,
            "initials": "AI",
            "color": "#7a4e3b",
            "title": title,
            "body": body,
            "meta": f"AIC{(' · ' + date_disp) if date_disp else ''}",
            "tags": tags[:6],
            "minutesAgo": 60,
            "visibility": "public",
            "coverImage": cover,
            "mediaImages": [cover],
            "aspectRatio": ar,
            "blocks": [
                {"type": "image", "imageUrl": cover, "caption": f"{artist_full}{(' · ' + date_disp) if date_disp else ''}", "aspectRatio": ar},
                {"type": "text", "text": body},
            ],
            "outgoingLinks": _adapter_link(art_url, f"Art Institute · {title}"),
            "signals": {"text": {"terms": terms, "era": era}},
        })
    return cards


def _adapter_openverse(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Openverse CC-licensed photography search (Flickr, museums, open archives)."""
    q = urllib.parse.quote(query)
    url = f"https://api.openverse.org/v1/images/?q={q}&page_size={min(max(limit * 2, 4), 16)}"
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    rows = payload.get("results") if isinstance(payload, dict) else []
    cards: list[dict] = []
    for r in (rows or []):
        if len(cards) >= limit:
            break
        if not isinstance(r, dict):
            continue
        img_raw = str(r.get("url") or r.get("thumbnail") or "").strip()
        if not img_raw:
            continue
        cover = proxy_image_url(img_raw)
        if not cover:
            continue
        oid = str(r.get("id") or "")
        title = clean_ws(str(r.get("title") or "Openverse Foto"))[:120]
        creator = clean_ws(str(r.get("creator") or r.get("source") or "Openverse"))[:60]
        lic = str(r.get("license") or "").upper()
        ar = _clamp_aspect_ratio(r.get("width"), r.get("height"), 1.5)
        landing = str(r.get("foreign_landing_url") or img_raw)
        raw_tags = [str(t.get("name") or "").lower() for t in (r.get("tags") or []) if isinstance(t, dict) and t.get("name")]
        body = f"{creator} · CC {lic}" if lic else creator
        tags, terms = extract_content_tags(title, body, "openverse.org", existing_tags=raw_tags[:5])
        cid = make_cid(f"openverse:{oid or img_raw}")
        cards.append({
            "id": f"ad-ov-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "openverse",
            "isLiveAdapter": True,
            "format": "image",
            "cluster": "Openverse",
            "author": creator,
            "initials": "OV",
            "color": "#5c6652",
            "title": title,
            "body": body,
            "meta": f"Openverse{(' · CC ' + lic) if lic else ''}",
            "tags": tags[:6],
            "minutesAgo": 25,
            "visibility": "public",
            "coverImage": cover,
            "mediaImages": [cover],
            "aspectRatio": ar,
            "blocks": [
                {"type": "image", "imageUrl": cover, "caption": body, "aspectRatio": ar},
                {"type": "text", "text": body},
            ],
            "outgoingLinks": _adapter_link(landing, f"Openverse · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


def _srt_to_vtt(raw_text: str) -> str:
    """Normalize .srt or .vtt subtitles into safe, clean WebVTT (strips scripts/unsafe HTML)."""
    text = str(raw_text or "").replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff").strip()
    if not text:
        return "WEBVTT\n\n"
    # Strip any HTML/script tags except basic <i>/<b>/<u>
    text = re.sub(r"<script[^>]*>.*?</script>", "", text, flags=re.I | re.S)
    text = re.sub(r"<(?!/?(?:i|b|u)\b)[^>]+>", "", text, flags=re.I)
    if text.upper().startswith("WEBVTT"):
        return text + "\n"
    # Convert SRT timestamp commas (00:01:02,500 --> 00:01:04,200) to WebVTT dots
    converted = re.sub(
        r"(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})",
        r"\1.\2 --> \3.\4",
        text,
    )
    return "WEBVTT\n\n" + converted + "\n"


_QUERY_STOPWORDS = {
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer",
    "und", "oder", "aber", "mit", "von", "für", "auf", "aus", "bei", "nach", "über", "unter",
    "the", "and", "for", "with", "from", "that", "this", "into", "about", "video", "audio",
}


def _query_matches_text(query: str, text: str) -> bool:
    """Return True if at least one meaningful query token (or 5-char stem for compound words) matches text."""
    q_low = (query or "").lower()
    t_low = (text or "").lower()
    tokens = [
        tok for tok in re.findall(r"[a-zäöüß0-9]{3,}", q_low)
        if tok not in _QUERY_STOPWORDS
    ]
    if not tokens:
        return True
    for tok in tokens:
        if tok in t_low:
            return True
        if len(tok) >= 8 and tok[:5] in t_low:
            return True
    return False


def _adapter_archive_video(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Internet Archive Movies/Prelinger/Film archive -> true native <video> MP4 cards (with auto CC subtitles)!"""
    q = urllib.parse.quote(f"mediatype:movies AND ({query})")
    url = (
        f"https://archive.org/advancedsearch.php?q={q}"
        "&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=description&fl[]=subject&fl[]=year"
        f"&rows={min(max(limit * 2, 4), 10)}&output=json"
    )
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    docs = ((payload.get("response") or {}).get("docs") or []) if isinstance(payload, dict) else []
    cards: list[dict] = []
    for doc in docs:
        if len(cards) >= limit:
            break
        if not isinstance(doc, dict):
            continue
        ident = str(doc.get("identifier") or "").strip()
        if not ident:
            continue
        mp4_name = ""
        dur_sec = 0
        sub_tracks: list[dict] = []
        try:
            f_raw, f_type, _ = fetch_url_bytes(f"https://archive.org/metadata/{urllib.parse.quote(ident)}/files", allow_local_test=allow_local_test)
            f_data = json.loads(decode_bytes(f_raw, f_type))
            files = f_data.get("result") if isinstance(f_data, dict) else []
            mp4_cands = [
                f for f in (files or [])
                if isinstance(f, dict)
                and str(f.get("name") or "").lower().endswith(".mp4")
                and str(f.get("private") or "").strip().lower() not in ("true", "1", "yes")
            ]
            # Prefer standard H.264 derivative or smallest clean mp4
            mp4_cands.sort(key=lambda f: (0 if "h.264" in str(f.get("format") or "").lower() else 1, int(str(f.get("size") or "999999999") or 999999999)))
            if mp4_cands:
                mp4_name = str(mp4_cands[0].get("name") or "")
                try:
                    dur_sec = int(float(mp4_cands[0].get("length") or 0))
                except Exception:
                    dur_sec = 0
            for sf in (files or []):
                if not isinstance(sf, dict) or len(sub_tracks) >= 4:
                    continue
                sname = str(sf.get("name") or "")
                if re.search(r"\.(vtt|srt)$", sname, re.I):
                    raw_sub_url = f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(sname)}"
                    lang_m = re.search(r"[._-](de|en|fr|es|ja|ko)\.(vtt|srt)$", sname, re.I)
                    lang_code = lang_m.group(1).lower() if lang_m else "en"
                    sub_tracks.append({
                        "lang": lang_code,
                        "label": f"{lang_code.upper()} · {Path(sname).stem[:24]}",
                        "url": f"/api/video/subtitles?url={urllib.parse.quote(raw_sub_url, safe='')}",
                    })
        except Exception:
            pass
        if not mp4_name:
            continue
        video_url = proxy_audio_url(f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(mp4_name)}")
        poster = proxy_image_url(f"https://archive.org/services/img/{urllib.parse.quote(ident)}")
        title = clean_ws(str(doc.get("title") or ident))[:120]
        creator_raw = doc.get("creator")
        creator = clean_ws(creator_raw[0] if isinstance(creator_raw, list) and creator_raw else str(creator_raw or "Internet Archive"))[:60]
        desc_raw = doc.get("description")
        desc = clean_ws(strip_html_tags(desc_raw[0] if isinstance(desc_raw, list) and desc_raw else str(desc_raw or "")))[:220] or f"Archivfilm · {creator}"
        yr_raw = str(doc.get("year") or "")
        era = int(yr_raw) if re.fullmatch(r"(18|19|20)\d\d", yr_raw) else None
        subj = doc.get("subject")
        subj_list = [str(s).lower() for s in (subj if isinstance(subj, list) else ([subj] if subj else []))][:4]
        if not _query_matches_text(query, f"{title} {desc} {' '.join(subj_list)}"):
            continue
        tags, terms = extract_content_tags(title, desc, "archive.org", existing_tags=[*subj_list, "film"])
        cid = make_cid(f"archive_video:{ident}")
        page_url = f"https://archive.org/details/{urllib.parse.quote(ident)}"
        cards.append({
            "id": f"ad-iv-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "archive_video",
            "isLiveAdapter": True,
            "isArchiveHarvest": True,
            "format": "video",
            "cluster": "Internet Archive Film",
            "author": creator,
            "initials": "IA",
            "color": "#4f5d73",
            "title": title,
            "body": desc,
            "meta": f"Archive Film{(' · ' + str(era)) if era else ''}",
            "tags": tags[:6],
            "minutesAgo": 45,
            "visibility": "public",
            "coverImage": poster or None,
            "aspectRatio": 1.3333 if (era and era < 1995) else 1.7778,
            "blocks": [
                {
                    "type": "video",
                    "provider": "native",
                    "videoUrl": video_url,
                    "posterUrl": poster or "",
                    "durationSec": dur_sec,
                    "aspectRatio": 1.3333 if (era and era < 1995) else 1.7778,
                    "label": title[:64],
                    "subtitles": sub_tracks,
                },
                {"type": "text", "text": desc},
            ],
            "outgoingLinks": _adapter_link(page_url, f"Internet Archive · {title}"),
            "signals": {"text": {"terms": terms, "era": era}},
        })
    return cards


def _resolve_peertube_mp4_url(embed_or_watch_url: str, uuid: str = "", *, allow_local_test: bool = False) -> str:
    """Resolve a direct progressive MP4 stream URL from a PeerTube instance's public /api/v1/videos/<uuid> endpoint."""
    raw_u = str(embed_or_watch_url or "").strip()
    if not raw_u:
        return ""
    try:
        pu = urllib.parse.urlparse(raw_u)
        if pu.scheme not in ("http", "https") or not pu.netloc:
            return ""
        vid_id = str(uuid or "").strip()
        if not vid_id:
            m = re.search(r"/(?:videos/embed|videos/watch|w)/([A-Za-z0-9_-]{8,64})", pu.path or "")
            if m:
                vid_id = m.group(1)
        if not vid_id:
            return ""
        api_url = f"{pu.scheme}://{pu.netloc}/api/v1/videos/{urllib.parse.quote(vid_id, safe='')}"
        raw, ctype, _ = fetch_url_bytes(api_url, timeout=4.0, max_bytes=350_000, allow_local_test=allow_local_test)
        payload = json.loads(decode_bytes(raw, ctype))
        if not isinstance(payload, dict):
            return ""
        candidates: list[tuple[int, str]] = []
        file_lists = [payload.get("files") or []]
        for pl in (payload.get("streamingPlaylists") or []):
            if isinstance(pl, dict) and isinstance(pl.get("files"), list):
                file_lists.append(pl["files"])
        for flist in file_lists:
            for fobj in flist:
                if not isinstance(fobj, dict):
                    continue
                furl = str(fobj.get("fileUrl") or fobj.get("fileDownloadUrl") or "").strip()
                if not furl or not re.match(r"^https?://", furl, re.I):
                    continue
                if not re.search(r"\.(?:mp4|webm|ogv)(?:\?|$)", furl, re.I):
                    continue
                res_id = int(((fobj.get("resolution") or {}).get("id")) or 0)
                # Prefer crisp 720p/480p/1080p progressive files for snappy in-app playback
                rank = 0 if res_id == 720 else (1 if res_id == 480 else (2 if res_id == 1080 else (3 if res_id >= 360 else 4)))
                candidates.append((rank, furl))
        if not candidates:
            return ""
        candidates.sort(key=lambda x: x[0])
        return candidates[0][1]
    except Exception:
        return ""


def _adapter_peertube(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free PeerTube / SepiaSearch Fediverse independent video search."""
    q = urllib.parse.quote(query)
    url = f"https://sepiasearch.org/api/v1/search/videos?search={q}&count={min(max(limit, 1), 10)}"
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    rows = payload.get("data") if isinstance(payload, dict) else []
    cards: list[dict] = []
    for v in (rows or [])[:limit]:
        if not isinstance(v, dict):
            continue
        uuid = str(v.get("uuid") or "").strip()
        embed_url = str(v.get("embedUrl") or "").strip()
        watch_url = str(v.get("url") or "").strip()
        if not embed_url or not re.match(r"^https://", embed_url, re.I):
            continue
        title = clean_ws(str(v.get("name") or "PeerTube Video"))[:120]
        chan = v.get("channel") if isinstance(v.get("channel"), dict) else {}
        acct = v.get("account") if isinstance(v.get("account"), dict) else {}
        author = clean_ws(str(chan.get("displayName") or acct.get("displayName") or acct.get("host") or "PeerTube"))[:60]
        dur = int(v.get("duration") or 0)
        thumb_raw = str(v.get("previewUrl") or v.get("thumbnailUrl") or "").strip()
        poster = proxy_image_url(thumb_raw) if thumb_raw else ""
        desc = clean_ws(str(v.get("truncatedDescription") or v.get("description") or ""))[:220] or f"PeerTube · {author}"
        raw_tags = [str(t).lower() for t in (v.get("tags") or []) if t][:4]
        if not _query_matches_text(query, f"{title} {desc} {' '.join(raw_tags)}"):
            continue
        native_mp4 = _resolve_peertube_mp4_url(embed_url, uuid, allow_local_test=allow_local_test)
        tags, terms = extract_content_tags(title, desc, "peertube", existing_tags=raw_tags)
        cid = make_cid(f"peertube:{uuid or embed_url}")
        vid_blk = {
            "type": "video",
            "provider": "peertube",
            "videoId": uuid or cid.split(":")[1],
            "embedUrl": embed_url,
            "posterUrl": poster or "",
            "durationSec": dur,
            "aspectRatio": 1.7778,
            "label": title[:64],
        }
        if native_mp4:
            vid_blk["videoUrl"] = proxy_audio_url(native_mp4)
        cards.append({
            "id": f"ad-pt-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "peertube",
            "isLiveAdapter": True,
            "format": "video",
            "cluster": "PeerTube",
            "author": author,
            "initials": "PT",
            "color": "#a85c34",
            "title": title,
            "body": desc,
            "meta": f"PeerTube · {author}",
            "tags": tags[:6],
            "minutesAgo": 20,
            "visibility": "public",
            "coverImage": poster or None,
            "aspectRatio": 1.7778,
            "blocks": [
                vid_blk,
                {"type": "text", "text": desc},
            ],
            "outgoingLinks": _adapter_link(watch_url or embed_url, f"PeerTube · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


def _adapter_dailymotion(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Dailymotion open public API video search."""
    q = urllib.parse.quote(query)
    url = (
        f"https://api.dailymotion.com/videos?search={q}"
        "&fields=id,title,owner.screenname,duration,thumbnail_720_url,url,tags,aspect_ratio"
        f"&limit={min(max(limit, 1), 10)}"
    )
    raw, ctype, _ = fetch_url_bytes(url, allow_local_test=allow_local_test)
    payload = json.loads(decode_bytes(raw, ctype))
    rows = payload.get("list") if isinstance(payload, dict) else []
    cards: list[dict] = []
    for v in (rows or [])[:limit]:
        if not isinstance(v, dict):
            continue
        vid = str(v.get("id") or "").strip()
        if not vid:
            continue
        title = clean_ws(str(v.get("title") or "Dailymotion Video"))[:120]
        owner = clean_ws(str(v.get("owner.screenname") or "Dailymotion"))[:60]
        dur = int(v.get("duration") or 0)
        ar = _clamp_aspect_ratio(v.get("aspect_ratio") or 1.7778, 1.0, 1.7778)
        thumb_raw = str(v.get("thumbnail_720_url") or "").strip()
        poster = proxy_image_url(thumb_raw) if thumb_raw else ""
        watch_url = str(v.get("url") or f"https://www.dailymotion.com/video/{vid}")
        embed_url = f"https://geo.dailymotion.com/player.html?video={urllib.parse.quote(vid)}"
        raw_tags = [str(t).lower() for t in (v.get("tags") or []) if t][:4]
        tags, terms = extract_content_tags(title, owner, "dailymotion.com", existing_tags=raw_tags)
        cid = make_cid(f"dailymotion:{vid}")
        cards.append({
            "id": f"ad-dm-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": "dailymotion",
            "isLiveAdapter": True,
            "format": "video",
            "cluster": "Dailymotion",
            "author": owner,
            "initials": "DM",
            "color": "#3d5e7a",
            "title": title,
            "body": f"{owner} · Dailymotion",
            "meta": f"Dailymotion · {owner}",
            "tags": tags[:6],
            "minutesAgo": 20,
            "visibility": "public",
            "coverImage": poster or None,
            "aspectRatio": ar,
            "blocks": [
                {
                    "type": "video",
                    "provider": "dailymotion",
                    "videoId": vid,
                    "embedUrl": embed_url,
                    "posterUrl": poster or "",
                    "durationSec": dur,
                    "aspectRatio": ar,
                    "label": title[:64],
                },
                {"type": "text", "text": f"{owner} · Dailymotion"},
            ],
            "outgoingLinks": _adapter_link(watch_url, f"Dailymotion · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


_KAGI_SMALLWEB_CACHE: dict = {"ts": 0.0, "cards": []}
_KAGI_SMALLWEB_LOCK = threading.Lock()
_DEFAULT_DISCOURSE_HOSTS = ("llllllll.co", "community.vcvrack.com")
_SHORTCODE_RE = re.compile(r"(?<!\w):[a-z0-9_+-]{2,32}:(?!\w)", re.I)
_NAV_SNIPPET_RE = re.compile(
    r"^(?:skip to (?:content|main)|back to\b|home\s*[\|·/»-]|menu\b|deutsch\s+english|english\s+deutsch|kontakt\s+contact|navigation\b|table of contents\b)",
    re.I,
)


def _trim_editorial(text: str, max_len: int = 230) -> str:
    """Trim prose cleanly at a sentence or word boundary — never chop mid-word."""
    s = clean_ws(text or "")
    if len(s) <= max_len:
        return s
    window = s[:max_len]
    # Prefer cutting cleanly right after a complete sentence in the second half of the window
    min_sent = int(max_len * 0.52)
    sent_cut = -1
    for m in re.finditer(r"[.!?](?:\s|$)", window):
        if m.end() >= min_sent:
            sent_cut = m.start() + 1
    if sent_cut > 0:
        return window[:sent_cut].strip()
    cut = window.rfind(" ")
    if cut < int(max_len * 0.4):
        cut = max_len - 1
    out = window[:cut].rstrip(" ,;:-–—([{/'\"")
    return (out + "…") if out else s[: max_len - 1] + "…"


def _strip_forum_shortcodes(text: str) -> str:
    return clean_ws(_SHORTCODE_RE.sub(" ", text or ""))


def _looks_like_nav_snippet(text: str) -> bool:
    s = clean_ws(text or "")
    if not s or len(s) < 34:
        return True
    if _NAV_SNIPPET_RE.search(s):
        return True
    words = s.split()
    if len(words) < 6:
        return True
    # Pure menu lists like "Home About Links Contact Impressum" (Title-Case words, zero sentence punctuation)
    if not re.search(r"[.!?]", s) and len(words) <= 10:
        cap_ratio = sum(1 for w in words if w[:1].isupper()) / max(1, len(words))
        if cap_ratio >= 0.75:
            return True
    return False


def _editorialize_markdown_to_blocks(raw_text: str, *, max_blocks: int = 6) -> tuple[str, list[dict], list[tuple[str, str]], str]:
    """Turn raw Markdown/forum posts into clean typed Feed editorial blocks (quote/code/image/text) + extracted links."""
    if not raw_text:
        return "", [], [], ""
    src = html.unescape(str(raw_text)).replace("\r\n", "\n").replace("\r", "\n")
    extracted_links: list[tuple[str, str]] = []
    first_cover = ""
    blocks: list[dict] = []

    def _clean_inline(line: str) -> str:
        # Extract Markdown images ![alt](url)
        nonlocal first_cover
        def _img_sub(m: re.Match) -> str:
            nonlocal first_cover
            alt = clean_ws(m.group(1) or "")[:80]
            u = (m.group(2) or "").strip()
            if re.match(r"^https?://", u, re.I):
                prox = proxy_image_url(u)
                if not first_cover:
                    first_cover = prox
                if len(blocks) < max_blocks:
                    blocks.append({"type": "image", "imageUrl": prox, "caption": alt})
            return ""
        s = re.sub(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)", _img_sub, line)
        # Extract Markdown links [label](url) -> keep readable label + save link
        def _lnk_sub(m: re.Match) -> str:
            lbl = clean_ws(m.group(1) or "")[:80]
            u = (m.group(2) or "").strip()
            if re.match(r"^https?://", u, re.I):
                extracted_links.append((u, lbl or u))
            return lbl
        s = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", _lnk_sub, s)
        # Collect bare URLs and strip raw URL clutter from prose
        for um in re.finditer(r"https?://[^\s<>)\]]+", s):
            u = um.group(0).rstrip(".,;:)")
            extracted_links.append((u, (urllib.parse.urlparse(u).hostname or "Link").replace("www.", "")))
        s = re.sub(r"https?://[^\s<>)\]]+", "", s)
        # Strip inline markdown syntax cleanly
        s = re.sub(r"\*\*([^*]+)\*\*", r"\1", s)
        s = re.sub(r"__([^_]+)__", r"\1", s)
        s = re.sub(r"(?<!\w)\*([^*\n]+)\*(?!\w)", r"\1", s)
        s = re.sub(r"`([^`\n]+)`", r"\1", s)
        s = re.sub(r"~~([^~]+)~~", r"\1", s)
        s = _SHORTCODE_RE.sub(" ", s)
        return clean_ws(s)

    # Split fenced code blocks first so code stays intact
    parts = re.split(r"```(?:[a-zA-Z0-9_+-]*)\n([\s\S]*?)```", src)
    for idx, part in enumerate(parts):
        if len(blocks) >= max_blocks:
            break
        if idx % 2 == 1:
            code_txt = part.strip()
            if code_txt:
                blocks.append({"type": "code", "code": code_txt[:900]})
            continue
        quote_buf: list[str] = []
        para_buf: list[str] = []

        def _flush_quote() -> None:
            if quote_buf and len(blocks) < max_blocks:
                qt = clean_ws(" ".join(quote_buf))
                if qt:
                    blocks.append({"type": "quote", "text": _trim_editorial(qt, 420)})
            quote_buf.clear()

        def _flush_para() -> None:
            if para_buf and len(blocks) < max_blocks:
                pt = clean_ws(" ".join(para_buf))
                if pt:
                    blocks.append({"type": "text", "text": _trim_editorial(pt, 720)})
            para_buf.clear()

        for raw_ln in part.split("\n"):
            ln = raw_ln.strip()
            if not ln:
                _flush_quote()
                _flush_para()
                continue
            if ln.startswith(">"):
                _flush_para()
                q_clean = _clean_inline(re.sub(r"^>+\s*", "", ln))
                if q_clean:
                    quote_buf.append(q_clean)
                continue
            _flush_quote()
            m_h = re.match(r"^#{1,4}\s+(.+)$", ln)
            if m_h:
                _flush_para()
                ht = _clean_inline(m_h.group(1))
                if ht and len(blocks) < max_blocks:
                    blocks.append({"type": "text", "text": f"**{ht[:120]}**"})
                continue
            c_ln = _clean_inline(re.sub(r"^[-*•]\s+", "• ", ln))
            if c_ln:
                para_buf.append(c_ln)
        _flush_quote()
        _flush_para()

    lead = ""
    for b in blocks:
        if b.get("type") in ("text", "quote"):
            cand = re.sub(r"^\*\*|\*\*$", "", str(b.get("text") or "")).strip()
            if cand:
                lead = _trim_editorial(cand, 230)
                break
    return lead, blocks[:max_blocks], extracted_links[:6], first_cover


def _build_media_block_for_url(ext_url: str, title: str, cover: str = "") -> tuple[dict | None, str, str]:
    """Detect playable YouTube/Vimeo/Dailymotion or direct image URLs and build native privacy-first Feed blocks."""
    u = (ext_url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        return None, "", cover
    yt_id = extract_youtube_video_id(u)
    if yt_id:
        poster = cover or proxy_image_url(f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg")
        return ({
            "type": "video",
            "provider": "youtube",
            "videoId": yt_id,
            "embedUrl": f"https://www.youtube-nocookie.com/embed/{yt_id}?rel=0",
            "posterUrl": poster,
            "aspectRatio": "16:9",
            "label": title[:64],
        }, "video", poster)
    vm_id = extract_vimeo_video_id(u)
    if vm_id:
        return ({
            "type": "video",
            "provider": "vimeo",
            "videoId": vm_id,
            "embedUrl": f"https://player.vimeo.com/video/{vm_id}?dnt=1",
            "posterUrl": cover or "",
            "aspectRatio": "16:9",
            "label": title[:64],
        }, "video", cover)
    dm_id = extract_dailymotion_video_id(u)
    if dm_id:
        return ({
            "type": "video",
            "provider": "dailymotion",
            "videoId": dm_id,
            "embedUrl": f"https://geo.dailymotion.com/player.html?video={dm_id}",
            "posterUrl": cover or "",
            "aspectRatio": "16:9",
            "label": title[:64],
        }, "video", cover)
    path_low = (urllib.parse.urlparse(u).path or "").lower()
    if re.search(r"\.(?:jpg|jpeg|png|webp|gif|avif)$", path_low):
        prox = proxy_image_url(u)
        return ({"type": "image", "imageUrl": prox, "caption": title[:80]}, "image", cover or prox)
    return None, "", cover


def _fast_distill_smallweb_url(url: str, *, allow_local_test: bool = False) -> dict:
    """Fast 3.5s editorial distill & link-rot check for Small Web pages.
    Distinguishes live Old-Web Gold ('ok') from parked/404/dead links ('broken') and Wayback-rescued gems ('archived').
    """
    try:
        raw, ctype, final_url = fetch_url_bytes(
            url,
            allow_local_test=allow_local_test,
            max_bytes=450_000,
            timeout=3.5,
        )
        if "html" not in (ctype or "").lower() and b"<html" not in raw[:512].lower():
            return {"status": "unchecked", "card": None}
        res = distill_html_to_card(decode_bytes(raw, ctype), final_url)
        card = res.get("card") if isinstance(res, dict) else None
        if not card:
            return {"status": "broken", "card": None}
        if card.get("editorialTier") == "broken":
            return {"status": "broken", "card": card}
        return {"status": "ok", "card": card}
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410, 451, 500, 502, 503):
            # Old-Web Gold rescue: check Wayback Machine quickly before declaring link rot dead
            try:
                snap = resolve_wayback_snapshot(url, allow_local_test=allow_local_test)
                if snap:
                    return {"status": "archived", "archiveUrl": snap, "card": None}
            except Exception:
                pass
            return {"status": "broken", "card": None}
        return {"status": "unchecked", "card": None}
    except Exception:
        return {"status": "unchecked", "card": None}


def _enrich_discourse_topic(host: str, tid: int, *, allow_local_test: bool = False) -> dict | None:
    """Fetch Discourse topic JSON (/t/<id>.json) to extract a calm editorial opener, quotes, image & reply count."""
    try:
        raw, ctype, _ = fetch_url_bytes(
            f"https://{host}/t/{tid}.json",
            allow_local_test=allow_local_test,
            extra_headers={"Accept": "application/json"},
            max_bytes=550_000,
            timeout=3.5,
        )
        data = json.loads(decode_bytes(raw, ctype))
        if not isinstance(data, dict):
            return None
        posts = ((data.get("post_stream") or {}).get("posts") or [])
        if not posts or not isinstance(posts[0], dict):
            return None
        op = posts[0]
        cooked = str(op.get("cooked") or "")
        if not cooked:
            return None
        replies = max(0, int(data.get("posts_count") or 1) - 1)
        likes = int(data.get("like_count") or op.get("like_count") or 0)
        # Extract clean editorial blocks from Discourse cooked HTML
        blocks: list[dict] = []
        cover = ""
        # Pull first real non-avatar/non-emoji image
        for m_img in re.finditer(r'<img[^>]+src=["\'](https?://[^"\']+)["\'][^>]*>', cooked, re.I):
            img_u = m_img.group(1)
            tag_str = m_img.group(0).lower()
            if any(bad in img_u.lower() or bad in tag_str for bad in ("emoji", "avatar", "letter_avatar", "favicon", "1x1")):
                continue
            cover = proxy_image_url(img_u)
            blocks.append({"type": "image", "imageUrl": cover, "caption": host})
            break
        # Pull Discourse blockquotes as native quote blocks
        for m_q in re.finditer(r"(?is)<blockquote[^>]*>(.*?)</blockquote>", cooked):
            qt = _strip_forum_shortcodes(strip_html_tags(m_q.group(1)))
            if qt and len(qt) >= 18 and len(blocks) < 5:
                blocks.append({"type": "quote", "text": _trim_editorial(qt, 360)})
        # Strip blockquotes before extracting paragraphs so quotes aren't duplicated
        no_q_html = re.sub(r"(?is)<blockquote[^>]*>.*?</blockquote>", " ", cooked)
        for m_p in re.finditer(r"(?is)<(?:p|li)[^>]*>(.*?)</(?:p|li)>", no_q_html):
            pt = _strip_forum_shortcodes(strip_html_tags(m_p.group(1)))
            if pt and len(pt) >= 16 and len(blocks) < 6:
                blocks.append({"type": "text", "text": _trim_editorial(pt, 620)})
        if not blocks:
            plain = _strip_forum_shortcodes(strip_html_tags(cooked))
            if plain:
                blocks.append({"type": "text", "text": _trim_editorial(plain, 620)})
        # Extract external media embed if OP shares a YouTube/Vimeo link
        media_fmt = ""
        for m_href in re.finditer(r'href=["\'](https?://[^"\']+)["\']', cooked, re.I):
            mb, mf, mc = _build_media_block_for_url(m_href.group(1), str(data.get("title") or ""), cover)
            if mb and mf == "video":
                blocks.insert(0, mb)
                cover = mc or cover
                media_fmt = "video"
                break
        lead = ""
        for b in blocks:
            if b.get("type") in ("text", "quote"):
                lead = _trim_editorial(str(b.get("text") or ""), 230)
                break
        return {
            "lead": lead,
            "blocks": blocks[:6],
            "cover": cover,
            "replies": replies,
            "likes": likes,
            "media_fmt": media_fmt,
        }
    except Exception:
        return None


def _extract_site_override(query: str) -> tuple[str, str]:
    """Parse optional `site:example.org` prefix from a query so users can target any Discourse/Lemmy host."""
    m = re.search(r"(?:^|\s)site:([A-Za-z0-9.-]+\.[A-Za-z]{2,24})(?:\s|$)", query or "", flags=re.I)
    if not m:
        return "", clean_ws(query)
    host = m.group(1).lower().strip(".")
    rest = clean_ws((query[: m.start()] + " " + query[m.end() :]).strip())
    return host, rest


def _fetch_kagi_smallweb_items(*, allow_local_test: bool = False) -> list[dict]:
    """Fetch & cache Kagi's open non-commercial Small Web Atom feed for 10 minutes (zero API key)."""
    now = time.time()
    with _KAGI_SMALLWEB_LOCK:
        if _KAGI_SMALLWEB_CACHE["cards"] and (now - float(_KAGI_SMALLWEB_CACHE["ts"])) < 600.0:
            return list(_KAGI_SMALLWEB_CACHE["cards"])
    try:
        raw, ctype, final_url = fetch_url_bytes(
            "https://kagi.com/api/v1/smallweb/feed/",
            allow_local_test=allow_local_test,
            timeout=8.0,
        )
        parsed = parse_rss_or_atom(decode_bytes(raw, ctype), final_url, max_items=60)
        items = list(parsed.get("cards") or [])
        with _KAGI_SMALLWEB_LOCK:
            _KAGI_SMALLWEB_CACHE["ts"] = now
            _KAGI_SMALLWEB_CACHE["cards"] = items
        return items
    except Exception:
        return []


def _wiby_search_cards(query: str, limit: int, *, adapter_id: str = "smallweb", allow_local_test: bool = False) -> list[dict]:
    """Query Wiby's open JSON search for classic handcrafted/indie websites, auto-distilling nav-junk snippets."""
    cards: list[dict] = []
    if not query:
        return cards
    try:
        qs = urllib.parse.urlencode({"q": query})
        raw, ctype, _ = fetch_url_bytes(
            f"https://wiby.me/json/?{qs}",
            allow_local_test=allow_local_test,
            timeout=7.0,
        )
        rows = json.loads(decode_bytes(raw, ctype))
        if not isinstance(rows, list):
            return cards
        fast_distills_used = 0
        for row in rows[: max(limit, 1)]:
            if not isinstance(row, dict):
                continue
            item_url = str(row.get("URL") or "").strip()
            title = clean_ws(str(row.get("Title") or ""))[:140]
            raw_snippet = _strip_forum_shortcodes(str(row.get("Snippet") or ""))
            if not item_url or not title:
                continue
            host = (urllib.parse.urlparse(item_url).hostname or "smallweb").replace("www.", "")
            cover = None
            blocks: list[dict] = []
            out_links = _adapter_link(item_url, f"{host} · {title}")
            small_hops: list[dict] = []
            distilled_ok = False
            snippet = _trim_editorial(raw_snippet, 230)
            # Editorial pass: replace menu/nav-bar snippets & verify Old-Web Gold vs. parked/404 link rot!
            link_health = "unchecked"
            if (_looks_like_nav_snippet(raw_snippet) or fast_distills_used < 2) and fast_distills_used < 3:
                fast_distills_used += 1
                probe = _fast_distill_smallweb_url(item_url, allow_local_test=allow_local_test)
                p_status = probe.get("status") if isinstance(probe, dict) else "unchecked"
                dcard = probe.get("card") if isinstance(probe, dict) else None
                if p_status == "broken":
                    # Dead 404 or parked domain without usable Wayback rescue -> skip link rot!
                    continue
                if p_status == "archived" and probe.get("archiveUrl"):
                    arch_url = str(probe["archiveUrl"])
                    link_health = "archived"
                    out_links = [
                        {
                            "id": f"lnk-wb-{make_cid(arch_url).split(':')[1]}",
                            "label": f"Wayback Archiv · {host}",
                            "url": arch_url,
                            "status": "archived",
                            "archiveFallback": arch_url,
                        },
                        {
                            "id": f"lnk-dead-{make_cid(item_url).split(':')[1]}",
                            "label": f"Original offline ({host})",
                            "url": item_url,
                            "status": "dead",
                            "archiveFallback": arch_url,
                        },
                    ]
                elif p_status == "ok" and dcard and (dcard.get("blocks") or dcard.get("body")):
                    link_health = "live"
                    d_body = clean_ws(str(dcard.get("body") or ""))
                    if d_body and not _looks_like_nav_snippet(d_body):
                        snippet = _trim_editorial(d_body, 230)
                        blocks = list(dcard.get("blocks") or [])[:6]
                        cover = dcard.get("coverImage") or None
                        small_hops = list(dcard.get("smallWebHops") or [])
                        if dcard.get("outgoingLinks"):
                            out_links = list(dcard.get("outgoingLinks") or out_links)
                        distilled_ok = True
            if not blocks:
                lead_fallback = snippet if not _looks_like_nav_snippet(snippet) else f"Handgemachte Indie-Website auf {host} — zum Lesen öffnen."
                snippet = lead_fallback
                blocks = [{"type": "text", "text": lead_fallback}]
            tags, terms = extract_content_tags(title, snippet, host, existing_tags=[])
            cid = make_cid(f"{adapter_id}:wiby:{item_url}")
            cards.append({
                "id": f"ad-sw-{cid.split(':')[1]}",
                "cid": cid,
                "pool": "adapter",
                "adapterId": adapter_id,
                "isLiveAdapter": True,
                "isWebLinkStub": not distilled_ok,
                "isWebDistilled": distilled_ok,
                "linkHealth": link_health,
                "cluster": "Small Web",
                "author": host[:48],
                "initials": "SW",
                "color": "#2f6e5e",
                "format": "image" if cover and not distilled_ok else "text",
                "coverImage": cover,
                "calmFriendly": True,
                "title": title,
                "body": snippet,
                "meta": (f"Archiv · {host}" if link_health == "archived" else f"Small Web · {host}"),
                "tags": tags[:6],
                "minutesAgo": 45,
                "visibility": "public",
                "blocks": blocks,
                "outgoingLinks": out_links,
                "smallWebHops": small_hops,
                "signals": {"text": {"terms": terms, "era": None}},
            })
    except Exception:
        pass
    return cards


def _kagi_smallweb_cards(query: str, limit: int, *, adapter_id: str = "smallweb", allow_local_test: bool = False) -> list[dict]:
    """Match curated human blogs from Kagi Small Web against query tokens (or surface fresh picks)."""
    raw_items = _fetch_kagi_smallweb_items(allow_local_test=allow_local_test)
    if not raw_items:
        return []
    q_low = clean_ws(query).lower()
    q_toks = [t for t in re.findall(r"[a-zäöüß0-9]{3,}", q_low) if t not in _QUERY_STOPWORDS]
    scored: list[tuple[int, dict]] = []
    for it in raw_items:
        hay = f"{it.get('title', '')} {it.get('body', '')} {it.get('author', '')} {' '.join(it.get('tags') or [])}".lower()
        hits = sum(1 for t in q_toks if t in hay)
        if hits > 0 or not q_toks or q_low in ("smallweb", "small web", "indieweb", "blogroll", "blogs"):
            scored.append((hits, it))
    scored.sort(key=lambda x: (-x[0], int(x[1].get("minutesAgo") or 9999)))
    cards: list[dict] = []
    for _, src in scored[: max(limit, 1)]:
        out_links = list(src.get("outgoingLinks") or [])
        item_url = str((out_links[0].get("url") if out_links else "") or "").strip()
        host = (urllib.parse.urlparse(item_url).hostname or src.get("author") or "smallweb").replace("www.", "")
        title = clean_ws(str(src.get("title") or ""))[:140]
        raw_body = _strip_forum_shortcodes(str(src.get("body") or ""))
        body = _trim_editorial(raw_body, 230)
        if not title:
            continue
        tags, terms = extract_content_tags(title, body, host, existing_tags=list(src.get("tags") or []))
        cid = make_cid(f"{adapter_id}:kagi:{item_url or title}")
        src_blocks = list(src.get("blocks") or [])
        if not src_blocks:
            src_blocks = [{"type": "text", "text": body or title}]
        cards.append({
            "id": f"ad-ks-{cid.split(':')[1]}",
            "cid": cid,
            "pool": "adapter",
            "adapterId": adapter_id,
            "isLiveAdapter": True,
            "isWebLinkStub": len(src_blocks) < 3,
            "cluster": "Small Web",
            "author": clean_ws(str(src.get("author") or host))[:48],
            "initials": "SW",
            "color": "#2f6e5e",
            "format": "text",
            "coverImage": src.get("coverImage") or None,
            "calmFriendly": True,
            "title": title,
            "body": body or f"Kagi Small Web · {host}",
            "meta": f"Small Web · {host}",
            "tags": tags[:6],
            "minutesAgo": int(src.get("minutesAgo") or 60),
            "visibility": "public",
            "blocks": src_blocks,
            "outgoingLinks": out_links or _adapter_link(item_url, f"{host} · {title}"),
            "signals": {"text": {"terms": terms, "era": None}},
        })
    return cards


def _adapter_smallweb(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Small Web adapter combining Kagi Small Web human blogs + Wiby independent web search."""
    lim = max(1, min(12, int(limit or 6)))
    wiby_cards = _wiby_search_cards(query, max(2, lim // 2 + 1), adapter_id="smallweb", allow_local_test=allow_local_test)
    kagi_cards = _kagi_smallweb_cards(query, lim, adapter_id="smallweb", allow_local_test=allow_local_test)
    merged: list[dict] = []
    seen_u: set[str] = set()
    for c in [*kagi_cards, *wiby_cards]:
        u = str(((c.get("outgoingLinks") or [{}])[0]).get("url") or c["id"]).rstrip("/").lower()
        if u in seen_u:
            continue
        seen_u.add(u)
        merged.append(c)
        if len(merged) >= lim:
            break
    return merged


def _adapter_marginalia(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Marginalia Search API v2 (non-commercial indie web) with graceful Wiby/Kagi Small Web fallback if public quota is spent."""
    lim = max(1, min(12, int(limit or 6)))
    api_key = str((keys or {}).get("marginalia") or "public").strip() or "public"
    cards: list[dict] = []
    try:
        qs = urllib.parse.urlencode({"query": query, "count": str(lim)})
        raw, ctype, _ = fetch_url_bytes(
            f"https://api2.marginalia-search.com/search?{qs}",
            allow_local_test=allow_local_test,
            extra_headers={"API-Key": api_key, "Accept": "application/json"},
            timeout=7.0,
        )
        payload = json.loads(decode_bytes(raw, ctype))
        results = payload.get("results") if isinstance(payload, dict) else []
        for row in (results or [])[:lim]:
            if not isinstance(row, dict):
                continue
            item_url = str(row.get("url") or "").strip()
            title = clean_ws(str(row.get("title") or ""))[:140]
            desc = _trim_editorial(_strip_forum_shortcodes(str(row.get("description") or "")), 230)
            if not item_url or not title:
                continue
            host = (urllib.parse.urlparse(item_url).hostname or "marginalia").replace("www.", "")
            tags, terms = extract_content_tags(title, desc, host, existing_tags=[])
            cid = make_cid(f"marginalia:{item_url}")
            cards.append({
                "id": f"ad-mg-{cid.split(':')[1]}",
                "cid": cid,
                "pool": "adapter",
                "adapterId": "marginalia",
                "isLiveAdapter": True,
                "isWebLinkStub": True,
                "cluster": "Marginalia",
                "author": host[:48],
                "initials": "MG",
                "color": "#3d5a6c",
                "format": "text",
                "calmFriendly": True,
                "title": title,
                "body": desc or f"Marginalia Small Web · {host}",
                "meta": f"Marginalia · {host}",
                "tags": tags[:6],
                "minutesAgo": 30,
                "visibility": "public",
                "blocks": [{"type": "text", "text": desc or title}],
                "outgoingLinks": _adapter_link(item_url, f"{host} · {title}"),
                "signals": {"text": {"terms": terms, "era": None}},
            })
    except Exception:
        pass
    if not cards:
        cards = _wiby_search_cards(query, lim, adapter_id="marginalia", allow_local_test=allow_local_test)
        if len(cards) < lim:
            cards.extend(_kagi_smallweb_cards(query, lim - len(cards), adapter_id="marginalia", allow_local_test=allow_local_test))
    return cards[:lim]


def _adapter_discourse(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Discourse forum search with editorial opener-post enrichment (/t/<id>.json), quote blocks & reply counts."""
    lim = max(1, min(12, int(limit or 6)))
    site_override, clean_q = _extract_site_override(query)
    hosts = [site_override] if site_override else list(_DEFAULT_DISCOURSE_HOSTS)
    if not clean_q:
        clean_q = "synth"
    cards: list[dict] = []
    per_host = max(2, (lim + len(hosts) - 1) // len(hosts))
    enriched_count = 0
    for host in hosts:
        try:
            qs = urllib.parse.urlencode({"q": clean_q})
            raw, ctype, _ = fetch_url_bytes(
                f"https://{host}/search.json?{qs}",
                allow_local_test=allow_local_test,
                extra_headers={"Accept": "application/json"},
                timeout=7.0,
            )
            payload = json.loads(decode_bytes(raw, ctype))
            topics_by_id = {
                int(t["id"]): t
                for t in (payload.get("topics") or [])
                if isinstance(t, dict) and t.get("id") is not None
            }
            seen_topics: set[int] = set()
            host_added = 0
            for post in (payload.get("posts") or []):
                if not isinstance(post, dict):
                    continue
                tid = post.get("topic_id")
                if tid is None:
                    continue
                tid_i = int(tid)
                if tid_i in seen_topics:
                    continue
                seen_topics.add(tid_i)
                topic = topics_by_id.get(tid_i) or {}
                title = _strip_forum_shortcodes(str(topic.get("title") or post.get("blurb") or ""))[:140]
                slug = str(topic.get("slug") or "t").strip("/")
                raw_blurb = _strip_forum_shortcodes(str(post.get("blurb") or ""))
                user = clean_ws(str(post.get("username") or post.get("name") or host))[:48]
                if not title:
                    continue
                post_num = int(post.get("post_number") or 1)
                topic_url = f"https://{host}/t/{slug}/{tid_i}" + (f"/{post_num}" if post_num > 1 else "")
                replies = max(0, int(topic.get("posts_count") or 1) - 1)
                cover = None
                fmt = "forum"
                lead = _trim_editorial(raw_blurb, 230)
                blocks: list[dict] = [{"type": "text", "text": lead or title}]
                # Editorial enrichment: pull clean opening post paragraphs, quotes & cover from /t/<id>.json for top threads
                if enriched_count < 3:
                    enriched = _enrich_discourse_topic(host, tid_i, allow_local_test=allow_local_test)
                    if enriched:
                        enriched_count += 1
                        if enriched.get("lead"):
                            lead = enriched["lead"]
                        if enriched.get("blocks"):
                            blocks = enriched["blocks"]
                        if enriched.get("cover"):
                            cover = enriched["cover"]
                        if enriched.get("replies"):
                            replies = int(enriched["replies"])
                        if enriched.get("media_fmt") == "video":
                            fmt = "video"
                raw_tags = [str(t) for t in (topic.get("tags") or []) if isinstance(t, str)]
                tags, terms = extract_content_tags(title, lead, host, existing_tags=raw_tags)
                cid = make_cid(f"discourse:{host}:{tid_i}")
                mins = _parse_minutes_ago(str(post.get("created_at") or topic.get("created_at") or ""))
                meta_str = f"Forum · {host}" + (f" · {replies} Antworten" if replies > 0 else "")
                cards.append({
                    "id": f"ad-dc-{cid.split(':')[1]}",
                    "cid": cid,
                    "pool": "adapter",
                    "adapterId": "discourse",
                    "isLiveAdapter": True,
                    "isWebLinkStub": len(blocks) < 2,
                    "cluster": host,
                    "author": f"{user} · {host}"[:48],
                    "initials": "DC",
                    "color": "#6b543e",
                    "format": fmt,
                    "coverImage": cover,
                    "calmFriendly": True,
                    "title": title,
                    "body": lead or f"Thread auf {host}",
                    "meta": meta_str,
                    "tags": tags[:6],
                    "minutesAgo": mins,
                    "visibility": "public",
                    "blocks": blocks,
                    "outgoingLinks": _adapter_link(topic_url, f"{host} · {title}"),
                    "signals": {"text": {"terms": terms, "era": None}},
                })
                host_added += 1
                if host_added >= per_host or len(cards) >= lim:
                    break
        except Exception:
            continue
        if len(cards) >= lim:
            break
    return cards[:lim]


def _adapter_lemmy(query: str, limit: int, keys: dict, *, allow_local_test: bool = False) -> list[dict]:
    """Key-free Lemmy / Fediverse community search with editorial Markdown→quote blocks & auto YouTube/Vimeo/image embeds."""
    lim = max(1, min(12, int(limit or 6)))
    site_override, clean_q = _extract_site_override(query)
    host = site_override or "lemmy.world"
    if not clean_q:
        return []
    cards: list[dict] = []
    try:
        qs = urllib.parse.urlencode({"q": clean_q, "type_": "Posts", "sort": "TopAll", "limit": str(lim)})
        raw, ctype, _ = fetch_url_bytes(
            f"https://{host}/api/v3/search?{qs}",
            allow_local_test=allow_local_test,
            extra_headers={"Accept": "application/json"},
            timeout=7.0,
        )
        payload = json.loads(decode_bytes(raw, ctype))
        for item in (payload.get("posts") or [])[:lim]:
            if not isinstance(item, dict):
                continue
            post = item.get("post") or {}
            comm = item.get("community") or {}
            creator = item.get("creator") or {}
            counts = item.get("counts") or {}
            if post.get("removed") or post.get("deleted") or post.get("nsfw"):
                continue
            title = _strip_forum_shortcodes(str(post.get("name") or ""))[:140]
            if not title:
                continue
            comm_name = clean_ws(str(comm.get("name") or "lemmy"))[:40]
            creator_name = clean_ws(str(creator.get("name") or "user"))[:36]
            ext_url = str(post.get("url") or "").strip()
            ap_id = str(post.get("ap_id") or "").strip()
            post_id = post.get("id")
            thread_url = ap_id or (f"https://{host}/post/{post_id}" if post_id else ext_url)
            thumb = str(post.get("thumbnail_url") or "").strip()
            cover = proxy_image_url(thumb) if re.match(r"^https?://", thumb, re.I) else ""
            score = int(counts.get("score") or 0)
            cmts = int(counts.get("comments") or 0)

            # Editorial Markdown -> structured quote / code / image / clean prose blocks
            lead_body, md_blocks, md_links, md_cover = _editorialize_markdown_to_blocks(str(post.get("body") or ""), max_blocks=5)
            if not cover and md_cover:
                cover = md_cover

            blocks: list[dict] = []
            fmt = "forum"
            # Auto-detect YouTube / Vimeo / direct image links on Lemmy posts!
            media_blk, media_fmt, media_cover = _build_media_block_for_url(ext_url, title, cover)
            if media_blk:
                blocks.append(media_blk)
                cover = media_cover or cover
                if media_fmt == "video":
                    fmt = "video"
            elif cover and not any(b.get("type") == "image" for b in md_blocks):
                blocks.append({"type": "image", "imageUrl": cover, "caption": f"!{comm_name}"})

            blocks.extend(md_blocks)
            if not any(b.get("type") in ("text", "quote") for b in blocks):
                summary_line = f"!{comm_name} · {score}↑ · {cmts} Kommentare"
                blocks.append({"type": "text", "text": summary_line})
                lead_body = lead_body or summary_line

            out_links: list[dict] = []
            seen_lu: set[str] = set()
            def _push_lnk(u: str, lbl: str) -> None:
                uk = (u or "").rstrip("/").lower()
                if u and re.match(r"^https?://", u, re.I) and uk not in seen_lu:
                    seen_lu.add(uk)
                    out_links.extend(_adapter_link(u, lbl))
            if ext_url and ext_url != thread_url:
                _push_lnk(ext_url, f"Quelle · {title}")
            if thread_url:
                _push_lnk(thread_url, f"!{comm_name} · Thread ({cmts})")
            for mu, ml in md_links[:3]:
                _push_lnk(mu, ml)

            tags, terms = extract_content_tags(title, lead_body, host, existing_tags=[comm_name.lower()])
            cid = make_cid(f"lemmy:{thread_url or title}")
            meta_str = f"Lemmy · !{comm_name}" + (f" · {cmts} Kommentare" if cmts > 0 else "")
            cards.append({
                "id": f"ad-lm-{cid.split(':')[1]}",
                "cid": cid,
                "pool": "adapter",
                "adapterId": "lemmy",
                "isLiveAdapter": True,
                "isWebLinkStub": bool(ext_url and not media_blk and len(md_blocks) < 2),
                "cluster": f"!{comm_name}",
                "author": f"{creator_name} · !{comm_name}"[:48],
                "initials": "LM",
                "color": "#3d7a56",
                "format": fmt,
                "calmFriendly": True,
                "coverImage": cover or None,
                "title": title,
                "body": lead_body,
                "meta": meta_str,
                "tags": tags[:6],
                "minutesAgo": _parse_minutes_ago(str(post.get("published") or "")),
                "visibility": "public",
                "blocks": blocks[:6],
                "outgoingLinks": out_links,
                "signals": {"text": {"terms": terms, "era": None}},
            })
    except Exception:
        pass
    return cards[:lim]


def _fetch_bandcamp_tralbum_json(band_id: str, tralbum_id: str, tralbum_type: str = "a", *, allow_local_test: bool = False) -> dict | None:
    """Resolve playable Bandcamp MP3 streams & tracklist via Bandcamp's public JSON API (works cleanly on VPS without HTML bot challenges)."""
    bid = re.sub(r"[^0-9]+", "", str(band_id or ""))
    tid = re.sub(r"[^0-9]+", "", str(tralbum_id or ""))
    ttype = "t" if str(tralbum_type or "").strip().lower().startswith("t") else "a"
    if not bid or not tid:
        return None
    u = f"https://bandcamp.com/api/mobile/24/tralbum_details?band_id={bid}&tralbum_type={ttype}&tralbum_id={tid}"
    raw, ctype, _ = fetch_url_bytes(u, allow_local_test=allow_local_test)
    body = json.loads(decode_bytes(raw, ctype))
    if not isinstance(body, dict):
        return None
    raw_tracks = [tr for tr in (body.get("tracks") or []) if isinstance(tr, dict)]
    tracks_out: list[dict] = []
    for idx, tr in enumerate(raw_tracks):
        smap = tr.get("streaming_url") if isinstance(tr.get("streaming_url"), dict) else {}
        mp3_u = str(smap.get("mp3-128") or smap.get("mp3-v0") or "").strip()
        if not re.match(r"^https?://", mp3_u, re.I):
            continue
        dur = max(10, int(round(float(tr.get("duration") or 180))))
        ttl = clean_ws(str(tr.get("title") or body.get("title") or f"Track {idx + 1}"))[:80]
        tracks_out.append({
            "title": ttl,
            "durationSec": dur,
            "audioUrl": proxy_audio_url(mp3_u),
            "directAudioUrl": mp3_u,
        })
    if not tracks_out:
        if raw_tracks:
            return {
                "ok": False,
                "adapter": "bandcamp",
                "streamDisabled": True,
                "reason": "streaming_disabled",
                "trackCount": len(raw_tracks),
                "isPurchasable": bool(body.get("is_purchasable")),
                "error": "Kostenloses Streaming ist für dieses Bandcamp-Release vom Artist deaktiviert (Kauf-Release)",
            }
        return None
    tags_out: list[str] = []
    for tg in body.get("tags") or []:
        if isinstance(tg, dict):
            tn = _slug_tag(str(tg.get("norm_name") or tg.get("name") or ""))
            if tn and tn not in tags_out:
                tags_out.append(tn)
    t0 = tracks_out[0]
    return {
        "ok": True,
        "adapter": "bandcamp",
        "audioUrl": t0["audioUrl"],
        "directAudioUrl": t0["directAudioUrl"],
        "durationSec": t0["durationSec"],
        "label": t0["title"],
        "trackCount": len(tracks_out),
        "tracks": tracks_out[:24],
        "tags": tags_out[:6],
    }


def _lookup_bandcamp_ids_from_url(source_url: str, *, allow_local_test: bool = False) -> tuple[str, str, str]:
    """Resolve (band_id, tralbum_id, tralbum_type) for a Bandcamp album/track URL via public JSON autocomplete."""
    try:
        pu = urllib.parse.urlparse(source_url)
        slug_parts = [p for p in (pu.path or "").split("/") if p]
        host_sub = (pu.hostname or "").split(".")[0]
        q_hint = clean_ws(f"{host_sub.replace('-', ' ')} {(slug_parts[-1] if slug_parts else '').replace('-', ' ')}")[:80]
        if not q_hint:
            return ("", "", "")
        qs = urllib.parse.urlencode({"q": q_hint, "param_with_locations": "true"})
        raw, ctype, _ = fetch_url_bytes(f"https://bandcamp.com/api/fuzzysearch/2/app_autocomplete?{qs}", allow_local_test=allow_local_test)
        rows = (json.loads(decode_bytes(raw, ctype)) or {}).get("results") or []
        norm_target = source_url.rstrip("/").lower()
        for r in rows:
            if not isinstance(r, dict) or r.get("type") not in ("a", "t"):
                continue
            ru = re.sub(r"^https?://[^/]+(?=https?://)", "", str(r.get("url") or "")).split("?", 1)[0].rstrip("/").lower()
            if ru == norm_target or (slug_parts and slug_parts[-1].lower() in ru):
                return (str(r.get("band_id") or ""), str(r.get("id") or ""), str(r.get("type") or "a"))
    except Exception:
        pass
    return ("", "", "")


def refresh_adapter_audio_url(
    adapter: str,
    track_id: str = "",
    source_url: str = "",
    *,
    band_id: str = "",
    tralbum_id: str = "",
    tralbum_type: str = "",
    allow_local_test: bool = False,
) -> dict:
    """Self-healing audio URL resolver for full-length track streams (Audius, Bandcamp)."""
    aid = (adapter or "").strip().lower()
    if aid == "audius":
        tid = re.sub(r"[^a-zA-Z0-9_-]+", "", (track_id or "").strip())
        tr: dict = {}
        if not tid and source_url and re.match(r"^https?://(?:www\.)?audius\.co/", source_url.strip(), re.I):
            r_raw, r_ctype, _ = fetch_url_bytes(
                f"https://api.audius.co/v1/resolve?url={urllib.parse.quote(source_url.strip(), safe='')}",
                allow_local_test=allow_local_test,
            )
            r_payload = json.loads(decode_bytes(r_raw, r_ctype))
            r_data = r_payload.get("data") if isinstance(r_payload, dict) else None
            if isinstance(r_data, list) and r_data:
                r_data = r_data[0]
            if isinstance(r_data, dict):
                tr = r_data
                tid = re.sub(r"[^a-zA-Z0-9_-]+", "", str(r_data.get("id") or "").strip())
        if not tid:
            raise ValueError("Audius Track-ID fehlt")
        if not tr:
            raw, ctype, _ = fetch_url_bytes(f"https://api.audius.co/v1/tracks/{tid}", allow_local_test=allow_local_test)
            payload = json.loads(decode_bytes(raw, ctype))
            tr = payload.get("data") if isinstance(payload, dict) and isinstance(payload.get("data"), dict) else {}
        dur = max(15, int(tr.get("duration") or 180))
        stream_raw = f"https://api.audius.co/v1/tracks/{urllib.parse.quote(tid, safe='')}/stream"
        return {
            "ok": True,
            "adapter": "audius",
            "trackId": tid,
            "audioUrl": proxy_audio_url(stream_raw),
            "durationSec": dur,
            "label": clean_ws(str(tr.get("title") or ""))[:90],
        }
    if aid == "bandcamp":
        disabled_res: dict | None = None
        # 1. Preferred path: Bandcamp public JSON tralbum_details (works on both VPS & localhost!)
        if band_id and tralbum_id:
            try:
                jres = _fetch_bandcamp_tralbum_json(band_id, tralbum_id, tralbum_type or "a", allow_local_test=allow_local_test)
                if jres and (jres.get("ok") or jres.get("streamDisabled")):
                    return jres
            except Exception:
                pass
        u = (source_url or "").strip()
        if not re.match(r"^https?://", u, re.I):
            raise ValueError("Bandcamp-URL fehlt")
        # 2. Try HTML metadata extraction (fast on residential localhost & offline fixture tests)
        try:
            raw, ctype, final_u = fetch_url_bytes(u, allow_local_test=allow_local_test)
            meta = extract_bandcamp_metadata(decode_bytes(raw, ctype), final_u)
            if meta.get("tracks"):
                t0 = meta["tracks"][0]
                return {
                    "ok": True,
                    "adapter": "bandcamp",
                    "audioUrl": t0["audioUrl"],
                    "directAudioUrl": t0.get("directAudioUrl") or "",
                    "durationSec": t0["durationSec"],
                    "label": t0["title"],
                    "trackCount": len(meta["tracks"]),
                    "tracks": meta["tracks"][:24],
                    "tags": meta.get("tags", []),
                }
            if int(meta.get("trackCount") or 0) > 0:
                disabled_res = {
                    "ok": False,
                    "adapter": "bandcamp",
                    "streamDisabled": True,
                    "reason": "streaming_disabled",
                    "trackCount": int(meta["trackCount"]),
                    "error": "Kostenloses Streaming ist für dieses Bandcamp-Release vom Artist deaktiviert (Kauf-Release)",
                }
        except Exception:
            pass
        # 3. Fallback via public JSON autocomplete -> tralbum_details (handles pasted Bandcamp URLs on VPS!)
        bid2, tid2, ttype2 = _lookup_bandcamp_ids_from_url(u, allow_local_test=allow_local_test)
        if bid2 and tid2:
            jres2 = _fetch_bandcamp_tralbum_json(bid2, tid2, ttype2, allow_local_test=allow_local_test)
            if jres2 and (jres2.get("ok") or jres2.get("streamDisabled")):
                return jres2
        if disabled_res:
            return disabled_res
        raise ValueError("Kein direkter Bandcamp-Stream auf dieser Seite gefunden")
    raise ValueError(f"Audio-Refresh für Adapter '{aid}' nicht unterstützt")


def _build_audio_match_queries(query: str) -> list[str]:
    """Normalize Discogs/MusicBrainz titles into progressive clean search queries (strips parens, years, LP/EP noise & dup artist)."""
    raw = clean_ws(query)[:140]
    if not raw:
        return []
    # Remove parentheticals & bracketed format/year tags like (2021, Vinyl, LP, Album, Deluxe)
    no_parens = re.sub(r"\s*[\(\[][^\)\]]*[\)\]]", " ", raw)
    # Remove standalone release-format noise tokens
    no_noise = re.sub(r"\b(vinyl|lp|ep|cd|cassette|album|single|deluxe|remaster(?:ed)?|edition|reissue|discogs|musicbrainz)\b", " ", no_parens, flags=re.I)
    # Split on separators like " - ", " — ", " – ", " / "
    parts = [clean_ws(p) for p in re.split(r"\s+[-—–/|]\s+", no_noise) if clean_ws(p)]
    cands: list[str] = []
    def add_cand(s: str):
        c = clean_ws(re.sub(r"[\"“”„]+", " ", s))[:90]
        if len(c) >= 2 and c.lower() not in {x.lower() for x in cands}:
            cands.append(c)

    if len(parts) >= 2:
        # Deduplicate repeated artist prefix (e.g. "Pink Siifu Pink Siifu - GUMBO'!" -> "Pink Siifu" + "GUMBO'!")
        a0, t0 = parts[0], parts[1]
        words_a = a0.split()
        if len(words_a) >= 2 and len(words_a) % 2 == 0:
            half = len(words_a) // 2
            if " ".join(words_a[:half]).lower() == " ".join(words_a[half:]).lower():
                a0 = " ".join(words_a[:half])
        elif t0.lower().startswith(a0.lower() + " "):
            t0 = clean_ws(t0[len(a0):])
        add_cand(f"{a0} {t0}")
        t_short = " ".join(t0.split()[:3])
        if t_short and t_short != t0:
            add_cand(f"{a0} {t_short}")
        add_cand(a0)
    else:
        single = clean_ws(no_noise)
        words = single.split()
        # Deduplicate leading duplicated 2-word artist prefix ("Pink Siifu Pink Siifu Gumbo")
        if len(words) >= 4 and " ".join(words[:2]).lower() == " ".join(words[2:4]).lower():
            words = words[2:]
        elif len(words) >= 2 and words[0].lower() == words[1].lower():
            words = words[1:]
        add_cand(" ".join(words))
        if len(words) > 3:
            add_cand(" ".join(words[:3]))
        if len(words) >= 2:
            add_cand(" ".join(words[:2]))
    add_cand(raw)
    return cands[:4]


def _query_tokens_overlap(query: str, text: str) -> bool:
    """Ensure fuzzy audio fallback matches share meaningful artist/title tokens (avoid unrelated hits)."""
    stop = {"the", "and", "feat", "with", "from", "remaster", "remastered", "deluxe", "edition", "album", "single", "vinyl", "audio", "official", "video", "track", "mix", "original"}
    q_toks = [t for t in re.findall(r"[a-z0-9äöüß]{2,}", (query or "").lower()) if t not in stop]
    if not q_toks:
        return True
    hay = (text or "").lower()
    hits = sum(1 for t in set(q_toks) if t in hay)
    return hits >= (2 if len(set(q_toks)) >= 3 else 1)


def _fetch_discogs_release_videos(
    source_url: str,
    keys: dict | None = None,
    *,
    allow_local_test: bool = False,
) -> list[dict]:
    """Fetch curated YouTube tracks from a Discogs release (with automatic fallback to its master release)."""
    m = re.search(r"discogs\.com/(?:[a-z]{2}/)?(release|master)s?/(\d+)", str(source_url or ""), re.I)
    if not m:
        return []
    kind = m.group(1).lower()
    rec_id = m.group(2)
    token = str((keys or {}).get("discogs") or "").strip()
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Discogs token={token}"

    def _extract_tracks(payload: dict) -> list[dict]:
        tracks: list[dict] = []
        seen: set[str] = set()
        for v in (payload.get("videos") or []):
            if not isinstance(v, dict) or v.get("embed") is False:
                continue
            vid = extract_youtube_video_id(str(v.get("uri") or ""))
            if not vid or vid in seen:
                continue
            seen.add(vid)
            title = clean_ws(str(v.get("title") or ""))[:84] or "Track"
            dur = max(0, int(v.get("duration") or 0))
            tracks.append({
                "videoId": vid,
                "label": title,
                "durationSec": dur,
                "embedUrl": f"https://www.youtube-nocookie.com/embed/{vid}?rel=0",
                "posterUrl": proxy_image_url(f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"),
            })
            if len(tracks) >= 12:
                break
        return tracks

    try:
        raw, ctype, _ = fetch_url_bytes(
            f"https://api.discogs.com/{kind}s/{rec_id}",
            allow_local_test=allow_local_test,
            extra_headers=headers,
        )
        data = json.loads(decode_bytes(raw, ctype))
        if not isinstance(data, dict):
            return []
        tracks = _extract_tracks(data)
        if tracks:
            return tracks
        master_id = data.get("master_id")
        if kind == "release" and master_id:
            raw_m, ctype_m, _ = fetch_url_bytes(
                f"https://api.discogs.com/masters/{master_id}",
                allow_local_test=allow_local_test,
                extra_headers=headers,
            )
            mdata = json.loads(decode_bytes(raw_m, ctype_m))
            if isinstance(mdata, dict):
                return _extract_tracks(mdata)
    except Exception:
        return []
    return []


def match_audio_for_query(
    query: str,
    *,
    source_url: str = "",
    keys: dict | None = None,
    allow_local_test: bool = False,
) -> dict:
    """1-click full-length audio/track bridge: Local Media -> Discogs Release Videos -> Audius -> YouTube API -> Archive Audio."""
    cands = _build_audio_match_queries(query)
    if not cands:
        raise ValueError("Suchbegriff fehlt")
    keys_map = keys if isinstance(keys, dict) else {}

    # 1. Instant local match in user's own local media library (if configured — 100% private, 0ms latency)
    for cq in cands[:2]:
        try:
            cards = _adapter_local_media(cq, 2, {}, allow_local_test=allow_local_test)
            for c in cards:
                ab = next((b for b in (c.get("blocks") or []) if b.get("type") == "audio" and b.get("audioUrl")), None)
                if ab:
                    return {
                        "ok": True,
                        "adapter": "local_media",
                        "isLocalMediaFile": True,
                        "matchedTitle": c.get("title", ""),
                        "matchedAuthor": c.get("author", ""),
                        "audioBlock": ab,
                    }
        except Exception:
            continue

    # 2. Privacy-First: Try Audius (100% proxy-safe full MP3 streams, zero IP leak) BEFORE any direct external embed!
    for cq in cands[:2]:
        try:
            cards = _adapter_audius(cq, 3, {}, allow_local_test=allow_local_test)
            for c in cards:
                if not _query_tokens_overlap(cq, f"{c.get('author', '')} {c.get('title', '')}"):
                    continue
                ab = next((b for b in (c.get("blocks") or []) if b.get("type") == "audio" and b.get("audioUrl")), None)
                if ab:
                    return {
                        "ok": True,
                        "adapter": "audius",
                        "matchedTitle": c.get("title", ""),
                        "matchedAuthor": c.get("author", ""),
                        "audioBlock": ab,
                    }
        except Exception:
            continue

    # 3. Privacy-First: Internet Archive Audio (100% proxy-safe uploads, verified token overlap)
    try:
        cards = _adapter_archive_audio(cands[0], 3, {}, allow_local_test=allow_local_test)
        for c in cards:
            if not _query_tokens_overlap(cands[0], f"{c.get('author', '')} {c.get('title', '')}"):
                continue
            ab = next((b for b in (c.get("blocks") or []) if b.get("type") == "audio" and (b.get("audioUrl") or b.get("archiveIdentifier"))), None)
            if ab:
                return {
                    "ok": True,
                    "adapter": "archive_audio",
                    "matchedTitle": c.get("title", ""),
                    "matchedAuthor": c.get("author", ""),
                    "audioBlock": ab,
                }
    except Exception:
        pass

    # 4. External Embed Fallback (requires explicit user click on privacy facade!): Discogs release videos -> YouTube
    if source_url and "discogs.com" in source_url.lower():
        dg_tracks = _fetch_discogs_release_videos(source_url, keys_map, allow_local_test=allow_local_test)
        if dg_tracks:
            primary = next((t for t in dg_tracks if int(t.get("durationSec") or 0) >= 45), dg_tracks[0])
            vblk = {
                "type": "video",
                "provider": "youtube",
                "videoId": primary["videoId"],
                "embedUrl": primary["embedUrl"],
                "posterUrl": primary.get("posterUrl") or "",
                "durationSec": primary.get("durationSec") or 0,
                "label": primary["label"],
                "sourceAdapter": "discogs",
            }
            if len(dg_tracks) > 1:
                vblk["tracks"] = dg_tracks
            return {
                "ok": True,
                "adapter": "discogs",
                "directExternal": True,
                "matchedTitle": primary["label"],
                "matchedAuthor": "",
                "trackCount": len(dg_tracks),
                "videoBlock": vblk,
            }

    # 5. YouTube Data API v3 (optional key — returned as locked Click-to-Load privacy facade!)
    if str(keys_map.get("youtube") or "").strip():
        for cq in cands[:2]:
            try:
                yt_cards = _adapter_youtube(cq, 4, keys_map, allow_local_test=allow_local_test)
                yt_tracks: list[dict] = []
                for c in yt_cards:
                    vb = next((b for b in (c.get("blocks") or []) if b.get("type") == "video" and b.get("videoId")), None)
                    if vb:
                        yt_tracks.append({
                            "videoId": vb["videoId"],
                            "label": clean_ws(str(c.get("title") or vb.get("label") or ""))[:84],
                            "durationSec": int(vb.get("durationSec") or 0),
                            "embedUrl": vb.get("embedUrl") or f"https://www.youtube-nocookie.com/embed/{vb['videoId']}?rel=0",
                            "posterUrl": vb.get("posterUrl") or c.get("coverImage") or "",
                        })
                if yt_tracks:
                    primary = yt_tracks[0]
                    vblk = {
                        "type": "video",
                        "provider": "youtube",
                        "videoId": primary["videoId"],
                        "embedUrl": primary["embedUrl"],
                        "posterUrl": primary.get("posterUrl") or "",
                        "durationSec": primary.get("durationSec") or 0,
                        "label": primary["label"],
                        "sourceAdapter": "youtube",
                    }
                    if len(yt_tracks) > 1:
                        vblk["tracks"] = yt_tracks
                    return {
                        "ok": True,
                        "adapter": "youtube",
                        "directExternal": True,
                        "matchedTitle": primary["label"],
                        "matchedAuthor": yt_cards[0].get("author", "") if yt_cards else "",
                        "trackCount": len(yt_tracks),
                        "videoBlock": vblk,
                    }
            except Exception:
                continue

    # 6. If user has Discogs token and card wasn't already from Discogs (e.g. MusicBrainz), resolve via Discogs search -> release videos
    if str(keys_map.get("discogs") or "").strip() and "discogs.com" not in (source_url or "").lower():
        try:
            dg_cards = _adapter_discogs(cands[0], 2, keys_map, allow_local_test=allow_local_test)
            for dc in dg_cards:
                d_url = next((l.get("url") for l in (dc.get("outgoingLinks") or []) if isinstance(l, dict) and l.get("url")), "")
                if d_url:
                    dg_tracks = _fetch_discogs_release_videos(d_url, keys_map, allow_local_test=allow_local_test)
                    if dg_tracks:
                        primary = next((t for t in dg_tracks if int(t.get("durationSec") or 0) >= 45), dg_tracks[0])
                        vblk = {
                            "type": "video",
                            "provider": "youtube",
                            "videoId": primary["videoId"],
                            "embedUrl": primary["embedUrl"],
                            "posterUrl": primary.get("posterUrl") or "",
                            "durationSec": primary.get("durationSec") or 0,
                            "label": primary["label"],
                            "sourceAdapter": "discogs",
                        }
                        if len(dg_tracks) > 1:
                            vblk["tracks"] = dg_tracks
                        return {
                            "ok": True,
                            "adapter": "discogs",
                            "matchedTitle": primary["label"],
                            "matchedAuthor": dc.get("author", ""),
                            "trackCount": len(dg_tracks),
                            "videoBlock": vblk,
                        }
        except Exception:
            pass

    has_yt = bool(str(keys_map.get("youtube") or "").strip())
    err_msg = (
        "Kein passender Stream bei Lokal / Discogs / Audius / YouTube / Archive gefunden"
        if has_yt
        else "Kein direkter Stream gefunden (Tipp: YouTube API-Key unter Quellen → API-Keys eintragen)"
    )
    return {"ok": False, "error": err_msg}


def check_copyright_reference(query: str, *, allow_local_test: bool = False) -> dict:
    """Pre-publish helper: suggests official Bandcamp/Discogs/MusicBrainz links & checks if a known commercial release matches."""
    cands = _build_audio_match_queries(query)
    clean_q = cands[0] if cands else clean_ws(query)[:100]
    if not clean_q:
        return {"ok": True, "matched": False, "query": "", "suggestedLinks": []}
    q_enc = urllib.parse.quote(clean_q)
    suggested = [
        {"label": f"Bandcamp · {clean_q[:40]}", "url": f"https://bandcamp.com/search?q={q_enc}", "provider": "bandcamp"},
        {"label": f"Discogs · {clean_q[:40]}", "url": f"https://www.discogs.com/search/?q={q_enc}", "provider": "discogs"},
        {"label": f"YouTube · {clean_q[:40]}", "url": f"https://www.youtube.com/results?search_query={q_enc}", "provider": "youtube"},
    ]
    matched = False
    match_label = ""
    try:
        raw, ctype, _ = fetch_url_bytes(
            f"https://musicbrainz.org/ws/2/recording/?query={q_enc}&limit=1&fmt=json",
            allow_local_test=allow_local_test,
            extra_headers={"Accept": "application/json"},
        )
        payload = json.loads(decode_bytes(raw, ctype))
        recs = payload.get("recordings") or []
        if recs and isinstance(recs[0], dict):
            score = int(recs[0].get("score") or 0)
            if score >= 82:
                matched = True
                rid = str(recs[0].get("id") or "")
                rtitle = clean_ws(str(recs[0].get("title") or ""))
                ac = recs[0].get("artist-credit") or []
                rart = clean_ws(str(ac[0].get("name") or "")) if ac and isinstance(ac[0], dict) else ""
                match_label = f"{rart} — {rtitle}".strip(" —")
                if rid:
                    suggested.insert(0, {
                        "label": f"MusicBrainz · {match_label[:48]}",
                        "url": f"https://musicbrainz.org/recording/{urllib.parse.quote(rid, safe='')}",
                        "provider": "musicbrainz",
                    })
    except Exception:
        pass
    return {
        "ok": True,
        "matched": matched,
        "matchLabel": match_label,
        "query": clean_q,
        "suggestedLinks": suggested[:4],
    }


def _normalize_dedupe_str(text: str) -> str:
    """Normalize title/artist for cross-source deduplication (strips diacritics, years, parens, LP/EP noise & punctuation)."""
    s = unicodedata.normalize("NFKD", clean_ws(text or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"\s*[\(\[][^\)\]]*[\)\]]", " ", s)
    s = re.sub(r"\b(vinyl|lp|ep|cd|cassette|album|single|deluxe|remaster(?:ed)?|edition|reissue|official|video|audio|hd|4k|feat\.?|ft\.?)\b", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _canonical_dedupe_url(url: str) -> str:
    try:
        p = urllib.parse.urlparse((url or "").strip())
        if p.scheme not in ("http", "https") or not p.hostname:
            return ""
        host = p.hostname.lower().replace("www.", "").replace("m.", "")
        path = re.sub(r"/+$", "", p.path or "")
        return f"{host}{path}"
    except Exception:
        return ""


def _card_dedupe_keys(card: dict) -> list[str]:
    """Compute stable cross-adapter fingerprint keys (canonical URL + normalized artist/title release key)."""
    keys: list[str] = []
    for lnk in (card.get("outgoingLinks") or [])[:2]:
        if isinstance(lnk, dict) and lnk.get("url"):
            cu = _canonical_dedupe_url(str(lnk["url"]))
            if cu and len(cu) > 10:
                keys.append(f"url::{cu}")
    raw_title = str(card.get("title") or "").strip()
    raw_author = str(card.get("author") or "").strip()
    generic_auth = bool(re.match(r"^(discogs|musicbrainz|bandcamp|audius|nina|internet archive|unbekannt|lokal|webradio|mixcloud|web)$", raw_author, re.I))
    # Split "Artist - Title" if artist is embedded in title
    a_part, t_part = raw_author, raw_title
    extracted_artist = False
    m_split = re.split(r"\s+[-—–]\s+", raw_title, maxsplit=1)
    if len(m_split) == 2 and (generic_auth or not raw_author or _normalize_dedupe_str(m_split[0]) == _normalize_dedupe_str(raw_author)):
        a_part, t_part = m_split[0], m_split[1]
        extracted_artist = True
    na = _normalize_dedupe_str(a_part) if (extracted_artist or not generic_auth) else ""
    nt = _normalize_dedupe_str(t_part)
    if na and nt and len(nt) >= 3:
        keys.append(f"rel::{na}::{nt}")
    elif nt and len(nt) >= 8:
        fmt = str(card.get("format") or "any").lower()
        keys.append(f"title::{fmt}::{nt}")
    return list(dict.fromkeys(keys))


def _card_has_playable_media(card: dict) -> bool:
    for b in (card.get("blocks") or []):
        if not isinstance(b, dict):
            continue
        if b.get("type") == "audio" and (b.get("audioUrl") or b.get("archiveIdentifier")):
            return True
        if b.get("type") == "video" and (b.get("videoUrl") or b.get("embedUrl")):
            return True
    return False


def _card_source_key(card: dict) -> str:
    """Stable normalized source/platform/outlet key (e.g. 'bandcamp', 'audius', 'tagesschau.de', 'local_media')."""
    aid = str(card.get("adapterId") or "").strip().lower()
    if aid:
        return aid
    for lnk in (card.get("outgoingLinks") or [])[:2]:
        if isinstance(lnk, dict) and lnk.get("url"):
            try:
                host = (urllib.parse.urlparse(str(lnk["url"])).hostname or "").lower()
                host = re.sub(r"^(www\.|m\.)", "", host)
                if host == "bandcamp.com" or host.endswith(".bandcamp.com"):
                    return "bandcamp"
                if host.endswith("discogs.com"):
                    return "discogs"
                if host.endswith("audius.co"):
                    return "audius"
                if host.endswith("soundcloud.com"):
                    return "soundcloud"
                if host.endswith("mixcloud.com"):
                    return "mixcloud"
                if host in ("youtu.be", "youtube.com") or host.endswith(".youtube.com"):
                    return "youtube"
                if host:
                    return host
            except Exception:
                pass
    cl = re.sub(r"[^a-z0-9äöüß.-]+", "_", str(card.get("cluster") or card.get("author") or "source").strip().lower()).strip("_")
    return cl or "source"


def _make_card_edition(card: dict) -> dict:
    """Capture a single platform/outlet edition snapshot for multi-source switching & source preference memory."""
    blks = [b for b in (card.get("blocks") or []) if isinstance(b, dict)]
    aud_blks = [dict(b) for b in blks if b.get("type") == "audio" and (b.get("audioUrl") or b.get("archiveIdentifier"))][:5]
    vid_blks = [dict(b) for b in blks if b.get("type") == "video" and (b.get("videoUrl") or b.get("embedUrl"))][:2]
    first_url = ""
    for l in (card.get("outgoingLinks") or []):
        if isinstance(l, dict) and l.get("url"):
            first_url = str(l["url"])
            break
    skey = _card_source_key(card)
    label = str(card.get("cluster") or card.get("author") or skey).strip()[:48] or skey
    return {
        "sourceKey": skey,
        "label": label,
        "adapterId": str(card.get("adapterId") or ""),
        "url": first_url,
        "title": str(card.get("title") or "")[:140],
        "author": str(card.get("author") or "")[:64],
        "meta": str(card.get("meta") or label)[:80],
        "body": str(card.get("body") or "")[:320],
        "coverImage": str(card.get("coverImage") or ""),
        "audioBlocks": aud_blks,
        "videoBlocks": vid_blks,
        "isLocalMediaFile": bool(card.get("isLocalMediaFile")),
    }


def _merge_duplicate_cards(primary: dict, incoming: dict) -> dict:
    """Merge duplicate hits across sources into one enriched card (keeps playable audio/video, cover, tags, links & full editions[])."""
    p_play = _card_has_playable_media(primary)
    i_play = _card_has_playable_media(incoming)

    # Preserve structured multi-platform editions before mutating primary blocks
    editions = list(primary.get("editions") or [])
    if not editions:
        editions.append(_make_card_edition(primary))
    in_ed = _make_card_edition(incoming)
    in_cu = _canonical_dedupe_url(in_ed.get("url") or "")
    dup_ed_idx = next(
        (
            idx
            for idx, ed in enumerate(editions)
            if isinstance(ed, dict)
            and (
                (in_cu and _canonical_dedupe_url(ed.get("url") or "") == in_cu)
                or (ed.get("sourceKey") == in_ed.get("sourceKey") and not in_cu)
            )
        ),
        None,
    )
    if dup_ed_idx is None:
        editions.append(in_ed)
    else:
        # Enrich existing edition if incoming carries playable media or cover
        prev_ed = editions[dup_ed_idx]
        if not prev_ed.get("audioBlocks") and in_ed.get("audioBlocks"):
            prev_ed["audioBlocks"] = in_ed["audioBlocks"]
        if not prev_ed.get("videoBlocks") and in_ed.get("videoBlocks"):
            prev_ed["videoBlocks"] = in_ed["videoBlocks"]
        if not prev_ed.get("coverImage") and in_ed.get("coverImage"):
            prev_ed["coverImage"] = in_ed["coverImage"]

    # Prefer playable audio/video source as visual/media lead; if primary is metadata-only (Discogs/MB) and incoming plays, promote incoming media!
    p_blocks = list(primary.get("blocks") or [])
    i_blocks = list(incoming.get("blocks") or [])
    promoted_incoming = False
    if not p_play and i_play:
        play_blks = [b for b in i_blocks if isinstance(b, dict) and b.get("type") in ("audio", "video")]
        if play_blks:
            p_blocks = play_blks + p_blocks
            primary["blocks"] = p_blocks
            if incoming.get("format") in ("audio", "video"):
                primary["format"] = incoming["format"]
            if incoming.get("isLocalMediaFile"):
                primary["isLocalMediaFile"] = True
                primary["visibility"] = "local"
            primary["canLookupAudio"] = False
            promoted_incoming = True
    # Fill missing cover image
    if not primary.get("coverImage") and incoming.get("coverImage"):
        primary["coverImage"] = incoming["coverImage"]
        if not any(isinstance(b, dict) and b.get("type") in ("image", "gallery") for b in p_blocks):
            p_blocks.insert(0, {"type": "image", "imageUrl": incoming["coverImage"], "caption": primary.get("title") or ""})
            primary["blocks"] = p_blocks
    # Union tags (up to 8)
    merged_tags = list(dict.fromkeys([*(primary.get("tags") or []), *(incoming.get("tags") or [])]))
    primary["tags"] = merged_tags[:8]
    # Union outgoing links (deduplicated by canonical URL)
    links = list(primary.get("outgoingLinks") or [])
    seen_urls = {_canonical_dedupe_url(str(l.get("url") or "")) for l in links if isinstance(l, dict)}
    for l in (incoming.get("outgoingLinks") or []):
        if isinstance(l, dict) and l.get("url"):
            cu = _canonical_dedupe_url(str(l["url"]))
            if cu and cu not in seen_urls:
                seen_urls.add(cu)
                links.append(l)
    primary["outgoingLinks"] = links[:8]
    primary["editions"] = editions[:8]
    if promoted_incoming or not primary.get("activeEditionKey"):
        primary["activeEditionKey"] = in_ed["sourceKey"] if promoted_incoming else editions[0]["sourceKey"]
    # Track merged provenance clearly
    src_a = str(primary.get("cluster") or primary.get("adapterId") or "").strip()
    src_b = str(incoming.get("cluster") or incoming.get("adapterId") or "").strip()
    merged_from = list(dict.fromkeys([*(primary.get("mergedSources") or ([src_a] if src_a else [])), *([src_b] if src_b else [])]))
    if len(merged_from) >= 2:
        primary["mergedSources"] = merged_from
        if src_b and src_b.lower() not in str(primary.get("meta") or "").lower():
            primary["meta"] = f"{primary.get('meta') or src_a} + {src_b}"[:80]
    return primary


ADAPTER_HANDLERS = {
    "local_media": _adapter_local_media,
    "audius": _adapter_audius,
    "bandcamp": _adapter_bandcamp,
    "nina": _adapter_nina,
    "archive_audio": _adapter_archive_audio,
    "radio_browser": _adapter_radio_browser,
    "mixcloud": _adapter_mixcloud,
    "musicbrainz": _adapter_musicbrainz,
    "discogs": _adapter_discogs,
    "freesound": _adapter_freesound,
    "arena": _adapter_arena,
    "wikimedia": _adapter_wikimedia,
    "artic": _adapter_artic,
    "cleveland_art": _adapter_cleveland_art,
    "nasa": _adapter_nasa,
    "openverse": _adapter_openverse,
    "archive_video": _adapter_archive_video,
    "peertube": _adapter_peertube,
    "dailymotion": _adapter_dailymotion,
    "youtube": _adapter_youtube,
    "openlibrary": _adapter_openlibrary,
    "arxiv": _adapter_arxiv,
    "smallweb": _adapter_smallweb,
    "marginalia": _adapter_marginalia,
    "discourse": _adapter_discourse,
    "lemmy": _adapter_lemmy,
}

DEFAULT_ADAPTERS = ["arxiv", "openlibrary", "wikimedia", "smallweb", "archive_audio"]


def query_source_adapters(
    adapters: list[str],
    query: str,
    *,
    tags: list[str] | None = None,
    limit_per_adapter: int = 6,
    keys: dict | None = None,
    allow_local_test: bool = False,
) -> dict:
    clean_q = clean_ws(query)
    if not clean_q and tags:
        clean_q = " ".join(clean_ws(str(t)).lstrip("#") for t in tags[:3] if str(t).strip())
    if not clean_q:
        raise ValueError("Suchbegriff oder Seed-Tags fehlen zum Graben")
    selected = [a for a in (adapters or DEFAULT_ADAPTERS) if a in ADAPTER_HANDLERS]
    if not selected:
        selected = list(DEFAULT_ADAPTERS)
    lim = max(1, min(12, int(limit_per_adapter or 6)))
    all_cards: list[dict] = []
    seen_ids: set[str] = set()
    dedupe_index: dict[str, dict] = {}
    deduped_count = 0
    reports: list[dict] = []
    q_tokens = [
        tok for tok in re.findall(r"[a-zäöüß0-9]{3,}", clean_q.lower())
        if tok not in _QUERY_STOPWORDS
    ]
    # v117: For 2–3 word entity/name queries (e.g. "billy woods", "pink siifu", "slavoj žižek") where tokens are
    # not just broad genre tags, require ALL tokens (or exact phrase) so random single-word hits never pollute the desk!
    is_strict_entity_query = (
        2 <= len(q_tokens) <= 3
        and not all(tok in _CTX_KNOWN_CONCEPT_TAGS for tok in q_tokens)
    )
    anchor_tag_set = {
        clean_ws(str(t)).lstrip("#").lower()
        for t in (tags or [])
        if str(t).strip() and len(str(t).strip()) >= 2
    }

    def _card_search_hay(card: dict) -> str:
        return f"{card.get('title', '')} {card.get('author', '')} {card.get('body', '')} {' '.join(card.get('tags') or [])}".lower()

    for aid in selected:
        fn = ADAPTER_HANDLERS[aid]
        try:
            got = fn(clean_q, lim, keys or {}, allow_local_test=allow_local_test)
            # v84/v117: Universal query relevance guard across remote adapters
            if clean_q and got and aid not in ("radio_browser", "local_media"):
                if is_strict_entity_query:
                    phrase_low = clean_q.lower()
                    strict_got = [
                        c for c in got
                        if phrase_low in _card_search_hay(c)
                        or all(tok in _card_search_hay(c) for tok in q_tokens)
                    ]
                    got = strict_got
                else:
                    rel_got = [
                        c for c in got
                        if _query_matches_text(clean_q, _card_search_hay(c))
                    ]
                    if rel_got or aid in ("peertube", "archive_video", "dailymotion", "youtube"):
                        got = rel_got
            added = 0
            merged = 0
            filtered_broken = 0
            for c in got:
                normalize_editorial_card(c)
                if c.get("editorialTier") == "broken":
                    filtered_broken += 1
                    continue
                if c["id"] in seen_ids:
                    continue
                dkeys = _card_dedupe_keys(c)
                existing = next((dedupe_index[k] for k in dkeys if k in dedupe_index), None)
                if existing is not None:
                    _merge_duplicate_cards(existing, c)
                    for k in dkeys:
                        dedupe_index.setdefault(k, existing)
                    merged += 1
                    deduped_count += 1
                    continue
                seen_ids.add(c["id"])
                all_cards.append(c)
                for k in dkeys:
                    dedupe_index[k] = c
                added += 1
            rep = {"adapter": aid, "ok": True, "count": added}
            if merged:
                rep["merged"] = merged
            if filtered_broken:
                rep["filteredBroken"] = filtered_broken
            reports.append(rep)
        except Exception as exc:
            reports.append({"adapter": aid, "ok": False, "count": 0, "error": str(exc)})
    if all_cards and (is_strict_entity_query or anchor_tag_set):
        phrase_low = clean_q.lower()
        def _rank_card(c: dict) -> tuple[int, int]:
            hay = _card_search_hay(c)
            exact_bonus = 2 if phrase_low and phrase_low in hay else 0
            ctx_hits = sum(1 for at in anchor_tag_set if at in hay)
            return (exact_bonus, ctx_hits)
        all_cards.sort(key=_rank_card, reverse=True)
    return {"query": clean_q, "cards": all_cards, "reports": reports, "deduped": deduped_count}


# ==================== CONTEXT-PORTAL & SILENT GRAPH-BRIDGE ENGINE (v81b) ====================
# Deterministic negation-first context parsing, cached 1-hop MusicBrainz graph traversal,
# and cross-context (not siloed by medium) intersection diving with strict long-form caps.

CTX_MAX_ANCHORS = 4
CTX_MAX_INCLUDE = 4
CTX_MAX_INFERRED = 3
CTX_MAX_EXCLUDE = 6
CTX_LONG_FORM_CHARS = 180

_CTX_KNOWN_CONCEPT_TAGS = {
    "poetry", "lyrik", "gedichte", "spoken-word", "spoken", "dub", "ambient", "jazz",
    "jazz-rap", "hip-hop", "hiphop", "rap", "soul", "funk", "glitch", "microsound",
    "noise", "experimental", "abstract", "sound-art", "drone", "techno", "house",
    "radio", "radio-mix", "mix", "tape", "vinyl", "live", "interview", "essay",
    "buch", "books", "book", "literatur", "literature", "film", "cinema", "art",
    "kunst", "architektur", "architecture", "afrofuturism", "lo-fi", "lofi",
    "trap", "autotune", "drill", "pop", "edm", "mainstream", "reaction", "type-beat",
    "instrumental", "beats", "beat", "sampling", "samples", "acoustic", "folk",
    "punk", "post-punk", "krautrock", "electronic", "minimal", "psychedelic", "blues",
    "reggae", "philosophy", "philosophie", "history", "geschichte", "archive", "archiv",
}

_CTX_TAG_SYNONYMS = {
    "auto-tune": "autotune",
    "autotuned": "autotune",
    "hiphop": "hip-hop",
    "lofi": "lo-fi",
    "spokenword": "spoken-word",
    "spoken": "spoken-word",
    "soundart": "sound-art",
    "typebeat": "type-beat",
    "radiomix": "radio-mix",
    "gedicht": "poetry",
    "gedichte": "poetry",
    "lyrik": "poetry",
    "buch": "books",
    "bücher": "books",
    "buecher": "books",
    "book": "books",
    "kunst": "art",
    "architektur": "architecture",
    "geschichte": "history",
    "philosophie": "philosophy",
    "postpunk": "post-punk",
    "jazzrap": "jazz-rap",
}

_CTX_STOPWORDS = {
    "der", "die", "das", "ein", "eine", "einen", "einem", "einer", "und", "oder", "aber",
    "mit", "von", "für", "fuer", "auf", "aus", "bei", "nach", "über", "ueber", "unter",
    "wie", "was", "wer", "wo", "wann", "warum", "ich", "du", "er", "sie", "es", "wir",
    "ihr", "hier", "dort", "dann", "auch", "noch", "nur", "schon", "mal", "halt", "eben",
    "sehr", "mehr", "weniger", "gerade", "einfach", "vielleicht", "etwas", "dinge", "sachen",
    "karte", "kachel", "notiz", "feed", "space", "titel", "text", "remix", "the", "and",
    "for", "with", "from", "that", "this", "into", "about", "some", "more", "less", "just",
    "like", "very", "here", "there", "when", "what", "where", "which", "have", "been",
    "tracks", "track", "song", "songs", "musik", "music",
}

_CTX_BOOK_LEAP_TERMS = {
    "poetry", "spoken-word", "books", "literature", "literatur", "essay", "history",
    "philosophy", "afrofuturism", "archive", "archiv", "interview",
}

_CTX_ART_LEAP_TERMS = {
    "art", "architecture", "minimal", "glitch", "abstract", "sound-art", "experimental",
    "psychedelic", "film", "cinema", "afrofuturism",
}

_GRAPH_NEIGHBOR_CACHE: dict[str, tuple[float, dict]] = {}
_GRAPH_NEIGHBOR_LOCK = threading.Lock()
_GRAPH_NEIGHBOR_TTL_SEC = 1800.0


def _ctx_norm_tag(raw: str) -> str:
    s = clean_ws(str(raw or "")).lower().lstrip("#!@-")
    s = re.sub(r"[^a-z0-9äöüß_ -]+", "", s).strip()
    s = re.sub(r"[\s_]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    if not s:
        return ""
    compact = s.replace("-", "")
    if s in _CTX_TAG_SYNONYMS:
        return _CTX_TAG_SYNONYMS[s]
    if compact in _CTX_TAG_SYNONYMS:
        return _CTX_TAG_SYNONYMS[compact]
    return s[:32]


def _ctx_dedupe_ci(items: list[str], limit: int) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for it in items:
        v = clean_ws(str(it or ""))
        if not v:
            continue
        k = v.lower()
        if k in seen:
            continue
        seen.add(k)
        out.append(v)
        if len(out) >= limit:
            break
    return out


def parse_context_spec(
    text: str,
    *,
    title: str = "",
    author: str = "",
    tags: list[str] | None = None,
    explicit_anchors: list[str] | None = None,
    explicit_include: list[str] | None = None,
    explicit_exclude: list[str] | None = None,
    known_entities: list[str] | None = None,
) -> dict:
    """Deterministic negation-first context parser with strict caps for long-form safety."""
    raw_title = clean_ws(str(title or ""))
    raw_body = str(text or "").strip()
    combined_raw = "\n".join(p for p in [raw_title, raw_body] if p and p != "Kachel")
    is_long_form = len(combined_raw) > CTX_LONG_FORM_CHARS

    exclude_tags: list[str] = []
    include_tags: list[str] = []
    anchors: list[str] = []

    for ex in (explicit_exclude or []):
        nt = _ctx_norm_tag(ex)
        if nt:
            exclude_tags.append(nt)
    for inc in (explicit_include or []):
        nt = _ctx_norm_tag(inc)
        if nt:
            include_tags.append(nt)
    for anc in (explicit_anchors or []):
        ca = clean_ws(str(anc or "")).lstrip("@").strip()
        if len(ca) >= 2:
            anchors.append(ca)

    work = combined_raw

    # 1. Deterministic NEGATION extraction FIRST (removed from positive text so "ohne trap" never indexes "trap"!)
    # 1a) Shorthand: -#tag, !tag, or whitespace-preceded -word (never breaks hyphenated lo-fi / hip-hop!)
    def _grab_short_neg(m: re.Match) -> str:
        tok = _ctx_norm_tag(m.group(2))
        if tok and tok not in _CTX_STOPWORDS:
            exclude_tags.append(tok)
        return m.group(1)

    work = re.sub(
        r"(^|[\s,(;/])(?:-#|!|-)(?=[A-Za-zÄÖÜäöüß])([A-Za-zÄÖÜäöüß0-9_-]{2,32})",
        _grab_short_neg,
        work,
    )

    # 1b) Natural language DE/EN negation clauses: "ohne trap, autotune", "kein trap, ohne autotune", "without autotune"
    neg_kw_pat = r"(?:kein(?:e|en|em|er)?|ohne|nicht|außer|ausser|no|not|without|minus|exclude)"
    neg_clause_re = re.compile(
        rf"\b{neg_kw_pat}\s+"
        rf"((?!{neg_kw_pat}\b)[#A-Za-zÄÖÜäöüß0-9_-]{{2,30}}"
        rf"(?:\s*(?:,|/|oder|und|or|and)\s*(?!{neg_kw_pat}\b)[#A-Za-zÄÖÜäöüß0-9_-]{{2,30}}){{0,3}})",
        re.IGNORECASE,
    )

    def _grab_nl_neg(m: re.Match) -> str:
        tail = m.group(1) or ""
        parts = re.split(r"\s*(?:,|/|\boder\b|\bund\b|\bor\b|\band\b)\s*", tail, flags=re.IGNORECASE)
        for p in parts:
            nt = _ctx_norm_tag(p)
            if nt and len(nt) >= 2 and nt not in _CTX_STOPWORDS and not re.fullmatch(neg_kw_pat, nt, re.IGNORECASE):
                exclude_tags.append(nt)
        return " "

    work = neg_clause_re.sub(_grab_nl_neg, work)

    exclude_set = set(_ctx_dedupe_ci(exclude_tags, CTX_MAX_EXCLUDE))

    # 2. Explicit #tags and @entities
    def _grab_hash(m: re.Match) -> str:
        nt = _ctx_norm_tag(m.group(2))
        if nt and nt not in exclude_set and nt not in _CTX_STOPWORDS:
            include_tags.append(nt)
        return m.group(1)

    work = re.sub(r"(^|[\s,(;/])#([A-Za-zÄÖÜäöüß0-9_-]{2,32})", _grab_hash, work)

    def _grab_at(m: re.Match) -> str:
        ent = clean_ws(m.group(2)).strip(".,;:!?()[]")
        if len(ent) >= 2:
            anchors.append(ent)
        return m.group(1)

    work = re.sub(
        r"(^|[\s,(;/])@([A-Za-zÄÖÜäöüß0-9][A-Za-zÄÖÜäöüß0-9._-]*(?:\s+[A-Za-zÄÖÜäöüß0-9][A-Za-zÄÖÜäöüß0-9._-]*){0,2})",
        _grab_at,
        work,
    )

    # Known local entities matched verbatim (safe on both short & long form)
    if known_entities:
        wl = work.lower()
        for ke in known_entities:
            ck = clean_ws(str(ke or ""))
            if len(ck) < 3 or ck.lower() in _CTX_STOPWORDS:
                continue
            if re.search(rf"(?<!\w){re.escape(ck.lower())}(?!\w)", wl):
                anchors.append(ck)

    # 3. Anchor & concept extraction — strictly restrained on long-form cards!
    if not is_long_form:
        # Short / portal-card mode: split on natural separators (",", "+", "×", "·", "|", newlines, "und", "and", "vs", "&", "—")
        raw_segs = re.split(r"[\n,+×·|&/—–]+|\s+(?:und|and|vs\.?|meets|trifft)\s+", work, flags=re.IGNORECASE)
        for seg in raw_segs:
            s = clean_ws(seg).strip(".,;:!?\"'()[]- ")
            if len(s) < 2:
                continue
            words = s.split()
            nt_whole = _ctx_norm_tag(s)
            if nt_whole in exclude_set:
                continue
            if nt_whole in _CTX_KNOWN_CONCEPT_TAGS:
                include_tags.append(nt_whole)
                continue
            # Segment like "Pink Siifu" or "Billy Woods" (1..4 words, not generic stopword prose)
            if 1 <= len(words) <= 4:
                meaningful = [w for w in words if w.lower() not in _CTX_STOPWORDS]
                if not meaningful:
                    continue
                if len(words) == 1 and words[0].lower() in _CTX_STOPWORDS:
                    continue
                anchors.append(s[:48])
            else:
                # Sentence fragment: pull out capitalized multi-word names and known concept keywords only
                for nm in re.findall(r"\b([A-ZÄÖÜ][a-zäöüß0-9.'-]+(?:\s+[A-ZÄÖÜ][a-zäöüß0-9.'-]+){1,2})\b", s):
                    if nm.lower() not in _CTX_STOPWORDS:
                        anchors.append(nm)
                for w in words:
                    nw = _ctx_norm_tag(w)
                    if nw in _CTX_KNOWN_CONCEPT_TAGS and nw not in exclude_set:
                        include_tags.append(nw)
    else:
        # Long-form safety: NEVER dump prose words as tags! Only title anchor + up to 2 Proper Noun pairs.
        if raw_title and raw_title.lower() not in {"kachel", "neue notiz", "notiz", "entwurf"}:
            t_clean = re.sub(r"[#!@][A-Za-zÄÖÜäöüß0-9_-]+", "", raw_title).strip(" ·—–-:")
            for part in re.split(r"[,+×·|&—–]+|\s+(?:und|and|vs\.?)\s+", t_clean, flags=re.IGNORECASE):
                ps = clean_ws(part)
                if 2 <= len(ps) <= 44 and len(ps.split()) <= 4 and ps.lower() not in _CTX_STOPWORDS:
                    anchors.append(ps)
        if len(anchors) < 2:
            for nm in re.findall(r"\b([A-ZÄÖÜ][a-zäöüß0-9.'-]+(?:\s+[A-ZÄÖÜ][a-zäöüß0-9.'-]+){1,2})\b", work[:500]):
                if nm.lower() not in _CTX_STOPWORDS:
                    anchors.append(nm)
                if len(anchors) >= 3:
                    break

    # Card author (for existing music/book cards) as fallback anchor when none extracted
    clean_author = clean_ws(str(author or ""))
    generic_authors = {"du", "you", "ich", "me", "unbekannt", "unknown", "discogs", "musicbrainz", "archive", "internet archive", "open library"}
    if clean_author and clean_author.lower() not in generic_authors and len(anchors) < 2:
        if clean_author.lower() not in {a.lower() for a in anchors}:
            anchors.insert(0, clean_author[:48])

    # Pre-existing card tags (gentle fallback, excluding generic pool tags and excluded terms)
    generic_tags = {"music", "vinyl", "audio", "video", "local", "web", "rss", "demo", "kachel", "notiz"}
    for tg in (tags or []):
        nt = _ctx_norm_tag(tg)
        if nt and nt not in exclude_set and nt not in generic_tags and nt not in _CTX_STOPWORDS:
            include_tags.append(nt)

    final_exclude = _ctx_dedupe_ci(exclude_tags, CTX_MAX_EXCLUDE)
    final_exclude_set = set(final_exclude)
    final_include = [t for t in _ctx_dedupe_ci(include_tags, CTX_MAX_INCLUDE) if t not in final_exclude_set]
    final_anchors = [
        a for a in _ctx_dedupe_ci(anchors, CTX_MAX_ANCHORS)
        if _ctx_norm_tag(a) not in final_exclude_set
    ]

    return {
        "anchors": final_anchors,
        "includeTags": final_include,
        "excludeTags": final_exclude,
        "isLongForm": is_long_form,
        "cleanText": clean_ws(work)[:240],
    }


def _card_hits_exclude_tags(card: dict, exclude_tags: list[str]) -> list[str]:
    """Deterministically test whether a card matches any excluded tag/term (word-boundary safe)."""
    if not exclude_tags or not isinstance(card, dict):
        return []
    parts = [
        str(card.get("title") or ""),
        str(card.get("body") or ""),
        str(card.get("author") or ""),
        str(card.get("cluster") or ""),
        str(card.get("meta") or ""),
        " ".join(str(t) for t in (card.get("tags") or [])),
    ]
    sig = card.get("signals")
    if isinstance(sig, dict):
        tx = sig.get("text")
        if isinstance(tx, dict):
            parts.append(" ".join(str(t) for t in (tx.get("terms") or [])))
    hay_raw = " ".join(parts).lower()
    hay_norm = re.sub(r"[^a-z0-9äöüß]+", " ", hay_raw)
    hay_compact = hay_norm.replace(" ", "")
    hits: list[str] = []
    for ex in exclude_tags:
        nt = _ctx_norm_tag(ex)
        if not nt:
            continue
        variants = {nt, nt.replace("-", " "), nt.replace("-", "")}
        matched = False
        for v in variants:
            if not v:
                continue
            if " " in v:
                if re.search(rf"(?<!\w){re.escape(v)}(?!\w)", hay_norm):
                    matched = True
                    break
            else:
                if re.search(rf"(?<!\w){re.escape(v)}(?!\w)", hay_norm):
                    matched = True
                    break
                if len(v) >= 6 and v in hay_compact:
                    matched = True
                    break
        if matched:
            hits.append(nt)
    return hits


def _fetch_musicbrainz_graph_neighbors(anchor: str, *, allow_local_test: bool = False) -> dict:
    """Silent, cached 1-hop MusicBrainz artist graph lookup (collaborators, labels, genre tags)."""
    key = clean_ws(anchor).lower()
    if not key or len(key) < 2:
        return {"artist": anchor, "tags": [], "collaborators": [], "labels": []}
    now = time.time()
    with _GRAPH_NEIGHBOR_LOCK:
        cached = _GRAPH_NEIGHBOR_CACHE.get(key)
        if cached and (now - cached[0]) < _GRAPH_NEIGHBOR_TTL_SEC:
            return cached[1]

    result = {"artist": anchor, "mbid": "", "tags": [], "collaborators": [], "labels": []}
    try:
        q = urllib.parse.quote(f'artist:"{anchor}"')
        raw, ctype, _ = fetch_url_bytes(
            f"https://musicbrainz.org/ws/2/artist/?query={q}&limit=2&fmt=json",
            allow_local_test=allow_local_test,
            extra_headers={"Accept": "application/json"},
        )
        payload = json.loads(decode_bytes(raw, ctype))
        artists = payload.get("artists") or []
        if not artists:
            # Relaxed fallback without exact quotes
            q2 = urllib.parse.quote(anchor)
            raw, ctype, _ = fetch_url_bytes(
                f"https://musicbrainz.org/ws/2/artist/?query={q2}&limit=2&fmt=json",
                allow_local_test=allow_local_test,
                extra_headers={"Accept": "application/json"},
            )
            payload = json.loads(decode_bytes(raw, ctype))
            artists = payload.get("artists") or []
        if artists:
            best = artists[0]
            mbid = str(best.get("id") or "").strip()
            result["mbid"] = mbid
            result["artist"] = clean_ws(str(best.get("name") or anchor))
            raw_tags = sorted(
                (best.get("tags") or []),
                key=lambda t: int(t.get("count") or 0) if isinstance(t, dict) else 0,
                reverse=True,
            )
            result["tags"] = _ctx_dedupe_ci(
                [_ctx_norm_tag(str(t.get("name") or "")) for t in raw_tags if isinstance(t, dict)],
                8,
            )
            if mbid:
                try:
                    r2, ct2, _ = fetch_url_bytes(
                        f"https://musicbrainz.org/ws/2/artist/{mbid}?inc=artist-rels+label-rels+tags&fmt=json",
                        allow_local_test=allow_local_test,
                        extra_headers={"Accept": "application/json"},
                    )
                    detail = json.loads(decode_bytes(r2, ct2))
                    collabs: list[str] = []
                    labels: list[str] = []
                    for rel in (detail.get("relations") or []):
                        if not isinstance(rel, dict):
                            continue
                        a_obj = rel.get("artist")
                        if isinstance(a_obj, dict) and a_obj.get("name"):
                            cname = clean_ws(str(a_obj.get("name") or ""))
                            if cname and cname.lower() != result["artist"].lower():
                                collabs.append(cname)
                        l_obj = rel.get("label")
                        if isinstance(l_obj, dict) and l_obj.get("name"):
                            lname = clean_ws(str(l_obj.get("name") or ""))
                            if lname and lname.lower() not in {"[no label]", "self-released"}:
                                labels.append(lname)
                    d_tags = sorted(
                        (detail.get("tags") or []),
                        key=lambda t: int(t.get("count") or 0) if isinstance(t, dict) else 0,
                        reverse=True,
                    )
                    if d_tags:
                        result["tags"] = _ctx_dedupe_ci(
                            [_ctx_norm_tag(str(t.get("name") or "")) for t in d_tags if isinstance(t, dict)]
                            + result["tags"],
                            8,
                        )
                    result["collaborators"] = _ctx_dedupe_ci(collabs, 6)
                    result["labels"] = _ctx_dedupe_ci(labels, 4)
                except Exception:
                    pass
                # If no label-rels directly on artist, peek 4 recent releases for labels & featuring credits
                if not result["labels"] or not result["collaborators"]:
                    try:
                        r3, ct3, _ = fetch_url_bytes(
                            f"https://musicbrainz.org/ws/2/release/?artist={mbid}&inc=labels+artist-credits&limit=5&fmt=json",
                            allow_local_test=allow_local_test,
                            extra_headers={"Accept": "application/json"},
                        )
                        rel_pl = json.loads(decode_bytes(r3, ct3))
                        extra_labels: list[str] = []
                        extra_collabs: list[str] = []
                        for ritem in (rel_pl.get("releases") or []):
                            if not isinstance(ritem, dict):
                                continue
                            for li in (ritem.get("label-info") or []):
                                lbl = clean_ws(str(((li or {}).get("label") or {}).get("name") or ""))
                                if lbl and lbl.lower() not in {"[no label]", "self-released"}:
                                    extra_labels.append(lbl)
                            for ac in (ritem.get("artist-credit") or []):
                                aname = clean_ws(str(((ac or {}).get("artist") or {}).get("name") or (ac or {}).get("name") or ""))
                                if aname and aname.lower() != result["artist"].lower():
                                    extra_collabs.append(aname)
                        result["labels"] = _ctx_dedupe_ci(result["labels"] + extra_labels, 4)
                        result["collaborators"] = _ctx_dedupe_ci(result["collaborators"] + extra_collabs, 6)
                    except Exception:
                        pass
    except Exception:
        pass

    with _GRAPH_NEIGHBOR_LOCK:
        if len(_GRAPH_NEIGHBOR_CACHE) > 200:
            _GRAPH_NEIGHBOR_CACHE.clear()
        _GRAPH_NEIGHBOR_CACHE[key] = (now, result)
    return result


def _ctx_infer_ghost_tags(
    neighbor_infos: list[dict],
    anchors: list[str],
    include_tags: list[str],
    exclude_tags: list[str],
) -> list[str]:
    """Derive at most CTX_MAX_INFERRED (3) quiet ghost tags, preferring shared intersections across anchors."""
    excl = set(exclude_tags)
    incl = set(include_tags)
    anchor_slugs = {_ctx_norm_tag(a) for a in anchors}
    tag_counts: dict[str, int] = {}
    tag_order: dict[str, int] = {}
    idx = 0
    for info in neighbor_infos:
        seen_in_artist: set[str] = set()
        for tg in (info.get("tags") or []):
            nt = _ctx_norm_tag(tg)
            if not nt or nt in excl or nt in incl or nt in anchor_slugs or nt in _CTX_STOPWORDS:
                continue
            if nt in seen_in_artist:
                continue
            seen_in_artist.add(nt)
            tag_counts[nt] = tag_counts.get(nt, 0) + 1
            tag_order.setdefault(nt, idx)
            idx += 1
    ranked = sorted(tag_counts.keys(), key=lambda t: (-tag_counts[t], tag_order[t]))
    return ranked[:CTX_MAX_INFERRED]


def context_dive_for_card(
    *,
    title: str = "",
    body: str = "",
    author: str = "",
    card_format: str = "",
    card_source: str = "",
    tags: list[str] | None = None,
    anchors: list[str] | None = None,
    include_tags: list[str] | None = None,
    exclude_tags: list[str] | None = None,
    known_entities: list[str] | None = None,
    depth: int = 1,
    adapters: list[str] | None = None,
    keys: dict | None = None,
    exclude_ids: list[str] | None = None,
    limit: int = 10,
    allow_local_test: bool = False,
) -> dict:
    """
    Context-first (cross-medium) silent graph-bridge dive behind ANY card (portal square or media card).
    Combines: (1) direct multi-anchor intersection, (2) 1-hop MusicBrainz collaborator/label bridges
    resolved to playable media, and (3) cross-context leaps (Are.na / OpenLibrary / Archive / Art),
    deterministically stripping any card matching exclude_tags.
    """
    spec = parse_context_spec(
        body,
        title=title,
        author=author,
        tags=tags,
        explicit_anchors=anchors,
        explicit_include=include_tags,
        explicit_exclude=exclude_tags,
        known_entities=known_entities,
    )
    depth_n = max(1, min(4, int(depth or 1)))
    lim_total = max(4, min(16, int(limit or 10)))
    keys_dict = keys if isinstance(keys, dict) else {}
    has_yt = bool(str(keys_dict.get("youtube") or "").strip())
    has_dg = bool(str(keys_dict.get("discogs") or "").strip())

    cur_anchors = spec["anchors"]
    cur_include = spec["includeTags"]
    cur_exclude = spec["excludeTags"]

    if not cur_anchors and not cur_include:
        return {
            "ok": True,
            "spec": {**spec, "inferredTags": []},
            "cards": [],
            "filteredOutCount": 0,
            "reports": [],
        }

    # v82c: Domain-aware Context Dive — never hijack a Tagesschau/FAZ/Essay article with Bandcamp/Mixcloud music!
    _music_hints = {
        "music", "musik", "audio", "hiphop", "hip-hop", "rap", "jazz", "ambient", "techno", "dub",
        "house", "electronic", "vinyl", "album", "track", "beats", "dj", "dj-set", "mixcloud",
        "bandcamp", "audius", "discogs", "soul", "funk", "folk", "rock", "punk", "experimental",
        "sound", "synth", "noise", "modular", "radio", "podcast", "poetry", "spoken-word", "lyrics",
    }
    _editorial_hints = {
        "news", "nachrichten", "politik", "wirtschaft", "gesellschaft", "tagesschau", "faz", "zeit",
        "spiegel", "heise", "netzpolitik", "reuters", "guardian", "bbc", "nytimes", "wikipedia",
        "arxiv", "paper", "forschung", "science", "wissenschaft", "artikel", "essay", "rss", "recht",
        "klima", "energie", "verkehr", "finanzen", "gesetz", "regierung", "bundestag", "eu",
    }
    card_fmt_hint = str(card_format or "").lower()
    card_src_hint = str(card_source or author or "").lower()
    all_hint_tokens = set(re.findall(r"[a-zäöüß0-9_-]{2,}", f"{body} {title} {' '.join(cur_include)} {card_src_hint}".lower()))
    has_music_intent = (card_fmt_hint == "audio") or bool(all_hint_tokens & _music_hints)
    has_editorial_intent = (
        bool(all_hint_tokens & _editorial_hints)
        or bool(re.search(r"(tagesschau|faz\.net|zeit\.de|spiegel\.de|sueddeutsche|heise\.de|netzpolitik|wikipedia|arxiv|reuters|bbc\.|guardian|deutschlandfunk)", card_src_hint))
        or (card_fmt_hint in ("text", "paper", "article") and not has_music_intent)
    )
    is_editorial_dive = has_editorial_intent and not has_music_intent

    # Silent 1-hop graph resolution for up to 2 anchors (cached in memory!) — skip for pure news/editorial articles
    neighbor_infos: list[dict] = []
    if not is_editorial_dive:
        for anc in cur_anchors[:2]:
            neighbor_infos.append(_fetch_musicbrainz_graph_neighbors(anc, allow_local_test=allow_local_test))

    inferred_tags = _ctx_infer_ghost_tags(neighbor_infos, cur_anchors, cur_include, cur_exclude)
    spec_out = {**spec, "inferredTags": inferred_tags, "domainMode": "editorial" if is_editorial_dive else "music_cross"}

    # Build negative query suffix for search engines that support -term (YouTube / Archive)
    neg_q_suffix = " ".join(f"-{t}" for t in cur_exclude[:3])
    playable_adapters = (
        ["openlibrary", "arxiv", "peertube", "wikimedia", "arena"]
        if is_editorial_dive
        else ((["youtube"] if has_yt else []) + ["bandcamp", "audius", "mixcloud"] + (["discogs"] if has_dg else []))
    )

    # Assemble context-driven query jobs: (adapter_id, query_str, limit, bridge_kind, bridge_reason, boost)
    jobs: list[tuple[str, str, int, str, str, float]] = []
    inc_hint = " ".join(cur_include[:2])

    if is_editorial_dive:
        ed_q = clean_ws(" ".join((cur_anchors[:2] + cur_include[:2])) or title[:64])
        if ed_q:
            jobs.append(("openlibrary", ed_q, 3, "anchor_match", f"Bücher & Hintergrund · {ed_q[:32]}", 2.4))
            jobs.append(("arxiv", ed_q, 2, "anchor_match", f"Studien & Paper · {ed_q[:32]}", 2.2))
            jobs.append(("peertube", ed_q, 3, "anchor_match", f"Vorträge & Doku · {ed_q[:32]}", 2.1))
            jobs.append(("wikimedia", ed_q, 2, "context_leap", f"Bild-Archiv · {ed_q[:32]}", 1.8))
            jobs.append(("arena", ed_q, 2, "context_leap", f"Kuratiert · {ed_q[:32]}", 1.7))
    else:
        # Ray 1: Direct Multi-Anchor Intersection ("Pink Siifu Alva Noto") — gold if both co-occur!
        if len(cur_anchors) >= 2:
            pair_q = f"{cur_anchors[0]} {cur_anchors[1]}" + (f" {cur_include[0]}" if cur_include else "")
            pair_reason = f"Schnittmenge · {cur_anchors[0]} × {cur_anchors[1]}"
            if has_yt:
                jobs.append(("youtube", clean_ws(f"{pair_q} {neg_q_suffix}"), 3, "direct_intersection", pair_reason, 3.0))
            jobs.append(("arena", pair_q, 3, "direct_intersection", pair_reason, 2.8))
            jobs.append(("mixcloud", pair_q, 2, "direct_intersection", pair_reason, 2.7))

        # Ray 2: Direct Anchor + Explicit Context (e.g. "Pink Siifu poetry" / "Billy Woods poetry")
        for idx_a, anc in enumerate(cur_anchors[:2]):
            q_main = clean_ws(f"{anc} {inc_hint}".strip())
            reason_main = f"Kontext · {anc}" + (f" + #{cur_include[0]}" if cur_include else "")
            aid_primary = "youtube" if (has_yt and idx_a == 0) else ("bandcamp" if idx_a == 0 else "audius")
            q_send = clean_ws(f"{q_main} {neg_q_suffix}") if aid_primary == "youtube" else q_main
            jobs.append((aid_primary, q_send, 3, "anchor_match", reason_main, 2.1))
            if idx_a == 0:
                jobs.append(("mixcloud", q_main, 2, "anchor_match", f"Radio & Mixes · {anc}", 1.9))

        # Ray 3: Silent 1-Hop Collaborators & Labels (e.g. Pink Siifu -> Turich Benjy / Label)
        seen_hop_terms = {a.lower() for a in cur_anchors}
        for info in neighbor_infos[:2]:
            src_artist = info.get("artist") or ""
            collabs = [c for c in (info.get("collaborators") or []) if c.lower() not in seen_hop_terms]
            labels = [l for l in (info.get("labels") or []) if l.lower() not in seen_hop_terms]
            if collabs:
                hop_idx = min(len(collabs) - 1, max(0, depth_n - 1))
                col = collabs[hop_idx]
                seen_hop_terms.add(col.lower())
                col_q = clean_ws(f"{col} {cur_include[0]}" if cur_include else col)
                jobs.append((
                    "bandcamp" if depth_n == 1 else "audius",
                    col_q,
                    2,
                    "collab_hop",
                    f"Kollabo · {src_artist} → {col}",
                    2.2,
                ))
            if labels:
                lbl = labels[0]
                seen_hop_terms.add(lbl.lower())
                jobs.append((
                    "discogs" if has_dg else "bandcamp",
                    lbl,
                    2,
                    "label_hop",
                    f"Label · {src_artist} ({lbl})",
                    1.85,
                ))

        # Ray 4: Context-Driven Cross-Medium Leaps (ALWAYS offered based on context, not rigid medium silos!)
        concept_pool = _ctx_dedupe_ci(cur_include + inferred_tags, 4)
        concept_q = " ".join(concept_pool[:2]) or (cur_anchors[0] if cur_anchors else "")
        has_book_ctx = bool(set(concept_pool) & _CTX_BOOK_LEAP_TERMS) or depth_n >= 2 or len(cur_anchors) >= 2
        has_art_ctx = bool(set(concept_pool) & _CTX_ART_LEAP_TERMS) or depth_n >= 2

        if concept_q:
            # Cross-medium leap 1: Books / Poetry / Essays (OpenLibrary + Archive Audio)
            if has_book_ctx:
                book_q = clean_ws(f"{cur_anchors[0]} {cur_include[0]}" if (cur_anchors and cur_include and cur_include[0] in _CTX_BOOK_LEAP_TERMS) else concept_q)
                leap_lbl = f"Quersprung · #{concept_pool[0]} → Bücher" if concept_pool else f"Quersprung · {cur_anchors[0]} → Bücher"
                jobs.append(("openlibrary", book_q, 2, "context_leap", leap_lbl, 1.75 if (set(cur_include) & _CTX_BOOK_LEAP_TERMS) else 1.45))
                jobs.append(("archive_audio", clean_ws(f"{concept_q} {neg_q_suffix}"), 2, "context_leap", f"Archiv · {concept_q}", 1.55))
            # Cross-medium leap 2: Curated Are.na cultural moodboards
            if len(cur_anchors) < 2 or depth_n >= 2:
                jobs.append(("arena", concept_q, 2, "context_leap", f"Quersprung · {concept_q} → Are.na", 1.65))
            # Cross-medium leap 3: Visual / Art museum archive when aesthetic/abstract/art context present
            if has_art_ctx and depth_n >= 2:
                jobs.append(("artic", concept_q, 2, "context_leap", f"Quersprung · {concept_q} → Kunst", 1.35))

        # Fallback if only tags (no anchors)
        if not cur_anchors and cur_include:
            tag_q = " ".join(cur_include[:3])
            jobs.append((playable_adapters[0], clean_ws(f"{tag_q} {neg_q_suffix}") if playable_adapters[0] == "youtube" else tag_q, 4, "anchor_match", f"Kontext · #{cur_include[0]}", 2.0))
            jobs.append(("archive_audio", tag_q, 2, "context_leap", f"Archiv · #{cur_include[0]}", 1.6))

    # Filter jobs to existing handlers and cap max jobs for snappy latency
    valid_jobs = [j for j in jobs if j[0] in ADAPTER_HANDLERS][:10]

    def _run_job(job: tuple[str, str, int, str, str, float]) -> tuple[dict, list[dict]]:
        aid, q_str, jlim, bkind, breason, boost = job
        fn = ADAPTER_HANDLERS[aid]
        try:
            got = fn(q_str, jlim, keys_dict, allow_local_test=allow_local_test)
            tagged: list[dict] = []
            for raw_card in got:
                if not isinstance(raw_card, dict):
                    continue
                c = dict(raw_card)
                c["bridgeKind"] = bkind
                c["bridgeReason"] = breason
                c["_bridgeBoost"] = boost
                tagged.append(c)
            return ({"adapter": aid, "query": q_str, "ok": True, "count": len(tagged), "kind": bkind}, tagged)
        except Exception as exc:
            return ({"adapter": aid, "query": q_str, "ok": False, "count": 0, "error": str(exc), "kind": bkind}, [])

    raw_collected: list[dict] = []
    reports: list[dict] = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_run_job, j) for j in valid_jobs]
        for f in as_completed(futs):
            rep, cards_out = f.result()
            reports.append(rep)
            raw_collected.extend(cards_out)

    # Deduplicate, enforce HARD deterministic excludeTags, and score by context alignment
    excluded_id_set = set(str(x) for x in (exclude_ids or []))
    seen_ids: set[str] = set()
    dedupe_index: dict[str, dict] = {}
    filtered_out = 0
    scored: list[tuple[float, dict]] = []

    anchor_lowers = [a.lower() for a in cur_anchors]
    include_lowers = [t.lower() for t in cur_include]
    inferred_lowers = [t.lower() for t in inferred_tags]

    for c in raw_collected:
        cid = str(c.get("id") or "")
        if not cid or cid in excluded_id_set or cid in seen_ids:
            continue
        if _card_hits_exclude_tags(c, cur_exclude):
            filtered_out += 1
            continue
        dkeys = _card_dedupe_keys(c)
        existing = next((dedupe_index[k] for k in dkeys if k in dedupe_index), None)
        if existing is not None:
            _merge_duplicate_cards(existing, c)
            continue

        seen_ids.add(cid)
        for k in dkeys:
            dedupe_index[k] = c

        hay = " ".join([
            str(c.get("title") or ""),
            str(c.get("body") or ""),
            str(c.get("author") or ""),
            " ".join(str(t) for t in (c.get("tags") or [])),
        ]).lower()

        anc_hits = sum(1 for a in anchor_lowers if a and a in hay)
        inc_hits = sum(1 for t in include_lowers if t and (t in hay or t.replace("-", " ") in hay))
        inf_hits = sum(1 for t in inferred_lowers if t and (t in hay or t.replace("-", " ") in hay))

        has_playable = any(
            isinstance(b, dict) and b.get("type") in ("audio", "video") and (b.get("audioUrl") or b.get("videoUrl") or b.get("embedUrl"))
            for b in (c.get("blocks") or [])
        )
        is_catalog = c.get("adapterId") in ("musicbrainz", "discogs") and not has_playable

        sc = float(c.pop("_bridgeBoost", 1.0))
        if anc_hits >= 2:
            sc += 2.8  # True multi-anchor intersection bonus!
            c["bridgeKind"] = "direct_intersection"
        elif anc_hits == 1:
            sc += 0.75
        sc += inc_hits * 1.45  # Explicit user context (e.g. #poetry) weighs strongly!
        sc += inf_hits * 0.35  # Quiet ghost tags give gentle grounding without overpowering!
        if has_playable:
            sc += 0.65
        if is_catalog:
            sc -= 0.75

        c["contextScore"] = round(sc, 2)
        scored.append((sc, c))

    scored.sort(key=lambda pair: pair[0], reverse=True)

    # Balanced context composition: ensure cross-medium leaps aren't completely drowned out by one adapter!
    final_cards: list[dict] = []
    adapter_counts: dict[str, int] = {}
    leap_cards = [c for _, c in scored if c.get("bridgeKind") in ("context_leap", "collab_hop", "label_hop")]
    remaining = [c for _, c in scored]

    for c in remaining:
        if len(final_cards) >= lim_total:
            break
        aid = str(c.get("adapterId") or c.get("cluster") or "other")
        if adapter_counts.get(aid, 0) >= 3 and len(remaining) > lim_total:
            continue
        adapter_counts[aid] = adapter_counts.get(aid, 0) + 1
        final_cards.append(c)

    # Guarantee up to 2 cross-context / graph-hop cards if available and not yet in top results
    present_ids = {c["id"] for c in final_cards}
    for lc in leap_cards:
        if lc["id"] in present_ids:
            continue
        if sum(1 for x in final_cards if x.get("bridgeKind") in ("context_leap", "collab_hop", "label_hop")) >= 3:
            break
        if len(final_cards) < lim_total:
            final_cards.append(lc)
        elif final_cards:
            final_cards[-1] = lc
        present_ids.add(lc["id"])

    return {
        "ok": True,
        "spec": spec_out,
        "cards": final_cards[:lim_total],
        "filteredOutCount": filtered_out,
        "reports": reports,
    }


def suggest_context_completions(query: str, *, kind: str = "entity", allow_local_test: bool = False) -> list[dict]:
    """Lightweight debounced autocomplete helper for @entities (MusicBrainz) and #tags."""
    q = clean_ws(query).lstrip("@#-!").strip()
    if len(q) < 2:
        return []
    if kind == "tag":
        ql = q.lower()
        hits = [t for t in sorted(_CTX_KNOWN_CONCEPT_TAGS) if ql in t][:8]
        return [{"value": h, "label": f"#{h}", "kind": "tag"} for h in hits]
    # Live MusicBrainz artist suggestions (fast, small limit=5)
    out: list[dict] = []
    try:
        enc = urllib.parse.quote(q)
        raw, ctype, _ = fetch_url_bytes(
            f"https://musicbrainz.org/ws/2/artist/?query={enc}&limit=5&fmt=json",
            allow_local_test=allow_local_test,
            extra_headers={"Accept": "application/json"},
        )
        pl = json.loads(decode_bytes(raw, ctype))
        for a in (pl.get("artists") or [])[:5]:
            name = clean_ws(str(a.get("name") or ""))
            dis = clean_ws(str(a.get("disambiguation") or ""))
            if name:
                out.append({"value": name, "label": name, "meta": dis[:36] if dis else "Artist", "kind": "entity"})
    except Exception:
        pass
    return out


# ==================== v95: EPISTEMICS & OPENALEX VERIFICATION (0 KEY, DETERMINISTIC) ====================
_EPISTEMIC_PEER_REVIEWED_HOSTS = {
    "doi.org", "dx.doi.org", "nature.com", "science.org", "thelancet.com", "nejm.org",
    "pnas.org", "pubmed.ncbi.nlm.nih.gov", "ncbi.nlm.nih.gov", "springer.com",
    "link.springer.com", "sciencedirect.com", "wiley.com", "onlinelibrary.wiley.com",
    "tandfonline.com", "sagepub.com", "ieee.org", "ieeexplore.ieee.org", "dl.acm.org",
    "jstor.org", "cell.com", "bmj.com", "plos.org", "journals.plos.org",
    "frontiersin.org", "academic.oup.com", "cambridge.org", "openalex.org",
    "semanticscholar.org", "crossref.org", "mdpi.com",
}
_EPISTEMIC_PREPRINT_HOSTS = {
    "arxiv.org", "biorxiv.org", "medrxiv.org", "ssrn.com", "osf.io",
    "chemrxiv.org", "psyarxiv.com", "eartharxiv.org", "preprints.org",
}
_EPISTEMIC_PRIMARY_DATA_HOSTS = {
    "un.org", "population.un.org", "data.un.org", "who.int", "ipcc.ch",
    "worldbank.org", "data.worldbank.org", "imf.org", "oecd.org",
    "ourworldindata.org", "ec.europa.eu", "eurostat.ec.europa.eu", "destatis.de",
    "rki.de", "bpb.de", "census.gov", "cdc.gov", "nih.gov", "nasa.gov",
    "noaa.gov", "esa.int", "pewresearch.org", "gapminder.org",
}
_EPISTEMIC_PRESS_HOSTS = {
    "tagesschau.de", "dw.com", "faz.net", "zeit.de", "spiegel.de", "sueddeutsche.de",
    "deutschlandfunk.de", "heise.de", "netzpolitik.org", "reuters.com", "apnews.com",
    "bbc.com", "bbc.co.uk", "theguardian.com", "nytimes.com", "washingtonpost.com",
    "ft.com", "economist.com", "quantamagazine.org", "arstechnica.com",
    "theatlantic.com", "newyorker.com", "lemonde.fr", "nzz.ch", "orf.at", "srf.ch",
    "taz.de", "wired.com", "scientificamerican.com", "newscientist.com",
}
_EPISTEMIC_REFERENCE_HOSTS = {
    "wikipedia.org", "wikimedia.org", "wikidata.org", "archive.org",
    "openlibrary.org", "publicdomainreview.org", "standardebooks.org",
    "britannica.com", "plato.stanford.edu",
}
_EPISTEMIC_MEDIA_HOSTS = {
    "bandcamp.com", "audius.co", "mixcloud.com", "soundcloud.com", "discogs.com",
    "ninaprotocol.com", "freesound.org", "radio-browser.info", "artic.edu",
    "openmuseum.org", "clevelandart.org", "openverse.org", "are.na",
}
_VERIFY_FRAMING_STOPWORDS = {
    "the", "and", "for", "with", "from", "that", "this", "into", "over", "under", "about",
    "will", "have", "been", "being", "their", "there", "they", "what", "when", "where", "which",
    "plummet", "plummets", "plummeting", "shocking", "slams", "blasts", "destroys", "insane",
    "viral", "breaking", "exclusive", "watch", "read", "single", "digit", "digits", "could",
    "might", "should", "would", "says", "said", "report", "reports", "study", "shows", "show",
    "opinion", "claim", "claims", "without", "sources", "source", "article", "post", "blog",
    "people", "world", "years", "year", "today", "every", "just", "very", "much", "many",
    "more", "most", "less", "than", "then", "also", "only", "still", "even", "here", "make",
    "der", "die", "das", "und", "mit", "von", "aus", "für", "über", "unter", "nach", "bei",
    "eine", "einer", "einem", "einen", "sind", "wird", "werden", "nicht", "auch", "noch", "mehr",
    "schock", "krass", "wahnsinn", "warum", "wie", "was", "jetzt", "bald", "meinung", "artikel",
}
_VERIFY_BIO_CUES = {
    "species", "animal", "animals", "cattle", "dairy", "deer", "bird", "birds", "petrel",
    "fish", "wildlife", "bacteria", "virus", "cell", "cells", "gene", "genes", "plant",
    "plants", "forest", "reef", "insect", "insects", "fungal", "whale", "wolf", "wolves",
    "eagle", "mouse", "mice", "rat", "rats", "livestock", "breed", "biology", "ecology",
}
_VERIFY_DEMOGRAPHY_CUES = {
    "population", "populations", "bevölkerung", "demography", "demographic", "demographics",
    "demografie", "fertility", "birth", "births", "geburten", "migration", "census",
}
_DOI_RE = re.compile(r"\b(10\.\d{4,9}/[-._;()/:A-Za-z0-9]+)", re.I)
_ARXIV_ID_RE = re.compile(r"(?:arxiv\.org/(?:abs|pdf|html)/|arxiv:\s*)(\d{4}\.\d{4,5}(?:v\d+)?)", re.I)
_VERIFY_CACHE: dict[str, tuple[float, dict]] = {}
_VERIFY_CACHE_LOCK = threading.Lock()
_VERIFY_CACHE_TTL_SEC = 1800.0
_OPENALEX_UA = "FeedLocalReader/0.95 (+https://feed.aethelburg.network; mailto:hello@aethelburg.network)"


def _host_matches_set(host: str, domain_set: set[str]) -> bool:
    h = str(host or "").lower().lstrip(".").strip()
    if h.startswith("www."):
        h = h[4:]
    if not h:
        return False
    if h in domain_set:
        return True
    parts = h.split(".")
    for i in range(1, len(parts) - 1):
        if ".".join(parts[i:]) in domain_set:
            return True
    return False


def _classify_single_url_tier(raw_url: str) -> tuple[str, str]:
    try:
        u = urllib.parse.urlparse(str(raw_url or "").strip())
        host = (u.hostname or "").lower()
        if host.startswith("www."):
            host = host[4:]
    except Exception:
        return ("", "")
    if not host:
        return ("", "")
    if _host_matches_set(host, _EPISTEMIC_PEER_REVIEWED_HOSTS) or _DOI_RE.search(str(raw_url or "")):
        return ("peer_reviewed", host)
    if _host_matches_set(host, _EPISTEMIC_PREPRINT_HOSTS):
        return ("preprint", host)
    if _host_matches_set(host, _EPISTEMIC_PRIMARY_DATA_HOSTS) or host.endswith(".gov") or host.endswith(".europa.eu"):
        return ("primary_data", host)
    if _host_matches_set(host, _EPISTEMIC_PRESS_HOSTS):
        return ("press", host)
    if _host_matches_set(host, _EPISTEMIC_REFERENCE_HOSTS):
        return ("reference", host)
    if _host_matches_set(host, _EPISTEMIC_MEDIA_HOSTS):
        return ("media", host)
    return ("opinion_blog", host)


def classify_epistemic_source(
    *,
    url: str = "",
    author: str = "",
    title: str = "",
    card_format: str = "",
    outgoing_links: list | None = None,
    body: str = "",
) -> dict:
    """Deterministic, non-moralizing source-type and primary-evidence classifier."""
    tier_labels = {
        "peer_reviewed": ("Peer-Reviewed", "Peer-Reviewed"),
        "preprint": ("Preprint (ungeprüft)", "Preprint (unreviewed)"),
        "primary_data": ("Primärdaten / Behörde", "Primary Data / Agency"),
        "press": ("Presse / Redaktion", "Press / Editorial"),
        "reference": ("Lexikon / Archiv", "Reference / Archive"),
        "opinion_blog": ("Blog / Meinung", "Blog / Opinion"),
        "media": ("Medien / Kultur", "Media / Culture"),
    }
    main_url = str(url or "").strip()
    tier, host = _classify_single_url_tier(main_url)
    if not tier:
        au_low = str(author or "").lower()
        if any(k in au_low for k in ("arxiv", "biorxiv", "medrxiv")):
            tier = "preprint"
        elif any(k in au_low for k in ("crossref", "openalex", "pubmed", "nature", "science")):
            tier = "peer_reviewed"
        elif any(k in au_low for k in ("tagesschau", "dw ", "reuters", "bbc", "guardian", "zeit", "spiegel", "faz", "heise", "netzpolitik")):
            tier = "press"
        elif any(k in au_low for k in ("wikipedia", "archive", "openlibrary", "public domain")):
            tier = "reference"
        elif str(card_format or "").lower() in ("audio", "image", "photo"):
            tier = "media"
        else:
            tier = "opinion_blog"

    # Gather all URLs from outgoing_links + inline Markdown links in body
    all_urls: list[tuple[str, str]] = []
    seen_u: set[str] = set()
    main_norm = main_url.rstrip("/").lower()

    def _add_u(u_str: str, lbl: str = ""):
        u_clean = str(u_str or "").strip()
        if not re.match(r"^https?://", u_clean, re.I):
            return
        key = u_clean.rstrip("/").lower()
        if key in seen_u:
            return
        seen_u.add(key)
        all_urls.append((u_clean, clean_ws(str(lbl or ""))[:80]))

    for lnk in (outgoing_links or []):
        if isinstance(lnk, dict):
            _add_u(lnk.get("url") or "", lnk.get("label") or "")
        elif isinstance(lnk, str):
            _add_u(lnk, "")
    for m in re.finditer(r"\[([^\]]{1,90})\]\((https?://[^\s)]+)\)", str(body or "")):
        _add_u(m.group(2), m.group(1))

    # Extract DOIs & arXiv IDs from main URL, outgoing URLs, title, and body
    blob_txt = " ".join([main_url, str(title or ""), str(body or ""), " ".join(u for u, _ in all_urls)])
    dois: list[str] = []
    for m in _DOI_RE.finditer(blob_txt):
        d_val = m.group(1).rstrip(".,;:)]}>\"'")
        if d_val and d_val.lower() not in {x.lower() for x in dois}:
            dois.append(d_val)
            if len(dois) >= 5:
                break
    arxiv_ids: list[str] = []
    for m in _ARXIV_ID_RE.finditer(blob_txt):
        aid = m.group(1).strip()
        if aid and aid not in arxiv_ids:
            arxiv_ids.append(aid)
            if len(arxiv_ids) >= 5:
                break

    if dois and tier == "opinion_blog" and _DOI_RE.search(main_url):
        tier = "peer_reviewed"
    if arxiv_ids and tier == "opinion_blog" and "arxiv.org" in main_url.lower():
        tier = "preprint"

    primary_evidence_links: list[dict] = []
    for u_str, lbl in all_urls:
        if u_str.rstrip("/").lower() == main_norm:
            continue
        u_tier, u_host = _classify_single_url_tier(u_str)
        if u_tier in ("peer_reviewed", "preprint", "primary_data", "reference"):
            primary_evidence_links.append({
                "url": u_str,
                "label": lbl or u_host,
                "tier": u_tier,
                "host": u_host,
            })

    lbl_de, lbl_en = tier_labels.get(tier, ("Quelle", "Source"))
    return {
        "tier": tier,
        "labelDe": lbl_de,
        "labelEn": lbl_en,
        "host": host,
        "dois": dois,
        "arxivIds": arxiv_ids,
        "primaryEvidenceCount": len(primary_evidence_links) + (1 if tier in ("peer_reviewed", "primary_data") else 0),
        "linkedPrimaryCount": len(primary_evidence_links),
        "primaryEvidenceLinks": primary_evidence_links[:10],
    }


def _build_factual_verify_query(title: str = "", body: str = "", tags: list | None = None) -> str:
    """Strip clickbait/framing verbs and return a compact factual query for OpenAlex."""
    raw_title = clean_ws(f"{title or ''}")
    raw_body = clean_ws(str(body or "")[:360])
    out: list[str] = []
    seen: set[str] = set()

    def _collect(text_src: str, limit: int):
        for tok in re.findall(r"[A-Za-zÄÖÜäöüß]{3,}", text_src):
            low = tok.lower()
            if low in _VERIFY_FRAMING_STOPWORDS or low in seen:
                continue
            seen.add(low)
            out.append(tok)
            if len(out) >= limit:
                break

    _collect(raw_title, 5)
    if len(out) < 5 and raw_body:
        _collect(raw_body, 6)
    if len(out) < 4 and tags:
        for tg in tags:
            t_clean = re.sub(r"[^A-Za-zÄÖÜäöüß0-9\s-]", "", str(tg or "")).strip()
            if t_clean and t_clean.lower() not in seen and t_clean.lower() not in _VERIFY_FRAMING_STOPWORDS:
                seen.add(t_clean.lower())
                out.append(t_clean)
                if len(out) >= 5:
                    break
    all_low = set(re.findall(r"[a-zäöüß]{3,}", f"{raw_title} {raw_body}".lower()))
    if (all_low & _VERIFY_DEMOGRAPHY_CUES) and not (all_low & _VERIFY_BIO_CUES):
        if "demographic" not in seen and "demography" not in seen and "demografie" not in seen:
            out.append("demographic")
            seen.add("demographic")
        if "projections" not in seen and "fertility" not in seen and len(out) <= 5:
            out.append("projections")
            seen.add("projections")
    return " ".join(out[:7])


def _reconstruct_openalex_abstract(inv_idx: dict | None, max_chars: int = 240) -> str:
    if not isinstance(inv_idx, dict) or not inv_idx:
        return ""
    pos_map: list[tuple[int, str]] = []
    for word, positions in inv_idx.items():
        if not isinstance(positions, list):
            continue
        for p in positions:
            if isinstance(p, int) and 0 <= p < 120:
                pos_map.append((p, str(word)))
    if not pos_map:
        return ""
    pos_map.sort(key=lambda x: x[0])
    txt = clean_ws(" ".join(w for _, w in pos_map))
    return (txt[: max_chars - 1].rstrip() + "…") if len(txt) > max_chars else txt


def _parse_openalex_work(w: dict) -> dict | None:
    if not isinstance(w, dict):
        return None
    title = clean_ws(html.unescape(str(w.get("title") or w.get("display_name") or "")))
    if not title:
        return None
    doi_raw = str(w.get("doi") or "").strip()
    doi_clean = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", doi_raw, flags=re.I)
    doi_url = f"https://doi.org/{doi_clean}" if doi_clean else ""
    prim = w.get("primary_location") if isinstance(w.get("primary_location"), dict) else {}
    src = prim.get("source") if isinstance(prim.get("source"), dict) else {}
    venue = clean_ws(str(src.get("display_name") or ""))[:80]
    oa = w.get("open_access") if isinstance(w.get("open_access"), dict) else {}
    oa_url = str(oa.get("oa_url") or prim.get("pdf_url") or prim.get("landing_page_url") or "").strip()
    if oa_url and not re.match(r"^https?://", oa_url, re.I):
        oa_url = ""
    authors: list[str] = []
    for auth in (w.get("authorships") or [])[:3]:
        if isinstance(auth, dict):
            a_obj = auth.get("author") if isinstance(auth.get("author"), dict) else {}
            nm = clean_ws(str(a_obj.get("display_name") or ""))
            if nm:
                authors.append(nm)
    ref_cnt = w.get("referenced_works_count")
    if not isinstance(ref_cnt, int):
        ref_cnt = len(w.get("referenced_works") or []) if isinstance(w.get("referenced_works"), list) else 0
    pt = w.get("primary_topic") if isinstance(w.get("primary_topic"), dict) else {}
    pt_field = pt.get("field") if isinstance(pt.get("field"), dict) else {}
    field_name = clean_ws(str(pt_field.get("display_name") or ""))[:48]
    return {
        "id": str(w.get("id") or ""),
        "title": title[:160],
        "year": w.get("publication_year") or None,
        "citedByCount": max(0, int(w.get("cited_by_count") or 0)),
        "referencedWorksCount": max(0, int(ref_cnt or 0)),
        "isRetracted": bool(w.get("is_retracted")),
        "isOpenAccess": bool(oa.get("is_oa")),
        "workType": str(w.get("type") or "article"),
        "venue": venue,
        "field": field_name,
        "authors": authors,
        "doi": doi_clean,
        "doiUrl": doi_url,
        "oaUrl": oa_url,
        "openalexUrl": str(w.get("id") or ""),
        "abstract": _reconstruct_openalex_abstract(w.get("abstract_inverted_index")),
    }


def verify_claim_via_openalex(
    *,
    title: str = "",
    body: str = "",
    url: str = "",
    author: str = "",
    card_format: str = "",
    tags: list | None = None,
    outgoing_links: list | None = None,
    custom_query: str = "",
    allow_local_test: bool = False,
) -> dict:
    """
    Deterministic epistemic evidence check via OpenAlex (zero API key, zero tracking).
    Returns: source tier, primary evidence count, exact DOI/arXiv citation & retraction status,
    and top relevance-weighted scholarly works on the underlying topic.
    """
    epistemic = classify_epistemic_source(
        url=url,
        author=author,
        title=title,
        card_format=card_format,
        outgoing_links=outgoing_links,
        body=body,
    )
    custom_clean = clean_ws(str(custom_query or ""))[:140]
    query_used = custom_clean or _build_factual_verify_query(title=title, body=body, tags=tags)
    cache_key = hashlib.sha256(
        json.dumps(
            {"u": url, "t": title[:100], "d": epistemic["dois"][:2], "a": epistemic["arxivIds"][:2], "q": query_used},
            sort_keys=True,
        ).encode("utf-8", errors="ignore")
    ).hexdigest()
    now = time.time()
    with _VERIFY_CACHE_LOCK:
        cached = _VERIFY_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _VERIFY_CACHE_TTL_SEC:
            return {**cached[1], "epistemic": epistemic}

    select_fields = "id,doi,title,display_name,publication_year,cited_by_count,referenced_works_count,is_retracted,type,primary_location,primary_topic,open_access,authorships,abstract_inverted_index"
    headers = {"Accept": "application/json", "User-Agent": _OPENALEX_UA}
    exact_work: dict | None = None
    related_works: list[dict] = []
    offline_note = ""

    # 1. Exact DOI lookup first (highest precision: exact citations & is_retracted!)
    if epistemic["dois"]:
        doi0 = epistemic["dois"][0]
        try:
            enc_doi = urllib.parse.quote(f"https://doi.org/{doi0}", safe="")
            raw, ctype, _ = fetch_url_bytes(
                f"https://api.openalex.org/works/{enc_doi}?select={select_fields}",
                allow_local_test=allow_local_test,
                extra_headers=headers,
            )
            exact_work = _parse_openalex_work(json.loads(decode_bytes(raw, ctype)))
        except Exception:
            pass
    elif epistemic["arxivIds"]:
        aid0 = re.sub(r"v\d+$", "", epistemic["arxivIds"][0], flags=re.I)
        try:
            q_aid = urllib.parse.quote(aid0)
            raw, ctype, _ = fetch_url_bytes(
                f"https://api.openalex.org/works?search={q_aid}&per-page=3&select={select_fields}",
                allow_local_test=allow_local_test,
                extra_headers=headers,
            )
            pl = json.loads(decode_bytes(raw, ctype))
            for cand in (pl.get("results") or []):
                pw = _parse_openalex_work(cand)
                if pw:
                    exact_work = pw
                    break
        except Exception:
            pass

    # 2. Factual topic scholarly literature lookup (relevance-first + light citation weight)
    if query_used:
        try:
            q_enc = urllib.parse.quote(query_used)
            raw, ctype, _ = fetch_url_bytes(
                f"https://api.openalex.org/works?search={q_enc}&per-page=10&select={select_fields}",
                allow_local_test=allow_local_test,
                extra_headers=headers,
            )
            pl = json.loads(decode_bytes(raw, ctype))
            scored: list[tuple[float, dict]] = []
            exact_id = (exact_work or {}).get("id") or ""
            q_low_set = set(re.findall(r"[a-zäöüß]{3,}", f"{query_used} {title} {body[:200]}".lower()))
            is_human_demo = bool(q_low_set & _VERIFY_DEMOGRAPHY_CUES) and not bool(q_low_set & _VERIFY_BIO_CUES)
            for rank_idx, item in enumerate(pl.get("results") or []):
                pw = _parse_openalex_work(item)
                if not pw or (exact_id and pw["id"] == exact_id):
                    continue
                if pw["isRetracted"]:
                    continue
                rel_base = max(0.32, 1.0 - rank_idx * 0.07)
                cite_boost = 1.0 + 0.14 * math.log1p(pw["citedByCount"])
                venue_boost = 1.12 if pw["venue"] else 1.0
                bio_penalty = 0.22 if (is_human_demo and pw["field"] in ("Agricultural and Biological Sciences", "Veterinary")) else 1.0
                scored.append((rel_base * cite_boost * venue_boost * bio_penalty, pw))
            scored.sort(key=lambda x: x[0], reverse=True)
            related_works = [w for _, w in scored[:4]]
        except Exception as exc:
            offline_note = f"OpenAlex momentan nicht erreichbar ({str(exc)[:60]})"

    res = {
        "ok": True,
        "epistemic": epistemic,
        "queryUsed": query_used,
        "exactWork": exact_work,
        "relatedWorks": related_works,
        "offlineNote": offline_note,
    }
    if not offline_note:
        with _VERIFY_CACHE_LOCK:
            if len(_VERIFY_CACHE) > 256:
                _VERIFY_CACHE.clear()
            _VERIFY_CACHE[cache_key] = (now, res)
    return res


# ==================== SOCIAL RELAY (v60): STDLIB ECDSA P-256 + SQLITE + ATOM 1.0 ====================
# Zero external dependencies, Kerckhoffs-safe: every post & deletion is cryptographically verified!
P256_P = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
P256_A = P256_P - 3
P256_B = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
P256_GX = 0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296
P256_GY = 0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5

# NIST FIPS 186-4 P-384 (secp384r1) curve parameters for v233 ECDH P-384 key validation
P384_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFFFF0000000000000000FFFFFFFF
P384_A = P384_P - 3
P384_B = 0xB3312FA7E23EE7E4988E056BE3F82D19181D9C6EFE8141120314088F5013875AC656398D8A2ED19D2A85C8EDD3EC2AEF


def _validate_p384_point(enc_b64u: str) -> None:
    enc_raw = _b64u_decode(enc_b64u)
    if len(enc_raw) != 97 or enc_raw[0] != 0x04:
        raise ValueError("Expected 97-byte uncompressed P-384 point")
    ex = int.from_bytes(enc_raw[1:49], "big")
    ey = int.from_bytes(enc_raw[49:97], "big")
    if not (0 <= ex < P384_P and 0 <= ey < P384_P) or (ey * ey - (ex * ex * ex + P384_A * ex + P384_B)) % P384_P != 0:
        raise ValueError("Point not on P-384 curve")


def _b64u_decode(s: str) -> bytes:
    raw = str(s or "").strip()
    pad = "=" * ((4 - len(raw) % 4) % 4)
    return base64.urlsafe_b64decode(raw + pad)


def _p256_add(p1: tuple[int, int] | None, p2: tuple[int, int] | None) -> tuple[int, int] | None:
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    x1, y1 = p1
    x2, y2 = p2
    if x1 == x2:
        if (y1 + y2) % P256_P == 0:
            return None
        lam = ((3 * x1 * x1 + P256_A) * pow((2 * y1) % P256_P, -1, P256_P)) % P256_P
    else:
        lam = ((y2 - y1) * pow((x2 - x1) % P256_P, -1, P256_P)) % P256_P
    x3 = (lam * lam - x1 - x2) % P256_P
    y3 = (lam * (x1 - x3) - y1) % P256_P
    return (x3, y3)


def _p256_mul(k: int, pt: tuple[int, int]) -> tuple[int, int] | None:
    res: tuple[int, int] | None = None
    addend: tuple[int, int] | None = pt
    n = k % P256_N
    while n > 0:
        if n & 1:
            res = _p256_add(res, addend)
        addend = _p256_add(addend, addend)
        n >>= 1
    return res


def p256_pub_id(pub_b64u: str) -> str:
    raw = _b64u_decode(pub_b64u)
    if len(raw) != 65 or raw[0] != 0x04:
        raise ValueError("Ungültiger Public Key (erwartet unkomprimiertes P-256)")
    return hashlib.sha256(raw).hexdigest()[:12]


def verify_p256_signature(pub_b64u: str, sig_b64u: str, message: bytes) -> bool:
    """Verify WebCrypto IEEE-P1363 (64-byte r||s) ECDSA-SHA-256 signature over raw P-256 public key."""
    try:
        pub_raw = _b64u_decode(pub_b64u)
        sig_raw = _b64u_decode(sig_b64u)
        if len(pub_raw) != 65 or pub_raw[0] != 0x04 or len(sig_raw) != 64:
            return False
        qx = int.from_bytes(pub_raw[1:33], "big")
        qy = int.from_bytes(pub_raw[33:65], "big")
        if not (0 <= qx < P256_P and 0 <= qy < P256_P):
            return False
        if (qy * qy - (qx * qx * qx + P256_A * qx + P256_B)) % P256_P != 0:
            return False
        r = int.from_bytes(sig_raw[:32], "big")
        s = int.from_bytes(sig_raw[32:64], "big")
        if not (1 <= r < P256_N and 1 <= s < P256_N):
            return False
        z = int.from_bytes(hashlib.sha256(message).digest(), "big")
        w = pow(s, -1, P256_N)
        u1 = (z * w) % P256_N
        u2 = (r * w) % P256_N
        p1 = _p256_mul(u1, (P256_GX, P256_GY))
        p2 = _p256_mul(u2, (qx, qy))
        pt = _p256_add(p1, p2)
        return pt is not None and (pt[0] % P256_N) == r
    except Exception:
        return False


def canonicalize_social_target(raw_url: str) -> str:
    s = str(raw_url or "").strip()
    if not s:
        return ""
    if s.startswith("card:") or s.startswith("sheet:"):
        return s[:220]
    p = urllib.parse.urlparse(s)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise ValueError("Ungültige Ziel-URL")
    host = p.hostname.lower()
    path = p.path.rstrip("/") or "/"
    # Drop tracking query parameters so everyone lands on the same thread
    q_pairs = [
        (k, v)
        for k, v in urllib.parse.parse_qsl(p.query, keep_blank_values=False)
        if not k.lower().startswith(("utm_", "fbclid", "gclid", "mc_", "ref"))
    ]
    q_str = urllib.parse.urlencode(sorted(q_pairs))
    port = f":{p.port}" if p.port and p.port not in (80, 443) else ""
    return f"{p.scheme.lower()}://{host}{port}{path}{f'?{q_str}' if q_str else ''}"[:400]


SOCIAL_ALLOWED_HTML_TAGS = {
    "p", "br", "strong", "b", "em", "i", "u", "s", "code", "a", "ul", "ol", "li",
    "blockquote", "aside", "figure", "figcaption", "h2", "h3", "h4", "hr", "div", "span", "img",
    "audio", "sup", "sub", "button",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td",
    "math", "mrow", "mi", "mn", "mo", "mfrac", "msup", "msub", "msubsup", "msqrt", "mroot",
    "mover", "munder", "munderover", "mtable", "mtr", "mtd", "mtext", "mpadded", "mstyle",
}
_SAFE_IMG_DATA_RE = re.compile(r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$", re.I)
_SAFE_GRID_STYLE_RE = re.compile(
    r"^(?:grid-template-columns\s*:\s*(?:minmax\(0,\s*\d+fr\)\s*){1,12}"
    r"|grid-template-rows\s*:\s*(?:minmax\(min-content,\s*\d+fr\)\s*){1,12});?$"
)
_SAFE_PIN_STYLE_RE = re.compile(r"^left\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s*;\s*top\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s*;?$")
_SAFE_IMG_FOCUS_STYLE_RE = re.compile(
    r"^(?:object-position\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s+\d{1,3}(?:\.\d{1,2})?%\s*;?\s*)?"
    r"(?:transform\s*:\s*scale\(\d(?:\.\d{1,2})?\)\s*;\s*transform-origin\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s+\d{1,3}(?:\.\d{1,2})?%\s*;?)?$"
)
_SAFE_WF_BAR_STYLE_RE = re.compile(r"^height\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s*;?$")
_SAFE_SH_STYLE_DATA_RE = re.compile(r"^[a-z0-9#;=_-]{1,160}$", re.I)


def _is_safe_social_style(val: str) -> bool:
    s = (val or "").strip()
    if not s:
        return False
    return bool(
        _SAFE_GRID_STYLE_RE.fullmatch(s)
        or _SAFE_PIN_STYLE_RE.fullmatch(s)
        or _SAFE_IMG_FOCUS_STYLE_RE.fullmatch(s)
        or _SAFE_WF_BAR_STYLE_RE.fullmatch(s)
    )


class _SocialHtmlValidator(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.unsafe_reason: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
        t = tag.lower()
        if t not in SOCIAL_ALLOWED_HTML_TAGS:
            self.unsafe_reason = f"Unzulässiges HTML-Tag <{t}>"
            return
        for k, v in attrs:
            kl = (k or "").lower()
            val = (v or "").strip()
            if kl.startswith("on") or kl in ("srcdoc", "formaction", "autoplay"):
                self.unsafe_reason = f"Unzulässiges Attribut {kl}"
                return
            if kl == "style":
                if not _is_safe_social_style(val):
                    self.unsafe_reason = "Unzulässiges style-Attribut"
                    return
            if kl == "data-sh-style" and val:
                if not _SAFE_SH_STYLE_DATA_RE.fullmatch(val):
                    self.unsafe_reason = "Unzulässiges Blatt-Stil-Attribut"
                    return
            if kl == "href" and val:
                if not (re.match(r"^https?://", val, re.I) or val.startswith("#")):
                    self.unsafe_reason = "Unzulässiges Link-Schema"
                    return
            if kl in ("data-sh-audio-url", "data-sh-audio-embed", "data-sh-audio-source") and val:
                if not re.match(r"^https://", val, re.I):
                    self.unsafe_reason = "Unzulässige Audio-Quelle"
                    return
            if kl == "src" and val:
                if t == "audio":
                    if not re.match(r"^https://", val, re.I):
                        self.unsafe_reason = "Unzulässige Audio-Quelle"
                        return
                elif not (re.match(r"^https?://", val, re.I) or _SAFE_IMG_DATA_RE.match(val)):
                    self.unsafe_reason = "Unzulässige Bildquelle"
                    return


def validate_safe_social_html(raw_html: str) -> None:
    if not raw_html:
        return
    if len(raw_html) > 84_000:
        raise ValueError("HTML-Inhalt zu groß (max. 84 KB)")
    parser = _SocialHtmlValidator()
    parser.feed(raw_html)
    parser.close()
    if parser.unsafe_reason:
        raise ValueError(parser.unsafe_reason)


SOCIAL_VIS_MODES = ("all", "deg3", "deg2", "deg1", "mutual", "none")
_VIS_MAX_HOPS: dict[str, int | None] = {"all": None, "deg3": 3, "deg2": 2, "deg1": 1, "mutual": 0, "none": -1}


def normalize_social_vis(raw: str | None) -> str:
    v = str(raw or "all").strip().lower()
    return v if v in _VIS_MAX_HOPS else "all"


def compute_social_name_hash(author_name: str, name_salt: str) -> str:
    return hashlib.sha256(f"{author_name}\n{name_salt}".encode("utf-8")).hexdigest()


def compute_social_html_hash(raw_html: str) -> str:
    return hashlib.sha256(str(raw_html or "").encode("utf-8")).hexdigest()


def build_social_sign_payload(
    *,
    kind: str,
    target_url: str,
    author_name: str,
    burner: bool,
    title: str,
    body_text: str,
    body_html: str,
    created_at: int,
    pub_key: str,
) -> bytes:
    return "\n".join(
        [
            "feed-social-v1",
            kind,
            target_url,
            author_name,
            "1" if burner else "0",
            title,
            body_text,
            body_html,
            str(int(created_at)),
            pub_key,
        ]
    ).encode("utf-8")


def build_social_sign_payload_v2(
    *,
    kind: str,
    target_url: str,
    name_hash: str,
    burner: bool,
    name_visibility: str,
    content_visibility: str,
    title: str,
    body_text: str,
    body_html: str,
    created_at: int,
    pub_key: str,
) -> bytes:
    return "\n".join(
        [
            "feed-social-v2",
            kind,
            target_url,
            name_hash,
            "1" if burner else "0",
            name_visibility,
            content_visibility,
            title,
            body_text,
            body_html,
            str(int(created_at)),
            pub_key,
        ]
    ).encode("utf-8")


def build_social_sign_payload_v3(
    *,
    kind: str,
    target_url: str,
    name_hash: str,
    burner: bool,
    name_visibility: str,
    content_visibility: str,
    media_visibility: str,
    title: str,
    body_text: str,
    html_full_hash: str,
    html_text_hash: str,
    created_at: int,
    pub_key: str,
) -> bytes:
    return "\n".join(
        [
            "feed-social-v3",
            kind,
            target_url,
            name_hash,
            "1" if burner else "0",
            name_visibility,
            content_visibility,
            media_visibility,
            title,
            body_text,
            html_full_hash,
            html_text_hash,
            str(int(created_at)),
            pub_key,
        ]
    ).encode("utf-8")


def build_social_delete_payload(*, post_id: str, created_at: int, pub_key: str) -> bytes:
    return "\n".join(["feed-social-delete-v1", post_id, str(int(created_at)), pub_key]).encode("utf-8")


def build_social_vouch_payload(
    *,
    target_pub_id: str,
    weight: int,
    target_name: str,
    created_at: int,
    pub_key: str,
) -> bytes:
    return "\n".join(
        ["feed-social-vouch-v1", target_pub_id, str(int(weight)), target_name, str(int(created_at)), pub_key]
    ).encode("utf-8")


_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_VALID_CARD_BACK_PATTERNS = {"grid", "dots", "hatch", "frame", "solid", "image"}
_VALID_CARD_BACK_FONTS = {"mono", "serif", "sans"}


def sanitize_card_back(raw: object) -> dict:
    d = raw if isinstance(raw, dict) else {}
    pat = str(d.get("pattern") or "grid").strip().lower()
    if pat not in _VALID_CARD_BACK_PATTERNS:
        pat = "grid"
    font = str(d.get("font") or "mono").strip().lower()
    if font not in _VALID_CARD_BACK_FONTS:
        font = "mono"
    bg = str(d.get("bg") or "#f5f4f0").strip()
    if not _HEX_COLOR_RE.fullmatch(bg):
        bg = "#f5f4f0"
    ink = str(d.get("ink") or "#1a1a1a").strip()
    if not _HEX_COLOR_RE.fullmatch(ink):
        ink = "#1a1a1a"
    monogram = re.sub(r"[\r\n\t]+", " ", str(d.get("monogram") or "")).strip()[:6]
    img = str(d.get("imageUrl") or "").strip()
    if img and not (re.match(r"^https?://", img, re.I) or re.match(r"^data:image/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$", img)):
        img = ""
    if len(img) > 160_000:
        img = ""
    return {"pattern": pat, "font": font, "bg": bg.lower(), "ink": ink.lower(), "monogram": monogram, "imageUrl": img}


def sanitize_space_layout(raw: object) -> dict[str, dict[str, int]]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, int]] = {}
    for k, v in list(raw.items())[:120]:
        key = re.sub(r"[^A-Za-z0-9_.:-]", "", str(k or ""))[:80]
        if not key or not isinstance(v, dict):
            continue
        try:
            gx = max(-24, min(24, int(round(float(v.get("gx", 0))))))
            gy = max(-24, min(24, int(round(float(v.get("gy", 0))))))
        except (TypeError, ValueError):
            continue
        out[key] = {"gx": gx, "gy": gy}
    return out


def canonical_json_str(obj: object) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def build_social_profile_payload(
    *,
    display_name: str,
    bio: str,
    card_back: dict,
    grid_lock: bool,
    show_locked_backs: bool,
    layout: dict,
    updated_at: int,
    pub_key: str,
    enc_pub_key: str = "",
    enc_pub_key_384: str = "",
) -> bytes:
    ver = "feed-social-profile-v3" if enc_pub_key_384 else ("feed-social-profile-v2" if enc_pub_key else "feed-social-profile-v1")
    parts = [
        ver,
        display_name,
        bio,
        canonical_json_str(card_back),
        "1" if grid_lock else "0",
        "1" if show_locked_backs else "0",
        canonical_json_str(layout),
        str(int(updated_at)),
        pub_key,
    ]
    if enc_pub_key_384:
        parts.append(enc_pub_key)
        parts.append(enc_pub_key_384)
    elif enc_pub_key:
        parts.append(enc_pub_key)
    return "\n".join(parts).encode("utf-8")


def build_social_auth_payload(*, window_ts: int, pub_key: str) -> bytes:
    return "\n".join(["feed-social-auth-v1", str(int(window_ts)), pub_key]).encode("utf-8")


def build_social_vault_payload(*, rev: int, ciphertext_hash: str, updated_at: int, pub_key: str) -> bytes:
    return "\n".join(["feed-vault-v1", str(int(rev)), str(ciphertext_hash or ""), str(int(updated_at)), pub_key]).encode("utf-8")


def build_social_vault_delete_payload(*, ts: int, pub_key: str) -> bytes:
    return "\n".join(["feed-vault-delete-v1", str(int(ts)), pub_key]).encode("utf-8")


def build_social_room_payload(*, room_id: str, rev: int, ciphertext_hash: str, updated_at: int, pub_key: str) -> bytes:
    """Domain-separated signed payload for E2EE shared room updates (POST /api/social/room)."""
    return "\n".join(
        [
            "feed-room-v1",
            str(room_id),
            str(int(rev)),
            str(ciphertext_hash),
            str(int(updated_at)),
            str(pub_key),
        ]
    ).encode("utf-8")


def build_social_room_delete_payload(*, ts: int, room_id: str, pub_key: str) -> bytes:
    """Domain-separated signed payload for owner-only room deletion / key rotation (DELETE /api/social/room)."""
    return "\n".join(
        [
            "feed-room-delete-v1",
            str(int(ts)),
            str(room_id),
            str(pub_key),
        ]
    ).encode("utf-8")


def verify_room_delete_header(raw_header: str | None, room_id: str) -> str | None:
    """Verify domain-separated X-Feed-Room-Delete: v1.<ts>.<pub_key>.<sig> header bound to exact room_id (120s window)."""
    s = str(raw_header or "").strip()
    clean_rid = re.sub(r"[^a-f0-9]", "", str(room_id or "").lower())
    if not s or len(clean_rid) < 16 or len(clean_rid) > 40:
        return None
    parts = s.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        return None
    try:
        ts = int(parts[1])
    except ValueError:
        return None
    pub_key, sig = parts[2].strip(), parts[3].strip()
    now_s = int(time.time())
    if abs(now_s - ts) > 120 or not pub_key or not sig:
        return None
    try:
        pub_id = p256_pub_id(pub_key)
    except ValueError:
        return None
    msg = build_social_room_delete_payload(ts=ts, room_id=clean_rid, pub_key=pub_key)
    if not verify_p256_signature(pub_key, sig, msg):
        return None
    return pub_id


def verify_vault_delete_header(raw_header: str | None) -> str | None:
    """Verify domain-separated X-Feed-Vault-Delete: v1.<ts>.<pub_key>.<sig> header (120s window, never replayable from GET auth)."""
    s = str(raw_header or "").strip()
    if not s:
        return None
    parts = s.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        return None
    try:
        ts = int(parts[1])
    except ValueError:
        return None
    pub_key, sig = parts[2].strip(), parts[3].strip()
    now_s = int(time.time())
    if abs(now_s - ts) > 120 or not pub_key or not sig:
        return None
    try:
        pub_id = p256_pub_id(pub_key)
    except ValueError:
        return None
    msg = build_social_vault_delete_payload(ts=ts, pub_key=pub_key)
    if not verify_p256_signature(pub_key, sig, msg):
        return None
    return pub_id


class VaultConflictError(Exception):
    def __init__(self, remote: dict):
        super().__init__("Vault revision conflict")
        self.remote = remote


_AUTH_CACHE_LOCK = threading.Lock()
_AUTH_HEADER_CACHE: dict[tuple[str, int, str], tuple[str, float]] = {}


def verify_viewer_auth_header(raw_header: str | None) -> str | None:
    """Verify optional X-Feed-Auth: v1.<window_ts>.<pub_key>.<sig> header with 5-min caching."""
    s = str(raw_header or "").strip()
    if not s:
        return None
    parts = s.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        return None
    try:
        window_ts = int(parts[1])
    except ValueError:
        return None
    pub_key, sig = parts[2].strip(), parts[3].strip()
    now_s = int(time.time())
    if abs(now_s - window_ts) > 600 or not pub_key or not sig:
        return None
    cache_key = (pub_key, window_ts, sig)
    with _AUTH_CACHE_LOCK:
        cached = _AUTH_HEADER_CACHE.get(cache_key)
        if cached and cached[1] > time.time():
            return cached[0]
    try:
        pub_id = p256_pub_id(pub_key)
    except ValueError:
        return None
    msg = build_social_auth_payload(window_ts=window_ts, pub_key=pub_key)
    if not verify_p256_signature(pub_key, sig, msg):
        return None
    with _AUTH_CACHE_LOCK:
        if len(_AUTH_HEADER_CACHE) > 512:
            now_t = time.time()
            stale = [k for k, v in _AUTH_HEADER_CACHE.items() if v[1] <= now_t]
            for k in stale[:256]:
                _AUTH_HEADER_CACHE.pop(k, None)
            if len(_AUTH_HEADER_CACHE) > 512:
                _AUTH_HEADER_CACHE.clear()
        _AUTH_HEADER_CACHE[cache_key] = (pub_id, time.time() + 360.0)
    return pub_id


class SocialStore:
    def __init__(
        self,
        db_path: Path,
        *,
        e2ee_ttl_days: int = 14,
        room_ttl_days: int = 90,
        vault_ttl_days: int = 180,
    ):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.e2ee_ttl_days = max(0, int(e2ee_ttl_days))
        self.room_ttl_days = max(0, int(room_ttl_days))
        self.vault_ttl_days = max(0, int(vault_ttl_days))
        self._last_purge_ts = 0.0
        self._lock = threading.Lock()
        self._init_db()
        self.purge_expired()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        # Physically zero freed pages on DELETE/UPDATE so deleted posts, rotated rooms & purged vaults leave zero SQLite remnants
        conn.execute("PRAGMA secure_delete=ON")
        return conn

    def _init_db(self) -> None:
        with self._lock:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
            with self._connect() as conn:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS social_posts (
                        id TEXT PRIMARY KEY,
                        kind TEXT NOT NULL,
                        target_url TEXT NOT NULL DEFAULT '',
                        author_name TEXT NOT NULL,
                        pub_id TEXT NOT NULL,
                        pub_key TEXT NOT NULL,
                        burner INTEGER NOT NULL DEFAULT 0,
                        title TEXT NOT NULL DEFAULT '',
                        body_text TEXT NOT NULL DEFAULT '',
                        body_html TEXT NOT NULL DEFAULT '',
                        tags_json TEXT NOT NULL DEFAULT '[]',
                        created_at INTEGER NOT NULL,
                        sig TEXT NOT NULL,
                        sig_version INTEGER NOT NULL DEFAULT 1,
                        name_salt TEXT NOT NULL DEFAULT '',
                        name_hash TEXT NOT NULL DEFAULT '',
                        name_visibility TEXT NOT NULL DEFAULT 'all',
                        content_visibility TEXT NOT NULL DEFAULT 'all',
                        media_visibility TEXT NOT NULL DEFAULT 'all',
                        body_html_text TEXT NOT NULL DEFAULT '',
                        html_full_hash TEXT NOT NULL DEFAULT '',
                        html_text_hash TEXT NOT NULL DEFAULT ''
                    )
                    """
                )
                existing_cols = {
                    row["name"] for row in conn.execute("PRAGMA table_info(social_posts)").fetchall()
                }
                migrations = [
                    ("sig_version", "INTEGER NOT NULL DEFAULT 1"),
                    ("name_salt", "TEXT NOT NULL DEFAULT ''"),
                    ("name_hash", "TEXT NOT NULL DEFAULT ''"),
                    ("name_visibility", "TEXT NOT NULL DEFAULT 'all'"),
                    ("content_visibility", "TEXT NOT NULL DEFAULT 'all'"),
                    ("media_visibility", "TEXT NOT NULL DEFAULT 'all'"),
                    ("body_html_text", "TEXT NOT NULL DEFAULT ''"),
                    ("html_full_hash", "TEXT NOT NULL DEFAULT ''"),
                    ("html_text_hash", "TEXT NOT NULL DEFAULT ''"),
                    ("geo_json", "TEXT NOT NULL DEFAULT ''"),
                    ("expires_at", "INTEGER NOT NULL DEFAULT 0"),
                ]
                for col, ddl in migrations:
                    if col not in existing_cols:
                        conn.execute(f"ALTER TABLE social_posts ADD COLUMN {col} {ddl}")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_social_target ON social_posts(target_url, created_at DESC)")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_social_pub ON social_posts(pub_id, created_at DESC)")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_social_time ON social_posts(created_at DESC)")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_social_expires ON social_posts(expires_at)")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS social_vouches (
                        voucher_pub_id TEXT NOT NULL,
                        target_pub_id TEXT NOT NULL,
                        weight INTEGER NOT NULL DEFAULT 1,
                        target_name TEXT NOT NULL DEFAULT '',
                        created_at INTEGER NOT NULL,
                        voucher_pub_key TEXT NOT NULL,
                        sig TEXT NOT NULL,
                        PRIMARY KEY (voucher_pub_id, target_pub_id)
                    )
                    """
                )
                conn.execute("CREATE INDEX IF NOT EXISTS idx_social_vouch_target ON social_vouches(target_pub_id)")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS social_profiles (
                        pub_id TEXT PRIMARY KEY,
                        pub_key TEXT NOT NULL,
                        display_name TEXT NOT NULL DEFAULT '',
                        bio TEXT NOT NULL DEFAULT '',
                        card_back_json TEXT NOT NULL DEFAULT '{}',
                        grid_lock INTEGER NOT NULL DEFAULT 1,
                        show_locked_backs INTEGER NOT NULL DEFAULT 1,
                        layout_json TEXT NOT NULL DEFAULT '{}',
                        updated_at INTEGER NOT NULL,
                        sig TEXT NOT NULL,
                        enc_pub_key TEXT NOT NULL DEFAULT '',
                        enc_pub_key_384 TEXT NOT NULL DEFAULT ''
                    )
                    """
                )
                prof_cols = {
                    row["name"] for row in conn.execute("PRAGMA table_info(social_profiles)").fetchall()
                }
                if "enc_pub_key" not in prof_cols:
                    conn.execute("ALTER TABLE social_profiles ADD COLUMN enc_pub_key TEXT NOT NULL DEFAULT ''")
                if "enc_pub_key_384" not in prof_cols:
                    conn.execute("ALTER TABLE social_profiles ADD COLUMN enc_pub_key_384 TEXT NOT NULL DEFAULT ''")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS social_vaults (
                        pub_id TEXT PRIMARY KEY,
                        pub_key TEXT NOT NULL,
                        rev INTEGER NOT NULL DEFAULT 1,
                        ciphertext TEXT NOT NULL,
                        updated_at INTEGER NOT NULL,
                        sig TEXT NOT NULL
                    )
                    """
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS social_rooms (
                        room_id TEXT PRIMARY KEY,
                        owner_pub_id TEXT NOT NULL,
                        owner_pub_key TEXT NOT NULL,
                        token_hash TEXT NOT NULL,
                        rev INTEGER NOT NULL DEFAULT 1,
                        ciphertext TEXT NOT NULL,
                        updated_at INTEGER NOT NULL,
                        last_pub_id TEXT NOT NULL DEFAULT '',
                        write_policy TEXT NOT NULL DEFAULT 'anyone'
                    )
                    """
                )
                room_cols = {
                    row["name"] for row in conn.execute("PRAGMA table_info(social_rooms)").fetchall()
                }
                if "write_policy" not in room_cols:
                    conn.execute("ALTER TABLE social_rooms ADD COLUMN write_policy TEXT NOT NULL DEFAULT 'anyone'")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS federation_peers (
                        peer_url TEXT PRIMARY KEY,
                        last_since INTEGER NOT NULL DEFAULT 0,
                        last_ok_at INTEGER NOT NULL DEFAULT 0,
                        last_error TEXT NOT NULL DEFAULT '',
                        ingested_posts INTEGER NOT NULL DEFAULT 0,
                        ingested_profiles INTEGER NOT NULL DEFAULT 0,
                        ingested_vouches INTEGER NOT NULL DEFAULT 0
                    )
                    """
                )

                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS shared_recipes (
                        slug TEXT PRIMARY KEY,
                        token TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        expires_at INTEGER NOT NULL
                    )
                    """
                )
                conn.execute("CREATE INDEX IF NOT EXISTS idx_shared_recipes_exp ON shared_recipes(expires_at)")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS live_sheets (
                        sheet_id TEXT PRIMARY KEY,
                        edit_secret_hash TEXT NOT NULL,
                        token TEXT NOT NULL,
                        title TEXT NOT NULL DEFAULT '',
                        updated_at INTEGER NOT NULL
                    )
                    """
                )
                conn.execute("CREATE INDEX IF NOT EXISTS idx_live_sheets_upd ON live_sheets(updated_at)")

    def create_short_recipe(self, raw_token: str, ttl_days: int = 180) -> str:
        tok = str(raw_token or "").strip()
        prefix = ""
        if tok.startswith("#sheet=") or tok.startswith("sheet:"):
            prefix = "sheet:"
            tok = tok.split("=", 1)[1].strip() if tok.startswith("#sheet=") else tok[len("sheet:"):].strip()
            if not re.fullmatch(r"[A-Za-z0-9_-]{16,32768}", tok):
                raise ValueError("Ungültiges Blatt-Share-Token")
        else:
            if tok.startswith("#card-recipe="):
                tok = tok[len("#card-recipe="):].strip()
            if not re.fullmatch(r"[A-Za-z0-9_.-]{16,32768}", tok):
                raise ValueError("Ungültiges Karten-Rezept-Token")
        stored_tok = f"{prefix}{tok}"
        slug = hashlib.sha256(stored_tok.encode("utf-8")).hexdigest()[:10]
        now_ts = int(time.time())
        exp_ts = now_ts + max(1, int(ttl_days)) * 86400
        with self._lock:
            with self._connect() as conn:
                self._maybe_purge_unlocked(conn)
                conn.execute(
                    """
                    INSERT INTO shared_recipes (slug, token, created_at, expires_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(slug) DO UPDATE SET expires_at = excluded.expires_at
                    """,
                    (slug, stored_tok, now_ts, exp_ts),
                )
        return slug

    def get_short_recipe(self, raw_slug: str) -> str | None:
        slug = str(raw_slug or "").strip().lower()
        if not re.fullmatch(r"[a-f0-9]{6,24}", slug):
            return None
        now_ts = int(time.time())
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT token, expires_at FROM shared_recipes WHERE slug = ?",
                    (slug,),
                ).fetchone()
                if not row:
                    return None
                if int(row["expires_at"] or 0) > 0 and int(row["expires_at"]) <= now_ts:
                    conn.execute("DELETE FROM shared_recipes WHERE slug = ?", (slug,))
                    return None
                return str(row["token"])

    def upsert_live_sheet(
        self,
        raw_sheet_id: str,
        raw_secret: str,
        raw_token: str,
        raw_title: str = "",
    ) -> dict:
        sid = str(raw_sheet_id or "").strip().lower()
        if not sid:
            sid = secrets.token_hex(5)
        if not re.fullmatch(r"[a-f0-9]{8,24}", sid):
            raise ValueError("Ungültige Live-Blatt-ID")
        sec = str(raw_secret or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,96}", sec):
            raise ValueError("Ungültiger Schreib-Schlüssel")
        tok = str(raw_token or "").strip()
        if tok.startswith("#sheet="):
            tok = tok[len("#sheet="):].strip()
        elif tok.startswith("sheet:"):
            tok = tok[len("sheet:"):].strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{12,65536}", tok):
            raise ValueError("Ungültiges Blatt-Token")
        title = str(raw_title or "").strip()[:120]
        sec_hash = hashlib.sha256(sec.encode("utf-8")).hexdigest()
        now_ms = int(time.time() * 1000)
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT edit_secret_hash, updated_at FROM live_sheets WHERE sheet_id = ?",
                    (sid,),
                ).fetchone()
                if row is not None:
                    if not hmac.compare_digest(str(row["edit_secret_hash"]), sec_hash):
                        raise PermissionError("Schreib-Schlüssel passt nicht zu diesem Blatt")
                    prev_ms = int(row["updated_at"] or 0)
                    upd_ms = max(now_ms, prev_ms + 1)
                    conn.execute(
                        "UPDATE live_sheets SET token = ?, title = ?, updated_at = ? WHERE sheet_id = ?",
                        (tok, title, upd_ms, sid),
                    )
                    created = False
                else:
                    upd_ms = now_ms
                    conn.execute(
                        "INSERT INTO live_sheets (sheet_id, edit_secret_hash, token, title, updated_at) VALUES (?, ?, ?, ?, ?)",
                        (sid, sec_hash, tok, title, upd_ms),
                    )
                    created = True
        return {"id": sid, "title": title, "updated_at": upd_ms, "created": created}

    def get_live_sheet(self, raw_sheet_id: str) -> dict | None:
        sid = str(raw_sheet_id or "").strip().lower()
        if not re.fullmatch(r"[a-f0-9]{8,24}", sid):
            return None
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT sheet_id, token, title, updated_at FROM live_sheets WHERE sheet_id = ?",
                    (sid,),
                ).fetchone()
                if not row:
                    return None
                return {
                    "id": str(row["sheet_id"]),
                    "token": str(row["token"]),
                    "title": str(row["title"] or ""),
                    "updated_at": int(row["updated_at"] or 0),
                }

    def _purge_expired_unlocked(self, conn: sqlite3.Connection, now_ts: int) -> dict:
        """Purge expired E2EE posts & abandoned ciphertexts; PRAGMA secure_delete=ON zeroes freed pages."""
        e2ee_sec = self.e2ee_ttl_days * 86400
        room_sec = self.room_ttl_days * 86400
        vault_sec = self.vault_ttl_days * 86400
        del_posts = conn.execute(
            "DELETE FROM social_posts WHERE expires_at > 0 AND expires_at <= ?",
            (now_ts,),
        ).rowcount or 0
        if e2ee_sec > 0:
            del_posts += (
                conn.execute(
                    "DELETE FROM social_posts WHERE expires_at = 0 AND body_text LIKE 'FEED_E2EE_V1:%' AND created_at > 0 AND created_at <= ?",
                    (now_ts - e2ee_sec,),
                ).rowcount
                or 0
            )
        del_rooms = 0
        if room_sec > 0:
            del_rooms = (
                conn.execute(
                    "DELETE FROM social_rooms WHERE updated_at > 0 AND updated_at <= ?",
                    (now_ts - room_sec,),
                ).rowcount
                or 0
            )
        del_vaults = 0
        if vault_sec > 0:
            del_vaults = (
                conn.execute(
                    "DELETE FROM social_vaults WHERE updated_at > 0 AND updated_at <= ?",
                    (now_ts - vault_sec,),
                ).rowcount
                or 0
            )
        conn.execute(
            "DELETE FROM shared_recipes WHERE expires_at > 0 AND expires_at <= ?",
            (now_ts,),
        )
        self._last_purge_ts = float(now_ts)
        return {"posts": int(del_posts), "rooms": int(del_rooms), "vaults": int(del_vaults)}

    def purge_expired(self, now_ts: int | None = None) -> dict:
        ts = int(now_ts if now_ts is not None else time.time())
        with self._lock:
            with self._connect() as conn:
                return self._purge_expired_unlocked(conn, ts)

    def _maybe_purge_unlocked(self, conn: sqlite3.Connection) -> None:
        now_f = time.time()
        if (now_f - self._last_purge_ts) >= 600.0:
            self._purge_expired_unlocked(conn, int(now_f))

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict:
        try:
            tags = json.loads(row["tags_json"] or "[]")
        except Exception:
            tags = []
        geo_val = None
        try:
            raw_geo = row["geo_json"] if "geo_json" in row.keys() else ""
            if raw_geo:
                parsed_geo = json.loads(raw_geo)
                if isinstance(parsed_geo, dict):
                    geo_val = parsed_geo
        except Exception:
            geo_val = None
        return {
            "id": row["id"],
            "kind": row["kind"],
            "targetUrl": row["target_url"],
            "authorName": row["author_name"],
            "pubId": row["pub_id"],
            "pubKey": row["pub_key"],
            "burner": bool(row["burner"]),
            "title": row["title"],
            "bodyText": row["body_text"],
            "bodyHtml": row["body_html"],
            "tags": tags if isinstance(tags, list) else [],
            **({"geo": geo_val} if geo_val else {}),
            "createdAt": int(row["created_at"]),
            "expiresAt": int(row["expires_at"]) if "expires_at" in row.keys() and row["expires_at"] else 0,
            "sig": row["sig"],
            "sigVersion": int(row["sig_version"] or 1),
            "nameSalt": row["name_salt"] or "",
            "nameHash": row["name_hash"] or "",
            "nameVisibility": normalize_social_vis(row["name_visibility"]),
            "contentVisibility": normalize_social_vis(row["content_visibility"]),
            "mediaVisibility": normalize_social_vis(row["media_visibility"]),
            "bodyHtmlText": row["body_html_text"] or "",
            "htmlFullHash": row["html_full_hash"] or "",
            "htmlTextHash": row["html_text_hash"] or "",
            "nameMasked": False,
            "mediaMasked": False,
        }

    @staticmethod
    def _is_post_federatable_fields(
        content_vis: str,
        name_vis: str,
        media_vis: str,
        body_text: str,
        body_html: str,
    ) -> bool:
        """Strictly allow only fully public posts OR pure client-side E2EE envelopes without gated real names/media."""
        if content_vis == "all" and name_vis == "all" and media_vis == "all":
            return True
        if str(body_text or "").startswith("FEED_E2EE_V1:") and name_vis == "all" and not str(body_html or "").strip():
            return True
        return False

    def create_post(self, payload: dict) -> dict:
        post, _ = self._create_post_ex(payload, allow_historical=False)
        return post

    def _create_post_ex(self, payload: dict, *, allow_historical: bool = False) -> tuple[dict, bool]:
        kind = str(payload.get("kind") or "comment").strip().lower()
        if kind not in ("comment", "sheet"):
            raise ValueError("kind muss 'comment' oder 'sheet' sein")
        target_url = canonicalize_social_target(payload.get("targetUrl") or "")
        author_name = str(payload.get("authorName") or "").strip()[:48]
        if not author_name:
            raise ValueError("Anzeigename fehlt")
        burner = bool(payload.get("burner"))
        title = str(payload.get("title") or "").strip()[:180]
        raw_bt = str(payload.get("bodyText") or "").strip()
        body_text = raw_bt[:96000] if raw_bt.startswith("FEED_E2EE_V1:") else raw_bt[:8000]
        body_html = str(payload.get("bodyHtml") or "")
        if not body_text and not body_html.strip():
            raise ValueError("Inhalt darf nicht leer sein")
        if "/api/local-media/stream" in body_html or "/api/local-media/stream" in body_text:
            raise ValueError("Lokale Mediendateien dürfen nicht öffentlich ans Relay gesendet werden — bitte nur als Verweis mit offiziellem Link teilen")
        validate_safe_social_html(body_html)
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        created_at = int(payload.get("createdAt") or 0)
        now_s = int(time.time())
        if allow_historical:
            if created_at > now_s + 600 or created_at < now_s - 365 * 86400:
                raise ValueError("Zeitstempel außerhalb des Föderations-Fensters")
        elif abs(now_s - created_at) > 600:
            raise ValueError("Zeitstempel außerhalb des erlaubten Fensters (±10 Min.)")
        pub_id = p256_pub_id(pub_key)

        sig_version = int(
            payload.get("sigVersion")
            or (3 if payload.get("htmlFullHash") else 2 if payload.get("nameHash") else 1)
        )
        name_vis = "all" if burner else normalize_social_vis(payload.get("nameVisibility"))
        content_vis = "all" if burner else normalize_social_vis(payload.get("contentVisibility"))
        media_vis = "all" if burner else normalize_social_vis(payload.get("mediaVisibility"))
        name_salt = str(payload.get("nameSalt") or "").strip()[:64]
        name_hash = str(payload.get("nameHash") or "").strip().lower()[:64]
        body_html_text = str(payload.get("bodyHtmlText") or "")
        html_full_hash = str(payload.get("htmlFullHash") or "").strip().lower()[:64]
        html_text_hash = str(payload.get("htmlTextHash") or "").strip().lower()[:64]

        if sig_version == 3:
            if len(name_salt) < 8:
                raise ValueError("nameSalt fehlt oder zu kurz")
            if name_hash != compute_social_name_hash(author_name, name_salt):
                raise ValueError("Ungültiger nameHash für authorName")
            validate_safe_social_html(body_html_text)
            if media_vis != "all" and re.search(r"<img\b", body_html_text, re.I):
                raise ValueError("Text-Variante darf bei Foto-Gate keine <img>-Tags enthalten")
            if html_full_hash != compute_social_html_hash(body_html):
                raise ValueError("Ungültiger htmlFullHash")
            if html_text_hash != compute_social_html_hash(body_html_text):
                raise ValueError("Ungültiger htmlTextHash")
            msg = build_social_sign_payload_v3(
                kind=kind,
                target_url=target_url,
                name_hash=name_hash,
                burner=burner,
                name_visibility=name_vis,
                content_visibility=content_vis,
                media_visibility=media_vis,
                title=title,
                body_text=body_text,
                html_full_hash=html_full_hash,
                html_text_hash=html_text_hash,
                created_at=created_at,
                pub_key=pub_key,
            )
        elif sig_version == 2:
            if len(name_salt) < 8:
                raise ValueError("nameSalt fehlt oder zu kurz")
            expected_hash = compute_social_name_hash(author_name, name_salt)
            if name_hash != expected_hash:
                raise ValueError("Ungültiger nameHash für authorName")
            media_vis = "all"
            body_html_text = ""
            html_full_hash = ""
            html_text_hash = ""
            msg = build_social_sign_payload_v2(
                kind=kind,
                target_url=target_url,
                name_hash=name_hash,
                burner=burner,
                name_visibility=name_vis,
                content_visibility=content_vis,
                title=title,
                body_text=body_text,
                body_html=body_html,
                created_at=created_at,
                pub_key=pub_key,
            )
        elif sig_version == 1:
            if name_vis != "all" or content_vis != "all" or media_vis != "all":
                raise ValueError("Grad-Sichtbarkeit erfordert Signatur-Version 2 oder 3")
            name_salt = ""
            name_hash = ""
            body_html_text = ""
            html_full_hash = ""
            html_text_hash = ""
            msg = build_social_sign_payload(
                kind=kind,
                target_url=target_url,
                author_name=author_name,
                burner=burner,
                title=title,
                body_text=body_text,
                body_html=body_html,
                created_at=created_at,
                pub_key=pub_key,
            )
        else:
            raise ValueError("Unbekannte Signatur-Version")

        if not verify_p256_signature(pub_key, sig, msg):
            raise PermissionError("Ungültige kryptografische Signatur")

        raw_tags = payload.get("tags") or []
        clean_tags = []
        if isinstance(raw_tags, list):
            for tg in raw_tags[:8]:
                c = re.sub(r"[^a-z0-9äöüß_-]", "", str(tg or "").lower().lstrip("#"))[:28]
                if c and c not in clean_tags:
                    clean_tags.append(c)
        geo_json = ""
        raw_geo = payload.get("geo")
        if isinstance(raw_geo, dict):
            enc_s = raw_geo.get("enc")
            if isinstance(enc_s, str) and enc_s.startswith("FEED_E2EE_V1:") and len(enc_s) <= 8192:
                geo_json = json.dumps({"enc": enc_s}, separators=(",", ":"))
            else:
                try:
                    glat = float(raw_geo.get("lat"))
                    glon = float(raw_geo.get("lon"))
                    if -90.0 <= glat <= 90.0 and -180.0 <= glon <= 180.0:
                        gprec = raw_geo.get("precision")
                        if gprec not in ("city", "area", "point"):
                            gprec = "city"
                        gclean = {
                            "lat": round(glat, 4),
                            "lon": round(glon, 4),
                            "precision": gprec,
                            "label": str(raw_geo.get("label") or "").strip()[:64],
                        }
                        if isinstance(raw_geo.get("ts"), (int, float)) and raw_geo["ts"] > 1_000_000_000:
                            gclean["ts"] = int(raw_geo["ts"])
                        geo_json = json.dumps(gclean, ensure_ascii=False, separators=(",", ":"))
                except Exception:
                    geo_json = ""
        is_e2ee_post = str(body_text or "").startswith("FEED_E2EE_V1:")
        raw_ttl = payload.get("ttlSec")
        req_ttl = 0
        if raw_ttl is not None and str(raw_ttl).strip() != "":
            try:
                req_ttl = int(raw_ttl)
            except (TypeError, ValueError):
                req_ttl = 0
        e2ee_default_ttl = self.e2ee_ttl_days * 86400
        if is_e2ee_post:
            max_e2ee_ttl = max(e2ee_default_ttl, 30 * 86400) if e2ee_default_ttl > 0 else 30 * 86400
            if req_ttl > 0:
                eff_ttl = max(300, min(max_e2ee_ttl, req_ttl))
            else:
                eff_ttl = e2ee_default_ttl
        else:
            eff_ttl = max(300, min(365 * 86400, req_ttl)) if req_ttl > 0 else 0
        expires_at = (created_at + eff_ttl) if eff_ttl > 0 else 0
        if allow_historical and expires_at > 0 and expires_at <= now_s:
            raise ValueError("Beitrag bereits abgelaufen")
        post_id = hashlib.sha256(f"{pub_id}:{sig}".encode("utf-8")).hexdigest()[:16]
        with self._lock:
            with self._connect() as conn:
                self._maybe_purge_unlocked(conn)
                exists_row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
                if exists_row is not None and allow_historical:
                    return self._row_to_dict(exists_row), False
                was_new = exists_row is None
                if was_new:
                    pub_cnt = int(conn.execute("SELECT COUNT(*) FROM social_posts WHERE pub_id = ?", (pub_id,)).fetchone()[0])
                    if pub_cnt >= 500:
                        raise ValueError("Maximale Beitragsanzahl pro Identität erreicht (500)")
                    tot_cnt = int(conn.execute("SELECT COUNT(*) FROM social_posts").fetchone()[0])
                    if tot_cnt >= 50_000:
                        raise ValueError("Relay-Speicherlimit erreicht — bitte Betreiber kontaktieren")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO social_posts
                    (id, kind, target_url, author_name, pub_id, pub_key, burner, title, body_text, body_html,
                     tags_json, created_at, sig, sig_version, name_salt, name_hash, name_visibility, content_visibility,
                     media_visibility, body_html_text, html_full_hash, html_text_hash, geo_json, expires_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        post_id, kind, target_url, author_name, pub_id, pub_key,
                        1 if burner else 0, title, body_text, body_html,
                        json.dumps(clean_tags, ensure_ascii=False), created_at, sig,
                        sig_version, name_salt, name_hash, name_vis, content_vis,
                        media_vis, body_html_text, html_full_hash, html_text_hash, geo_json, expires_at,
                    ),
                )
                row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        return self._row_to_dict(row), was_new

    def admin_delete_post(self, post_id: str) -> int:
        """Operator local CLI moderation helper: delete a reported/illegal post by ID."""
        pid = str(post_id or "").strip()
        if not pid:
            return 0
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute("DELETE FROM social_posts WHERE id = ?", (pid,))
                return int(cur.rowcount or 0)

    def admin_purge_pub(self, pub_id: str) -> dict:
        """Operator local CLI moderation helper: purge all posts, vouches & profile for an abusive pubId."""
        pid = re.sub(r"[^a-f0-9]", "", str(pub_id or "").lower())[:16]
        if len(pid) < 8:
            return {"posts": 0, "vouches": 0, "profiles": 0}
        with self._lock:
            with self._connect() as conn:
                c_posts = conn.execute("DELETE FROM social_posts WHERE pub_id = ?", (pid,)).rowcount
                c_vouches = conn.execute(
                    "DELETE FROM social_vouches WHERE voucher_pub_id = ? OR target_pub_id = ?", (pid, pid)
                ).rowcount
                c_prof = conn.execute("DELETE FROM social_profiles WHERE pub_id = ?", (pid,)).rowcount
                return {"posts": int(c_posts or 0), "vouches": int(c_vouches or 0), "profiles": int(c_prof or 0)}

    def delete_post(self, payload: dict) -> bool:
        post_id = str(payload.get("postId") or "").strip()
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        created_at = int(payload.get("createdAt") or 0)
        if not post_id or not pub_key or not sig:
            raise ValueError("Unvollständige Löschanfrage")
        if abs(int(time.time()) - created_at) > 600:
            raise ValueError("Zeitstempel abgelaufen")
        pub_id = p256_pub_id(pub_key)
        msg = build_social_delete_payload(post_id=post_id, created_at=created_at, pub_key=pub_key)
        if not verify_p256_signature(pub_key, sig, msg):
            raise PermissionError("Ungültige Signatur beim Löschen")
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute("DELETE FROM social_posts WHERE id = ? AND pub_id = ?", (post_id, pub_id))
                return cur.rowcount > 0

    def update_post_visibility(self, payload: dict) -> dict:
        """Re-sign & update a post's visibility gates in place (keeps post ID & Portfolio Grid-Lock intact)."""
        post_id = str(payload.get("postId") or "").strip()
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        created_at = int(payload.get("createdAt") or 0)
        if not post_id or not pub_key or not sig:
            raise ValueError("Unvollständige Sichtbarkeits-Änderung")
        if abs(int(time.time()) - created_at) > 600:
            raise ValueError("Zeitstempel abgelaufen")
        pub_id = p256_pub_id(pub_key)
        content_vis = normalize_social_vis(payload.get("contentVisibility"))
        media_vis = normalize_social_vis(payload.get("mediaVisibility") or content_vis)
        name_vis = normalize_social_vis(payload.get("nameVisibility") or "all")
        author_name = str(payload.get("authorName") or "").strip()[:48]
        name_salt = str(payload.get("nameSalt") or "").strip()[:64]
        name_hash = str(payload.get("nameHash") or "").strip().lower()[:64]
        if not author_name or not name_salt or not name_hash:
            raise ValueError("Namens-Commitment fehlt")
        expected_nh = hashlib.sha256(f"{author_name}\n{name_salt}".encode("utf-8")).hexdigest()
        if name_hash != expected_nh:
            raise ValueError("Ungültiges Namens-Commitment")

        with self._lock:
            with self._connect() as conn:
                row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
                if not row:
                    raise ValueError("Beitrag nicht gefunden")
                if row["pub_id"] != pub_id:
                    raise PermissionError("Nur der Autor kann die Sichtbarkeit ändern")
                if int(row["burner"] or 0):
                    raise ValueError("Wegwerf-Beiträge können nicht umgestellt werden")
                body_html = str(row["body_html"] or "")
                body_html_text = str(payload.get("bodyHtmlText") or row["body_html_text"] or "")[:24000]
                html_full_hash = str(payload.get("htmlFullHash") or "").strip().lower()[:64]
                html_text_hash = str(payload.get("htmlTextHash") or "").strip().lower()[:64]
                if html_full_hash != hashlib.sha256(body_html.encode("utf-8")).hexdigest():
                    raise ValueError("HTML-Commitment stimmt nicht überein")
                if html_text_hash != hashlib.sha256(body_html_text.encode("utf-8")).hexdigest():
                    raise ValueError("Text-HTML-Commitment stimmt nicht überein")
                msg = build_social_sign_payload_v3(
                    kind=str(row["kind"] or "sheet"),
                    target_url=str(row["target_url"] or ""),
                    name_hash=name_hash,
                    burner=False,
                    name_visibility=name_vis,
                    content_visibility=content_vis,
                    media_visibility=media_vis,
                    title=str(row["title"] or ""),
                    body_text=str(row["body_text"] or ""),
                    html_full_hash=html_full_hash,
                    html_text_hash=html_text_hash,
                    created_at=created_at,
                    pub_key=pub_key,
                )
                if not verify_p256_signature(pub_key, sig, msg):
                    raise PermissionError("Ungültige Signatur beim Ändern der Sichtbarkeit")
                conn.execute(
                    """
                    UPDATE social_posts
                    SET author_name = ?, name_salt = ?, name_hash = ?,
                        name_visibility = ?, content_visibility = ?, media_visibility = ?,
                        body_html_text = ?, html_full_hash = ?, html_text_hash = ?,
                        created_at = ?, sig = ?, sig_version = 3
                    WHERE id = ? AND pub_id = ?
                    """,
                    (
                        author_name, name_salt, name_hash,
                        name_vis, content_vis, media_vis,
                        body_html_text, html_full_hash, html_text_hash,
                        created_at, sig, post_id, pub_id,
                    ),
                )
                updated = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        return self._row_to_dict(updated)

    def upsert_vouch(self, payload: dict) -> dict:
        res, _ = self._upsert_vouch_ex(payload, allow_historical=False)
        return res

    def _upsert_vouch_ex(self, payload: dict, *, allow_historical: bool = False) -> tuple[dict, bool]:
        target_pub_id = re.sub(r"[^a-f0-9]", "", str(payload.get("targetPubId") or "").lower())[:16]
        if len(target_pub_id) < 8:
            raise ValueError("Ungültige Ziel-ID für Bürgschaft")
        weight = int(payload.get("weight") if payload.get("weight") is not None else 1)
        if weight not in (0, 1, 2):
            raise ValueError("Bürgschafts-Gewicht muss 0 (widerrufen), 1 (Bekannt) oder 2 (Eng) sein")
        target_name = str(payload.get("targetName") or "").strip()[:48]
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        created_at = int(payload.get("createdAt") or 0)
        now_s = int(time.time())
        if allow_historical:
            if created_at > now_s + 600 or created_at < now_s - 365 * 86400:
                raise ValueError("Zeitstempel außerhalb des Föderations-Fensters")
        elif abs(now_s - created_at) > 600:
            raise ValueError("Zeitstempel abgelaufen")
        voucher_pub_id = p256_pub_id(pub_key)
        if voucher_pub_id == target_pub_id:
            raise ValueError("Du kannst nicht für dich selbst bürgen")
        msg = build_social_vouch_payload(
            target_pub_id=target_pub_id,
            weight=weight,
            target_name=target_name,
            created_at=created_at,
            pub_key=pub_key,
        )
        if not verify_p256_signature(pub_key, sig, msg):
            raise PermissionError("Ungültige Signatur für Bürgschaft")
        out_dict = {
            "voucherPubId": voucher_pub_id,
            "targetPubId": target_pub_id,
            "weight": weight,
            "targetName": target_name,
            "createdAt": created_at,
        }
        with self._lock:
            with self._connect() as conn:
                exists_v = conn.execute(
                    "SELECT weight, created_at, sig FROM social_vouches WHERE voucher_pub_id = ? AND target_pub_id = ?",
                    (voucher_pub_id, target_pub_id),
                ).fetchone()
                if allow_historical and exists_v is not None:
                    prev_ts = int(exists_v["created_at"] or 0)
                    if prev_ts > created_at or (prev_ts == created_at and str(exists_v["sig"] or "") == sig):
                        return out_dict, False
                if weight == 0:
                    cur = conn.execute(
                        "DELETE FROM social_vouches WHERE voucher_pub_id = ? AND target_pub_id = ?",
                        (voucher_pub_id, target_pub_id),
                    )
                    return out_dict, bool(cur.rowcount)
                if not exists_v:
                    v_cnt = int(
                        conn.execute(
                            "SELECT COUNT(*) FROM social_vouches WHERE voucher_pub_id = ?",
                            (voucher_pub_id,),
                        ).fetchone()[0]
                    )
                    if v_cnt >= 400:
                        raise ValueError("Maximale Anzahl an Bürgschaften erreicht (400)")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO social_vouches
                    (voucher_pub_id, target_pub_id, weight, target_name, created_at, voucher_pub_key, sig)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (voucher_pub_id, target_pub_id, weight, target_name, created_at, pub_key, sig),
                )
        return out_dict, True

    def _load_vouch_graph_unlocked(
        self, conn: sqlite3.Connection
    ) -> tuple[dict[str, list[tuple[str, int, str, int]]], dict[str, str]]:
        adj: dict[str, list[tuple[str, int, str, int]]] = {}
        names: dict[str, str] = {}
        # Prefer explicit signed profile display names first so incoming friend requests show real names!
        for r in conn.execute("SELECT pub_id, display_name FROM social_profiles WHERE display_name != ''"):
            dn = str(r["display_name"] or "").strip()
            if dn:
                names[r["pub_id"]] = dn
        for r in conn.execute(
            "SELECT voucher_pub_id, target_pub_id, weight, target_name, created_at FROM social_vouches WHERE weight > 0"
        ):
            v_id = r["voucher_pub_id"]
            t_id = r["target_pub_id"]
            w = int(r["weight"])
            t_name = str(r["target_name"] or "").strip()
            c_at = int(r["created_at"] or 0)
            adj.setdefault(v_id, []).append((t_id, w, t_name, c_at))
            if t_name and t_id not in names:
                names[t_id] = t_name
        # Enrich bridge display names strictly from public (name_visibility='all', non-burner) posts only!
        for r in conn.execute(
            "SELECT pub_id, author_name FROM social_posts WHERE burner = 0 AND name_visibility = 'all' ORDER BY created_at DESC LIMIT 400"
        ):
            if r["pub_id"] not in names and r["author_name"]:
                names[r["pub_id"]] = r["author_name"]
        return adj, names

    @staticmethod
    def _compute_wot_from_adj(
        root_pub_id: str,
        adj: dict[str, list[tuple[str, int, str, int]]],
        names: dict[str, str],
        max_hops: int = 3,
    ) -> dict:
        clean_root = re.sub(r"[^a-f0-9]", "", str(root_pub_id or "").lower())
        if not clean_root:
            return {"root": "", "nodes": {}, "myVouches": [], "mutualIds": [], "incomingRequests": []}

        # Incoming vouches targeting root_pub_id -> powers Mutual Friends & Incoming Requests!
        incoming_by_src: dict[str, tuple[int, int]] = {}
        for src_id, edges in adj.items():
            if src_id == clean_root:
                continue
            for tgt_id, w, _tn, c_at in edges:
                if tgt_id == clean_root:
                    incoming_by_src[src_id] = (w, c_at)
                    break

        # Strictly directed outgoing expansion from root_pub_id (Sybil-resistant!)
        direct_edges = adj.get(clean_root, [])
        deg1: dict[str, dict] = {}
        my_vouches: list[dict] = []
        mutual_ids: list[str] = []
        for t1, w1, t1_name, _c_at in direct_edges:
            if t1 == clean_root:
                continue
            label = t1_name or names.get(t1) or f"{t1[:4]}·{t1[4:8]}"
            is_mut = t1 in incoming_by_src
            if is_mut:
                mutual_ids.append(t1)
            deg1[t1] = {
                "degree": 1,
                "score": (2.3 if is_mut else 2.0) if w1 >= 2 else (1.3 if is_mut else 1.0),
                "directWeight": w1,
                "mutual": is_mut,
                "name": label,
                "viaMap": {},
            }
            my_vouches.append({"pubId": t1, "weight": w1, "name": label, "mutual": is_mut})

        incoming_requests: list[dict] = []
        for src_id, (w_in, c_at) in sorted(incoming_by_src.items(), key=lambda kv: -kv[1][1]):
            if src_id in deg1:
                continue
            incoming_requests.append({
                "pubId": src_id,
                "name": names.get(src_id) or f"{src_id[:4]}·{src_id[4:8]}",
                "weight": w_in,
                "createdAt": c_at,
            })

        deg2: dict[str, dict] = {}
        if max_hops >= 2:
            for t1, d1 in deg1.items():
                w1 = d1["directWeight"]
                for t2, w2, _t2_name, _c2 in adj.get(t1, []):
                    if t2 == clean_root:
                        continue
                    contrib = (0.55 if w1 >= 2 else 0.32) * (1.25 if w2 >= 2 else 1.0)
                    if t2 in deg1:
                        deg1[t2]["score"] += 0.25 * contrib
                        continue
                    ent = deg2.get(t2)
                    if ent is None:
                        ent = {"degree": 2, "score": 0.0, "directWeight": 0, "mutual": False, "viaMap": {}}
                        deg2[t2] = ent
                    ent["score"] += contrib
                    ent["viaMap"][t1] = ent["viaMap"].get(t1, 0.0) + contrib

        deg3: dict[str, dict] = {}
        if max_hops >= 3:
            for t2, d2 in deg2.items():
                parent_strength = min(1.5, d2["score"])
                top_bridges = sorted(d2["viaMap"].items(), key=lambda kv: -kv[1])[:2]
                for t3, w3, _t3_name, _c3 in adj.get(t2, []):
                    if t3 == clean_root or t3 in deg1 or t3 in deg2:
                        continue
                    contrib = parent_strength * (0.28 if w3 >= 2 else 0.16)
                    ent = deg3.get(t3)
                    if ent is None:
                        ent = {"degree": 3, "score": 0.0, "directWeight": 0, "mutual": False, "viaMap": {}}
                        deg3[t3] = ent
                    ent["score"] += contrib
                    for b_id, b_w in top_bridges:
                        ent["viaMap"][b_id] = ent["viaMap"].get(b_id, 0.0) + contrib * (b_w / max(0.01, d2["score"]))

        nodes: dict[str, dict] = {}
        for bucket in (deg1, deg2, deg3):
            for pid, info in bucket.items():
                bridges = sorted(info["viaMap"].items(), key=lambda kv: -kv[1])
                via_list = [
                    {"pubId": b_id, "name": deg1[b_id]["name"] if b_id in deg1 else names.get(b_id, f"{b_id[:4]}·{b_id[4:8]}")}
                    for b_id, _bw in bridges[:3]
                ]
                nodes[pid] = {
                    "degree": info["degree"],
                    "score": round(info["score"], 2),
                    "directWeight": info["directWeight"],
                    "mutual": bool(info.get("mutual")),
                    "via": via_list,
                    "viaCount": len(bridges),
                }
        return {
            "root": clean_root,
            "nodes": nodes,
            "myVouches": my_vouches,
            "mutualIds": mutual_ids,
            "incomingRequests": incoming_requests,
        }

    def compute_wot(self, root_pub_id: str, max_hops: int = 3) -> dict:
        with self._lock:
            with self._connect() as conn:
                adj, names = self._load_vouch_graph_unlocked(conn)
                wot = self._compute_wot_from_adj(root_pub_id, adj, names, max_hops=max_hops)
                key_ids = list({wot["root"], *wot["nodes"].keys(), *wot["mutualIds"]})[:200]
                enc_keys: dict[str, str] = {}
                enc_keys_384: dict[str, str] = {}
                signed_profiles: dict[str, dict] = {}
                if key_ids:
                    placeholders = ",".join("?" for _ in key_ids)
                    rows = conn.execute(
                        f"""
                        SELECT pub_id, pub_key, display_name, bio, card_back_json,
                               grid_lock, show_locked_backs, layout_json, updated_at, sig,
                               enc_pub_key, enc_pub_key_384
                        FROM social_profiles
                        WHERE pub_id IN ({placeholders})
                          AND (enc_pub_key != '' OR enc_pub_key_384 != '')
                        """,
                        key_ids,
                    ).fetchall()
                    for r in rows:
                        pid_r = str(r["pub_id"])
                        ek256 = str(r["enc_pub_key"] or "")
                        ek384 = str(r["enc_pub_key_384"] or "")
                        if ek256:
                            enc_keys[pid_r] = ek256
                        if ek384:
                            enc_keys_384[pid_r] = ek384
                        if str(r["pub_key"] or "") and str(r["sig"] or ""):
                            try:
                                cb_r = sanitize_card_back(json.loads(r["card_back_json"] or "{}"))
                            except Exception:
                                cb_r = sanitize_card_back({})
                            try:
                                lay_r = sanitize_space_layout(json.loads(r["layout_json"] or "{}"))
                            except Exception:
                                lay_r = {}
                            signed_profiles[pid_r] = {
                                "pubId": pid_r,
                                "pubKey": str(r["pub_key"] or ""),
                                "encPubKey": ek256,
                                "encPubKey384": ek384,
                                "displayName": str(r["display_name"] or ""),
                                "bio": str(r["bio"] or ""),
                                "cardBack": cb_r,
                                "gridLock": bool(r["grid_lock"]),
                                "showLockedBacks": bool(r["show_locked_backs"]),
                                "layout": lay_r,
                                "updatedAt": int(r["updated_at"] or 0),
                                "sig": str(r["sig"] or ""),
                            }
        wot["encKeys"] = enc_keys
        wot["encKeys384"] = enc_keys_384
        wot["signedProfiles"] = signed_profiles
        return wot

    def is_mutual_pair(self, pub_a: str, pub_b: str) -> bool:
        a = re.sub(r"[^a-fA-F0-9]", "", str(pub_a or "")).lower()[:16]
        b = re.sub(r"[^a-fA-F0-9]", "", str(pub_b or "")).lower()[:16]
        if not a or not b:
            return False
        if a == b:
            return True
        with self._lock:
            with self._connect() as conn:
                r1 = conn.execute(
                    "SELECT 1 FROM social_vouches WHERE voucher_pub_id = ? AND target_pub_id = ? AND weight > 0",
                    (a, b),
                ).fetchone()
                if not r1:
                    return False
                r2 = conn.execute(
                    "SELECT 1 FROM social_vouches WHERE voucher_pub_id = ? AND target_pub_id = ? AND weight > 0",
                    (b, a),
                ).fetchone()
                return bool(r2)

    def _apply_gates_and_wot(self, raw_posts: list[dict], viewer_pub_id: str | None, conn: sqlite3.Connection) -> list[dict]:
        if not raw_posts:
            return []
        need_graph = bool(viewer_pub_id) or any(
            p["contentVisibility"] != "all" or p["nameVisibility"] != "all" or p["mediaVisibility"] != "all"
            for p in raw_posts
        )
        adj: dict[str, list[tuple[str, int, str, int]]] = {}
        names: dict[str, str] = {}
        if need_graph:
            adj, names = self._load_vouch_graph_unlocked(conn)

        viewer_wot_nodes: dict[str, dict] = {}
        if viewer_pub_id:
            viewer_wot_nodes = self._compute_wot_from_adj(viewer_pub_id, adj, names, max_hops=3)["nodes"]

        author_wot_cache: dict[str, dict[str, dict]] = {}

        def viewer_passes_vis(vis_mode: str, author_id: str) -> bool:
            vm = normalize_social_vis(vis_mode)
            if vm == "all":
                return True
            if not viewer_pub_id:
                return False
            if viewer_pub_id == author_id:
                return True
            if vm == "none":
                return False
            nodes = author_wot_cache.get(author_id)
            if nodes is None:
                nodes = self._compute_wot_from_adj(author_id, adj, names, max_hops=3)["nodes"]
                author_wot_cache[author_id] = nodes
            hit = nodes.get(viewer_pub_id)
            if not hit:
                return False
            if vm == "mutual":
                return bool(hit.get("mutual"))
            max_h = _VIS_MAX_HOPS.get(vm)
            return max_h is not None and hit["degree"] <= max_h

        visible: list[dict] = []
        for p in raw_posts:
            # 1. Server-enforced CONTENT gate (withhold post completely outside allowed degree/mutual circle!)
            if not viewer_passes_vis(p["contentVisibility"], p["pubId"]):
                continue
            out = dict(p)
            # Never leak internal text-only duplicate column raw to wire unnecessarily
            text_only_html = out.pop("bodyHtmlText", "")
            # 2. Server-enforced NAME gate (strip authorName + nameSalt, keep nameHash so P-256 sig stays valid!)
            if not viewer_passes_vis(p["nameVisibility"], p["pubId"]):
                out["authorName"] = ""
                out["nameSalt"] = ""
                out["nameMasked"] = True
            # 3. Server-enforced MEDIA/PHOTO gate (swap full HTML to signed text-only variant without <img>!)
            if p["mediaVisibility"] != "all" and not viewer_passes_vis(p["mediaVisibility"], p["pubId"]):
                out["bodyHtml"] = text_only_html
                out["mediaMasked"] = True
            # 4. Attach viewer's own Web-of-Trust provenance (degree, mutual flag, weighted score, via bridges!)
            if viewer_pub_id:
                if p["pubId"] == viewer_pub_id:
                    out["wot"] = {"degree": 0, "score": 99.0, "directWeight": 0, "mutual": True, "via": [], "viaCount": 0}
                else:
                    out["wot"] = viewer_wot_nodes.get(p["pubId"])
            visible.append(out)
        return visible

    def get_vault(self, pub_id: str) -> dict | None:
        clean_id = re.sub(r"[^a-f0-9]", "", str(pub_id or "").lower())
        if len(clean_id) < 8:
            return None
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT pub_id, rev, ciphertext, updated_at FROM social_vaults WHERE pub_id = ?",
                    (clean_id,),
                ).fetchone()
        if not row:
            return None
        return {
            "pubId": row["pub_id"],
            "rev": int(row["rev"]),
            "ciphertext": row["ciphertext"],
            "updatedAt": int(row["updated_at"]),
        }

    def delete_vault(self, pub_id: str) -> int:
        clean_id = re.sub(r"[^a-f0-9]", "", str(pub_id or "").lower())
        if len(clean_id) < 8:
            return 0
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute("DELETE FROM social_vaults WHERE pub_id = ?", (clean_id,))
                conn.commit()
                return int(cur.rowcount or 0)

    def get_room(self, room_id: str, raw_token: str | None) -> dict | None:
        clean_rid = re.sub(r"[^a-f0-9]", "", str(room_id or "").lower())
        tok = re.sub(r"[^a-f0-9]", "", str(raw_token or "").lower())
        if len(clean_rid) < 16 or len(clean_rid) > 40:
            raise ValueError("Ungültige Raum-ID")
        if len(tok) != 64:
            raise PermissionError("Gültiger X-Feed-Room-Token erforderlich")
        tok_hash = hashlib.sha256(tok.encode("utf-8")).hexdigest()
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT room_id, owner_pub_id, token_hash, rev, ciphertext, updated_at, last_pub_id, write_policy FROM social_rooms WHERE room_id = ?",
                    (clean_rid,),
                ).fetchone()
        if not row:
            return None
        if not hmac.compare_digest(str(row["token_hash"] or ""), tok_hash):
            raise PermissionError("Ungültiger Raum-Token")
        return {
            "roomId": row["room_id"],
            "ownerPubId": row["owner_pub_id"],
            "rev": int(row["rev"]),
            "ciphertext": row["ciphertext"],
            "updatedAt": int(row["updated_at"]),
            "lastPubId": row["last_pub_id"] or "",
            "writePolicy": str(row["write_policy"] or "anyone") if str(row["write_policy"] or "") in ("anyone", "owner") else "anyone",
        }

    def upsert_room(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("Invalid JSON object")
        clean_rid = re.sub(r"[^a-f0-9]", "", str(payload.get("roomId") or "").lower())
        tok = re.sub(r"[^a-f0-9]", "", str(payload.get("roomToken") or "").lower())
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        ciphertext = str(payload.get("ciphertext") or "").strip()
        if len(clean_rid) < 16 or len(clean_rid) > 40:
            raise ValueError("Ungültige Raum-ID (16–40 Hex-Zeichen)")
        if len(tok) != 64:
            raise PermissionError("Ungültiger Raum-Token")
        if not pub_key or not sig:
            raise ValueError("pubKey and sig are required")
        if not ciphertext.startswith("FEED_ROOM_V1:") or len(ciphertext) > 1_200_000:
            raise ValueError("Ungültiger verschlüsselter Raum (erwartet FEED_ROOM_V1:, max 1.2 MB)")
        try:
            pub_id = p256_pub_id(pub_key)
        except Exception as exc:
            raise ValueError(f"Invalid public key: {exc}") from exc
        try:
            rev = int(payload.get("rev") or 0)
            updated_at = int(payload.get("updatedAt") or 0)
        except (TypeError, ValueError) as exc:
            raise ValueError("rev und updatedAt müssen Ganzzahlen sein") from exc
        if rev < 1 or rev > 1_000_000_000:
            raise ValueError("Ungültige Raum-Revision")
        now_s = int(time.time())
        if abs(now_s - updated_at) > 600:
            raise ValueError("Zeitstempel außerhalb des erlaubten Fensters (±10 Min.)")
        ct_hash = hashlib.sha256(ciphertext.encode("utf-8")).hexdigest()
        msg = build_social_room_payload(room_id=clean_rid, rev=rev, ciphertext_hash=ct_hash, updated_at=updated_at, pub_key=pub_key)
        if not verify_p256_signature(pub_key, sig, msg):
            raise PermissionError("Ungültige kryptografische Raum-Signatur")
        tok_hash = hashlib.sha256(tok.encode("utf-8")).hexdigest()
        req_policy = str(payload.get("writePolicy") or "").strip().lower()
        if req_policy not in ("anyone", "owner"):
            req_policy = ""
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute(
                    "SELECT room_id, owner_pub_id, token_hash, rev, ciphertext, updated_at, last_pub_id, write_policy FROM social_rooms WHERE room_id = ?",
                    (clean_rid,),
                ).fetchone()
                if cur:
                    if not hmac.compare_digest(str(cur["token_hash"] or ""), tok_hash):
                        raise PermissionError("Raum-Token stimmt nicht — Zugriff verweigert")
                    cur_policy = str(cur["write_policy"] or "anyone")
                    if cur_policy not in ("anyone", "owner"):
                        cur_policy = "anyone"
                    is_owner = str(cur["owner_pub_id"] or "") == pub_id
                    if cur_policy == "owner" and not is_owner:
                        raise PermissionError("Nur lesen: nur der Raum-Ersteller darf Änderungen speichern")
                    if rev <= int(cur["rev"]):
                        raise VaultConflictError(
                            {
                                "roomId": cur["room_id"],
                                "ownerPubId": cur["owner_pub_id"],
                                "rev": int(cur["rev"]),
                                "ciphertext": cur["ciphertext"],
                                "updatedAt": int(cur["updated_at"]),
                                "lastPubId": cur["last_pub_id"] or "",
                                "writePolicy": cur_policy,
                            }
                        )
                    next_policy = req_policy if (is_owner and req_policy) else cur_policy
                    conn.execute(
                        "UPDATE social_rooms SET rev = ?, ciphertext = ?, updated_at = ?, last_pub_id = ?, write_policy = ? WHERE room_id = ?",
                        (rev, ciphertext, updated_at, pub_id, next_policy, clean_rid),
                    )
                    conn.commit()
                    return {
                        "roomId": clean_rid,
                        "ownerPubId": cur["owner_pub_id"],
                        "rev": rev,
                        "ciphertext": ciphertext,
                        "updatedAt": updated_at,
                        "lastPubId": pub_id,
                        "writePolicy": next_policy,
                    }
                if rev != 1:
                    raise LookupError("Raum existiert nicht mehr (wurde rotiert oder beendet)")
                tot_r = int(conn.execute("SELECT COUNT(*) FROM social_rooms").fetchone()[0])
                if tot_r >= 20_000:
                    raise ValueError("Raum-Kapazität erreicht")
                init_policy = req_policy or "anyone"
                conn.execute(
                    """
                    INSERT INTO social_rooms (room_id, owner_pub_id, owner_pub_key, token_hash, rev, ciphertext, updated_at, last_pub_id, write_policy)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (clean_rid, pub_id, pub_key, tok_hash, rev, ciphertext, updated_at, pub_id, init_policy),
                )
                conn.commit()
                return {
                    "roomId": clean_rid,
                    "ownerPubId": pub_id,
                    "rev": rev,
                    "ciphertext": ciphertext,
                    "updatedAt": updated_at,
                    "lastPubId": pub_id,
                    "writePolicy": init_policy,
                }

    def delete_room(self, room_id: str, owner_pub_id: str) -> int:
        clean_rid = re.sub(r"[^a-f0-9]", "", str(room_id or "").lower())
        clean_owner = re.sub(r"[^a-f0-9]", "", str(owner_pub_id or "").lower())
        if len(clean_rid) < 16 or len(clean_owner) < 8:
            return 0
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT owner_pub_id FROM social_rooms WHERE room_id = ?",
                    (clean_rid,),
                ).fetchone()
                if not row:
                    return 0
                if str(row["owner_pub_id"] or "") != clean_owner:
                    raise PermissionError("Nur der Raum-Ersteller darf diesen Raum rotieren oder löschen")
                cur = conn.execute("DELETE FROM social_rooms WHERE room_id = ?", (clean_rid,))
                conn.commit()
                return int(cur.rowcount or 0)

    def upsert_vault(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("Invalid JSON object")
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        ciphertext = str(payload.get("ciphertext") or "").strip()
        if not pub_key or not sig:
            raise ValueError("pubKey and sig are required")
        if not ciphertext.startswith("FEED_VAULT_V1:") or len(ciphertext) > 1_800_000:
            raise ValueError("Ungültiger verschlüsselter Vault (erwartet FEED_VAULT_V1:, max 1.8 MB)")
        try:
            pub_id = p256_pub_id(pub_key)
        except Exception as exc:
            raise ValueError(f"Invalid public key: {exc}") from exc
        try:
            rev = int(payload.get("rev") or 0)
            updated_at = int(payload.get("updatedAt") or 0)
        except (TypeError, ValueError) as exc:
            raise ValueError("rev und updatedAt müssen Ganzzahlen sein") from exc
        if rev < 1 or rev > 1_000_000_000:
            raise ValueError("Ungültige Vault-Revision")
        now_s = int(time.time())
        if abs(now_s - updated_at) > 600:
            raise ValueError("Zeitstempel außerhalb des erlaubten Fensters (±10 Min.)")
        ct_hash = hashlib.sha256(ciphertext.encode("utf-8")).hexdigest()
        msg = build_social_vault_payload(rev=rev, ciphertext_hash=ct_hash, updated_at=updated_at, pub_key=pub_key)
        if not verify_p256_signature(pub_key, sig, msg):
            raise PermissionError("Ungültige kryptografische Vault-Signatur")
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute(
                    "SELECT pub_id, rev, ciphertext, updated_at FROM social_vaults WHERE pub_id = ?",
                    (pub_id,),
                ).fetchone()
                if cur and rev <= int(cur["rev"]):
                    raise VaultConflictError(
                        {
                            "pubId": cur["pub_id"],
                            "rev": int(cur["rev"]),
                            "ciphertext": cur["ciphertext"],
                            "updatedAt": int(cur["updated_at"]),
                        }
                    )
                if not cur:
                    tot_v = int(conn.execute("SELECT COUNT(*) FROM social_vaults").fetchone()[0])
                    if tot_v >= 20_000:
                        raise ValueError("Vault-Kapazität erreicht")
                conn.execute(
                    """
                    INSERT INTO social_vaults (pub_id, pub_key, rev, ciphertext, updated_at, sig)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(pub_id) DO UPDATE SET
                        pub_key = excluded.pub_key,
                        rev = excluded.rev,
                        ciphertext = excluded.ciphertext,
                        updated_at = excluded.updated_at,
                        sig = excluded.sig
                    """,
                    (pub_id, pub_key, rev, ciphertext, updated_at, sig),
                )
        return {"pubId": pub_id, "rev": rev, "updatedAt": updated_at}

    def upsert_profile(self, payload: dict) -> dict:
        prof, _ = self._upsert_profile_ex(payload, allow_historical=False)
        return prof

    def _upsert_profile_ex(self, payload: dict, *, allow_historical: bool = False) -> tuple[dict, bool]:
        if not isinstance(payload, dict):
            raise ValueError("Invalid JSON object")
        pub_key = str(payload.get("pubKey") or "").strip()
        sig = str(payload.get("sig") or "").strip()
        if not pub_key or not sig:
            raise ValueError("pubKey and sig are required")
        try:
            pub_id = p256_pub_id(pub_key)
        except Exception as exc:
            raise ValueError(f"Invalid public key: {exc}") from exc
        display_name = re.sub(r"[\r\n]+", " ", str(payload.get("displayName") or "")).strip()[:48]
        bio = re.sub(r"\r\n?", "\n", str(payload.get("bio") or "")).strip()[:240]
        card_back = sanitize_card_back(payload.get("cardBack"))
        grid_lock = bool(payload.get("gridLock", True))
        show_locked_backs = bool(payload.get("showLockedBacks", True))
        layout = sanitize_space_layout(payload.get("layout"))
        enc_pub_key = str(payload.get("encPubKey") or "").strip()[:240]
        if enc_pub_key:
            try:
                enc_raw = _b64u_decode(enc_pub_key)
                if len(enc_raw) != 65 or enc_raw[0] != 0x04:
                    raise ValueError("Expected 65-byte uncompressed P-256 point")
                ex = int.from_bytes(enc_raw[1:33], "big")
                ey = int.from_bytes(enc_raw[33:65], "big")
                if not (0 <= ex < P256_P and 0 <= ey < P256_P) or (ey * ey - (ex * ex * ex + P256_A * ex + P256_B)) % P256_P != 0:
                    raise ValueError("Point not on P-256 curve")
            except Exception as exc:
                raise ValueError(f"Invalid ECDH P-256 encPubKey: {exc}") from exc
        enc_pub_key_384 = str(payload.get("encPubKey384") or "").strip()[:300]
        if enc_pub_key_384:
            try:
                _validate_p384_point(enc_pub_key_384)
            except Exception as exc:
                raise ValueError(f"Invalid ECDH P-384 encPubKey384: {exc}") from exc
        try:
            updated_at = int(payload.get("updatedAt") or int(time.time()))
        except (TypeError, ValueError) as exc:
            raise ValueError("Invalid updatedAt") from exc
        now = int(time.time())
        if allow_historical:
            if updated_at > now + 600 or updated_at < now - 365 * 86400:
                raise ValueError("Profile timestamp outside federation window")
        elif abs(now - updated_at) > 600:
            raise ValueError("Profile timestamp outside ±10m skew window")
        msg = build_social_profile_payload(
            display_name=display_name,
            bio=bio,
            card_back=card_back,
            grid_lock=grid_lock,
            show_locked_backs=show_locked_backs,
            layout=layout,
            updated_at=updated_at,
            pub_key=pub_key,
            enc_pub_key=enc_pub_key,
            enc_pub_key_384=enc_pub_key_384,
        )
        if not verify_p256_signature(pub_key, sig, msg):
            raise ValueError("Invalid ECDSA P-256 profile signature")
        cb_json = canonical_json_str(card_back)
        lay_json = canonical_json_str(layout)
        out_prof = {
            "pubId": pub_id,
            "pubKey": pub_key,
            "encPubKey": enc_pub_key,
            "encPubKey384": enc_pub_key_384,
            "displayName": display_name,
            "bio": bio,
            "cardBack": card_back,
            "gridLock": grid_lock,
            "showLockedBacks": show_locked_backs,
            "layout": layout,
            "updatedAt": updated_at,
            "sig": sig,
        }
        with self._lock:
            with self._connect() as conn:
                if allow_historical:
                    prev_p = conn.execute(
                        "SELECT updated_at, sig FROM social_profiles WHERE pub_id = ?",
                        (pub_id,),
                    ).fetchone()
                    if prev_p is not None:
                        prev_u = int(prev_p["updated_at"] or 0)
                        if prev_u > updated_at or (prev_u == updated_at and str(prev_p["sig"] or "") == sig):
                            return out_prof, False
                conn.execute(
                    """
                    INSERT INTO social_profiles (
                        pub_id, pub_key, display_name, bio, card_back_json,
                        grid_lock, show_locked_backs, layout_json, updated_at, sig, enc_pub_key, enc_pub_key_384
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(pub_id) DO UPDATE SET
                        pub_key=excluded.pub_key,
                        display_name=excluded.display_name,
                        bio=excluded.bio,
                        card_back_json=excluded.card_back_json,
                        grid_lock=excluded.grid_lock,
                        show_locked_backs=excluded.show_locked_backs,
                        layout_json=excluded.layout_json,
                        updated_at=excluded.updated_at,
                        sig=excluded.sig,
                        enc_pub_key=CASE WHEN excluded.enc_pub_key != '' THEN excluded.enc_pub_key ELSE social_profiles.enc_pub_key END,
                        enc_pub_key_384=CASE WHEN excluded.enc_pub_key_384 != '' THEN excluded.enc_pub_key_384 ELSE social_profiles.enc_pub_key_384 END
                    """,
                    (
                        pub_id,
                        pub_key,
                        display_name,
                        bio,
                        cb_json,
                        1 if grid_lock else 0,
                        1 if show_locked_backs else 0,
                        lay_json,
                        updated_at,
                        sig,
                        enc_pub_key,
                        enc_pub_key_384,
                    ),
                )
        return out_prof, True

    def get_user_space(self, pub_id: str, *, viewer_pub_id: str | None = None, limit: int = 80) -> dict:
        clean_id = re.sub(r"[^a-fA-F0-9]", "", str(pub_id or "")).lower()[:16]
        if len(clean_id) < 8:
            raise ValueError("Invalid pubId")
        lim = max(1, min(120, int(limit)))
        with self._lock:
            with self._connect() as conn:
                self._maybe_purge_unlocked(conn)
                now_ts = int(time.time())
                prow = conn.execute("SELECT * FROM social_profiles WHERE pub_id = ?", (clean_id,)).fetchone()
                post_rows = conn.execute(
                    "SELECT * FROM social_posts WHERE pub_id = ? AND burner = 0 AND (expires_at = 0 OR expires_at > ?) ORDER BY created_at DESC LIMIT ?",
                    (clean_id, now_ts, lim),
                ).fetchall()
                adj, names = self._load_vouch_graph_unlocked(conn)

        raw_posts = [self._row_to_dict(r) for r in post_rows]
        if prow is not None:
            try:
                cb = sanitize_card_back(json.loads(prow["card_back_json"] or "{}"))
            except Exception:
                cb = sanitize_card_back({})
            try:
                lay = sanitize_space_layout(json.loads(prow["layout_json"] or "{}"))
            except Exception:
                lay = {}
            profile = {
                "pubId": clean_id,
                "pubKey": prow["pub_key"],
                "encPubKey": str(prow["enc_pub_key"] or ""),
                "encPubKey384": str(prow["enc_pub_key_384"] or ""),
                "displayName": prow["display_name"] or names.get(clean_id, f"{clean_id[:4]}·{clean_id[4:8]}"),
                "signedDisplayName": str(prow["display_name"] or ""),
                "bio": prow["bio"] or "",
                "cardBack": cb,
                "gridLock": bool(prow["grid_lock"]),
                "showLockedBacks": bool(prow["show_locked_backs"]),
                "layout": lay,
                "updatedAt": int(prow["updated_at"]),
                "sig": str(prow["sig"] or ""),
            }
        else:
            fallback_name = names.get(clean_id, "")
            if not fallback_name:
                for rp in raw_posts:
                    if rp.get("nameVisibility") == "all" and rp.get("authorName"):
                        fallback_name = rp["authorName"]
                        break
            profile = {
                "pubId": clean_id,
                "pubKey": raw_posts[0]["pubKey"] if raw_posts else "",
                "encPubKey": "",
                "encPubKey384": "",
                "displayName": fallback_name or f"{clean_id[:4]}·{clean_id[4:8]}",
                "bio": "",
                "cardBack": sanitize_card_back({"monogram": (fallback_name[:2] or clean_id[:2]).upper()}),
                "gridLock": True,
                "showLockedBacks": True,
                "layout": {},
                "updatedAt": 0,
            }

        viewer_wot = None
        if viewer_pub_id:
            if viewer_pub_id == clean_id:
                viewer_wot = {"degree": 0, "score": 99.0, "directWeight": 0, "mutual": True, "via": [], "viaCount": 0}
            else:
                viewer_wot = self._compute_wot_from_adj(viewer_pub_id, adj, names, max_hops=3)["nodes"].get(clean_id)

        author_wot_nodes = self._compute_wot_from_adj(clean_id, adj, names, max_hops=3)["nodes"]

        def viewer_passes(vis_mode: str) -> bool:
            vm = normalize_social_vis(vis_mode)
            if vm == "all":
                return True
            if not viewer_pub_id:
                return False
            if viewer_pub_id == clean_id:
                return True
            if vm == "none":
                return False
            hit = author_wot_nodes.get(viewer_pub_id)
            if not hit:
                return False
            if vm == "mutual":
                return bool(hit.get("mutual"))
            max_h = _VIS_MAX_HOPS.get(vm)
            return max_h is not None and hit["degree"] <= max_h

        layout_map = profile["layout"] or {}
        posts_out: list[dict] = []
        locked_count = 0
        for p in raw_posts:
            coords = layout_map.get(p["id"]) or layout_map.get(f"soc-{p['id']}") or None
            if not viewer_passes(p["contentVisibility"]):
                if profile["showLockedBacks"]:
                    locked_count += 1
                    stub_id = "locked-" + hashlib.sha256(f"{clean_id}:{p['id']}".encode("utf-8")).hexdigest()[:10]
                    stub = {
                        "id": stub_id,
                        "locked": True,
                        "pubId": clean_id,
                        "requiredVisibility": p["contentVisibility"],
                        "kind": p["kind"],
                    }
                    if coords:
                        stub["gx"] = coords["gx"]
                        stub["gy"] = coords["gy"]
                    posts_out.append(stub)
                continue
            out = dict(p)
            text_only_html = out.pop("bodyHtmlText", "")
            if not viewer_passes(p["nameVisibility"]):
                out["authorName"] = ""
                out["nameSalt"] = ""
                out["nameMasked"] = True
            if p["mediaVisibility"] != "all" and not viewer_passes(p["mediaVisibility"]):
                out["bodyHtml"] = text_only_html
                out["mediaMasked"] = True
            out["locked"] = False
            if viewer_wot:
                out["wot"] = viewer_wot
            if coords:
                out["gx"] = coords["gx"]
                out["gy"] = coords["gy"]
            posts_out.append(out)

        return {
            "profile": profile,
            "viewerPubId": viewer_pub_id,
            "viewerWot": viewer_wot,
            "posts": posts_out,
            "lockedCount": locked_count,
        }

    def list_thread(
        self,
        target_url: str,
        *,
        include_burners: bool = True,
        limit: int = 50,
        viewer_pub_id: str | None = None,
    ) -> list[dict]:
        canon = canonicalize_social_target(target_url)
        if not canon:
            return []
        lim = max(1, min(100, int(limit)))
        with self._lock:
            with self._connect() as conn:
                self._maybe_purge_unlocked(conn)
                now_ts = int(time.time())
                if include_burners:
                    rows = conn.execute(
                        "SELECT * FROM social_posts WHERE target_url = ? AND (expires_at = 0 OR expires_at > ?) ORDER BY created_at DESC LIMIT ?",
                        (canon, now_ts, lim),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT * FROM social_posts WHERE target_url = ? AND burner = 0 AND (expires_at = 0 OR expires_at > ?) ORDER BY created_at DESC LIMIT ?",
                        (canon, now_ts, lim),
                    ).fetchall()
                raw = [self._row_to_dict(r) for r in rows]
                return self._apply_gates_and_wot(raw, viewer_pub_id, conn)

    def list_feed(
        self,
        *,
        authors: list[str] | None = None,
        include_burners: bool = True,
        limit: int = 50,
        viewer_pub_id: str | None = None,
    ) -> list[dict]:
        lim = max(1, min(100, int(limit)))
        clean_authors = [re.sub(r"[^a-f0-9]", "", a.lower()) for a in (authors or []) if a]
        clean_authors = [a for a in clean_authors if len(a) >= 8][:60]
        now_ts = int(time.time())
        where = ["(expires_at = 0 OR expires_at > ?)"]
        params: list = [now_ts]
        if not include_burners:
            where.append("burner = 0")
        if clean_authors:
            placeholders = ",".join("?" for _ in clean_authors)
            where.append(f"pub_id IN ({placeholders})")
            params.extend(clean_authors)
        sql = "SELECT * FROM social_posts"
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY created_at DESC LIMIT ?"
        params.append(lim)
        with self._lock:
            with self._connect() as conn:
                self._maybe_purge_unlocked(conn)
                rows = conn.execute(sql, params).fetchall()
                raw = [self._row_to_dict(r) for r in rows]
                return self._apply_gates_and_wot(raw, viewer_pub_id, conn)

    def build_atom_xml(self, pub_id: str, base_url: str) -> str:
        clean_id = re.sub(r"[^a-f0-9]", "", str(pub_id or "").lower())
        # Public Atom feed strictly enforces viewer_pub_id=None (excludes content-gated posts, masks gated names!)
        posts = self.list_feed(authors=[clean_id], include_burners=False, limit=30, viewer_pub_id=None) if clean_id else []
        first_public_name = next((p["authorName"] for p in posts if p.get("authorName")), "")
        author_name = first_public_name or f"{clean_id[:4]}·{clean_id[4:8]}" if len(clean_id) >= 8 else f"Feed User {clean_id[:6]}"
        updated_ts = posts[0]["createdAt"] if posts else int(time.time())
        updated_iso = datetime.fromtimestamp(updated_ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        feed_self = f"{base_url.rstrip('/')}/api/social/atom/{clean_id}.xml"
        entries = []
        for p in posts:
            ts_iso = datetime.fromtimestamp(p["createdAt"], tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            e_title = p["title"] or (f"Re: {p['targetUrl']}" if p["targetUrl"] else p["bodyText"][:72])
            e_link = p["targetUrl"] if p["targetUrl"].startswith(("http://", "https://")) else feed_self
            e_content = p["bodyHtml"] or f"<p>{html.escape(p['bodyText'])}</p>"
            e_author = p["authorName"] or f"{p['pubId'][:4]}·{p['pubId'][4:8]}"
            entries.append(
                "  <entry>\n"
                f"    <id>urn:feed:social:{html.escape(p['id'])}</id>\n"
                f"    <title>{html.escape(e_title)}</title>\n"
                f"    <updated>{ts_iso}</updated>\n"
                f"    <link href=\"{html.escape(e_link)}\" />\n"
                f"    <author><name>{html.escape(e_author)}</name></author>\n"
                f"    <content type=\"html\">{html.escape(e_content)}</content>\n"
                "  </entry>"
            )
        return (
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<feed xmlns="http://www.w3.org/2005/Atom">\n'
            f"  <id>{html.escape(feed_self)}</id>\n"
            f"  <title>{html.escape(author_name)} · Feed</title>\n"
            f"  <updated>{updated_iso}</updated>\n"
            f'  <link rel="self" href="{html.escape(feed_self)}" />\n'
            + ("\n".join(entries) + "\n" if entries else "")
            + "</feed>\n"
        )

    def export_federation_bundle(self, *, since: int = 0, limit: int = 100) -> dict:
        """Export cryptographically signed public/E2EE posts, profiles & vouches since timestamp.
        STRICT PRIVACY INVARIANT: social_vaults, social_rooms, and gated name/media posts are NEVER exported!
        """
        since_ts = max(0, int(since or 0))
        lim = max(1, min(100, int(limit or 100)))
        now_ts = int(time.time())
        posts_out: list[dict] = []
        profiles_out: list[dict] = []
        vouches_out: list[dict] = []
        max_ts = since_ts
        with self._lock:
            with self._connect() as conn:
                self._maybe_purge_unlocked(conn)
                post_rows = conn.execute(
                    """
                    SELECT * FROM social_posts
                    WHERE created_at >= ? AND (expires_at = 0 OR expires_at > ?)
                    ORDER BY created_at ASC
                    LIMIT ?
                    """,
                    (since_ts, now_ts, lim * 2),
                ).fetchall()
                for r in post_rows:
                    if len(posts_out) >= lim:
                        break
                    c_vis = normalize_social_vis(r["content_visibility"])
                    n_vis = normalize_social_vis(r["name_visibility"])
                    m_vis = normalize_social_vis(r["media_visibility"])
                    b_txt = str(r["body_text"] or "")
                    b_html = str(r["body_html"] or "")
                    if not self._is_post_federatable_fields(c_vis, n_vis, m_vis, b_txt, b_html):
                        continue
                    try:
                        tags = json.loads(r["tags_json"] or "[]")
                    except Exception:
                        tags = []
                    geo_obj = None
                    if r["geo_json"]:
                        try:
                            geo_obj = json.loads(r["geo_json"])
                        except Exception:
                            geo_obj = None
                    c_at = int(r["created_at"] or 0)
                    exp_at = int(r["expires_at"] or 0)
                    ttl_sec = max(0, exp_at - c_at) if exp_at > c_at else 0
                    wire_p = {
                        "kind": str(r["kind"] or "comment"),
                        "targetUrl": str(r["target_url"] or ""),
                        "authorName": str(r["author_name"] or ""),
                        "burner": bool(r["burner"]),
                        "title": str(r["title"] or ""),
                        "bodyText": b_txt,
                        "bodyHtml": b_html,
                        "tags": tags if isinstance(tags, list) else [],
                        "createdAt": c_at,
                        "pubKey": str(r["pub_key"] or ""),
                        "sig": str(r["sig"] or ""),
                        "sigVersion": int(r["sig_version"] or 1),
                        "nameSalt": str(r["name_salt"] or ""),
                        "nameHash": str(r["name_hash"] or ""),
                        "nameVisibility": n_vis,
                        "contentVisibility": c_vis,
                        "mediaVisibility": m_vis,
                        "bodyHtmlText": str(r["body_html_text"] or ""),
                        "htmlFullHash": str(r["html_full_hash"] or ""),
                        "htmlTextHash": str(r["html_text_hash"] or ""),
                    }
                    if geo_obj is not None:
                        wire_p["geo"] = geo_obj
                    if ttl_sec > 0:
                        wire_p["ttlSec"] = ttl_sec
                    posts_out.append(wire_p)
                    if c_at > max_ts:
                        max_ts = c_at

                prof_rows = conn.execute(
                    """
                    SELECT * FROM social_profiles
                    WHERE updated_at >= ?
                    ORDER BY updated_at ASC
                    LIMIT ?
                    """,
                    (since_ts, lim),
                ).fetchall()
                for pr in prof_rows:
                    u_at = int(pr["updated_at"] or 0)
                    try:
                        cb = json.loads(pr["card_back_json"] or "{}")
                    except Exception:
                        cb = {}
                    try:
                        lay = json.loads(pr["layout_json"] or "{}")
                    except Exception:
                        lay = {}
                    profiles_out.append(
                        {
                            "pubKey": str(pr["pub_key"] or ""),
                            "encPubKey": str(pr["enc_pub_key"] or ""),
                            "encPubKey384": str(pr["enc_pub_key_384"] or ""),
                            "displayName": str(pr["display_name"] or ""),
                            "bio": str(pr["bio"] or ""),
                            "cardBack": cb,
                            "gridLock": bool(pr["grid_lock"]),
                            "showLockedBacks": bool(pr["show_locked_backs"]),
                            "layout": lay,
                            "updatedAt": u_at,
                            "sig": str(pr["sig"] or ""),
                        }
                    )
                    if u_at > max_ts:
                        max_ts = u_at

                vouch_rows = conn.execute(
                    """
                    SELECT * FROM social_vouches
                    WHERE weight > 0 AND created_at >= ?
                    ORDER BY created_at ASC
                    LIMIT ?
                    """,
                    (since_ts, lim),
                ).fetchall()
                for vr in vouch_rows:
                    vc_at = int(vr["created_at"] or 0)
                    vouches_out.append(
                        {
                            "targetPubId": str(vr["target_pub_id"] or ""),
                            "weight": int(vr["weight"] or 1),
                            "targetName": str(vr["target_name"] or ""),
                            "createdAt": vc_at,
                            "pubKey": str(vr["voucher_pub_key"] or ""),
                            "sig": str(vr["sig"] or ""),
                        }
                    )
                    if vc_at > max_ts:
                        max_ts = vc_at
        return {
            "ok": True,
            "protocol": "feed-fed-v1",
            "serverTime": now_ts,
            "nextSince": max_ts,
            "posts": posts_out,
            "profiles": profiles_out,
            "vouches": vouches_out,
        }

    def get_peer_state(self, peer_url: str) -> dict:
        with self._lock:
            with self._connect() as conn:
                r = conn.execute("SELECT * FROM federation_peers WHERE peer_url = ?", (peer_url,)).fetchone()
        if r is None:
            return {
                "peerUrl": peer_url,
                "lastSince": 0,
                "lastOkAt": 0,
                "lastError": "",
                "ingestedPosts": 0,
                "ingestedProfiles": 0,
                "ingestedVouches": 0,
            }
        return {
            "peerUrl": str(r["peer_url"]),
            "lastSince": int(r["last_since"] or 0),
            "lastOkAt": int(r["last_ok_at"] or 0),
            "lastError": str(r["last_error"] or ""),
            "ingestedPosts": int(r["ingested_posts"] or 0),
            "ingestedProfiles": int(r["ingested_profiles"] or 0),
            "ingestedVouches": int(r["ingested_vouches"] or 0),
        }

    def update_peer_state(
        self,
        peer_url: str,
        *,
        last_since: int | None = None,
        last_ok_at: int | None = None,
        last_error: str | None = None,
        add_posts: int = 0,
        add_profiles: int = 0,
        add_vouches: int = 0,
    ) -> None:
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute("SELECT * FROM federation_peers WHERE peer_url = ?", (peer_url,)).fetchone()
                prev_since = int(cur["last_since"] or 0) if cur else 0
                prev_ok = int(cur["last_ok_at"] or 0) if cur else 0
                prev_err = str(cur["last_error"] or "") if cur else ""
                prev_p = int(cur["ingested_posts"] or 0) if cur else 0
                prev_pr = int(cur["ingested_profiles"] or 0) if cur else 0
                prev_v = int(cur["ingested_vouches"] or 0) if cur else 0
                conn.execute(
                    """
                    INSERT OR REPLACE INTO federation_peers
                    (peer_url, last_since, last_ok_at, last_error, ingested_posts, ingested_profiles, ingested_vouches)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        peer_url,
                        max(prev_since, int(last_since)) if last_since is not None else prev_since,
                        int(last_ok_at) if last_ok_at is not None else prev_ok,
                        str(last_error)[:240] if last_error is not None else prev_err,
                        prev_p + max(0, int(add_posts)),
                        prev_pr + max(0, int(add_profiles)),
                        prev_v + max(0, int(add_vouches)),
                    ),
                )


SOCIAL_POST_LIMITER = TokenBucketLimiter(rate_per_sec=0.05, capacity=20.0)
DEFAULT_SOCIAL_DB = DATA_DIR / ".feed_social.sqlite3"
_DEFAULT_SOCIAL_STORE: SocialStore | None = None


def get_default_social_store() -> SocialStore:
    global _DEFAULT_SOCIAL_STORE
    if _DEFAULT_SOCIAL_STORE is None:
        _DEFAULT_SOCIAL_STORE = SocialStore(DEFAULT_SOCIAL_DB)
    return _DEFAULT_SOCIAL_STORE


class CoWatchStore:
    """Lightweight thread-safe Live Co-Watch & Shared Browsing rooms (zero external broker, auto-expiring)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._rooms: dict[str, dict] = {}

    def _prune(self, now: float):
        stale_rooms = [rid for rid, r in self._rooms.items() if now - float(r.get("updatedAt") or 0) > 14400]
        for rid in stale_rooms:
            self._rooms.pop(rid, None)
        while len(self._rooms) > 64:
            oldest = min(self._rooms.items(), key=lambda kv: float(kv[1].get("updatedAt") or 0))[0]
            self._rooms.pop(oldest, None)

    def _snapshot(self, room: dict, now: float) -> dict:
        peers_map = room.get("peers") or {}
        active_peers = [name for name, ts in peers_map.items() if now - float(ts) <= 30.0]
        pos = float(room.get("positionSec") or 0.0)
        if room.get("playing"):
            pos = max(0.0, pos + max(0.0, now - float(room.get("playbackAt") or now)))
        return {
            "roomId": room["roomId"],
            "host": room.get("host") or "Gast",
            "mode": room.get("mode") or "video",
            "cardId": room.get("cardId") or "",
            "cardTitle": room.get("cardTitle") or "",
            "mediaUrl": room.get("mediaUrl") or "",
            "embedUrl": room.get("embedUrl") or "",
            "posterUrl": room.get("posterUrl") or "",
            "provider": room.get("provider") or "",
            "playing": bool(room.get("playing")),
            "positionSec": round(pos, 2),
            "audioOnly": bool(room.get("audioOnly")),
            "peers": active_peers[:24],
            "peerCount": max(1, len(active_peers)),
            "notes": list(room.get("notes") or [])[-30:],
            "updatedAt": room.get("updatedAt") or now,
        }

    @staticmethod
    def _sanitize_cowatch_url(raw_url: str, max_len: int = 500) -> str:
        """Allow only clean http(s):// or safe relative paths (blocks javascript:, data:, blob:, local-media)."""
        u = str(raw_url or "").strip()[:max_len]
        if not u or "/api/local-media/" in u or any(ch in u for ch in ("\r", "\n", "\x00")):
            return ""
        if u.startswith("/") and not u.startswith("//"):
            return u
        parsed = urllib.parse.urlparse(u)
        if parsed.scheme in ("http", "https") and parsed.hostname:
            return u
        return ""

    @staticmethod
    def _touch_peer(room: dict, pname: str, now: float):
        if not pname:
            return
        peers = room["peers"]
        if pname not in peers and len(peers) >= 64:
            # Prune expired peers first, then cap total peers per room against memory DoS
            stale = [k for k, ts in peers.items() if now - float(ts) > 30.0]
            for k in stale:
                peers.pop(k, None)
            if len(peers) >= 64:
                return
        peers[pname] = now

    def create_room(self, body: dict) -> dict:
        now = time.time()
        with self._lock:
            self._prune(now)
            rid = "cw-" + secrets.token_hex(4)
            host = clean_ws(str(body.get("peer") or body.get("host") or "Du"))[:32] or "Du"
            room = {
                "roomId": rid,
                "host": host,
                "mode": "browse" if body.get("mode") == "browse" else "video",
                "cardId": str(body.get("cardId") or "")[:64],
                "cardTitle": clean_ws(str(body.get("cardTitle") or ""))[:140],
                "mediaUrl": self._sanitize_cowatch_url(body.get("mediaUrl") or ""),
                "embedUrl": self._sanitize_cowatch_url(body.get("embedUrl") or ""),
                "posterUrl": self._sanitize_cowatch_url(body.get("posterUrl") or ""),
                "provider": clean_ws(str(body.get("provider") or ""))[:32],
                "playing": bool(body.get("playing")),
                "positionSec": max(0.0, float(body.get("positionSec") or 0.0)),
                "playbackAt": now,
                "audioOnly": bool(body.get("audioOnly")),
                "peers": {host: now},
                "notes": [],
                "updatedAt": now,
            }
            self._rooms[rid] = room
            return self._snapshot(room, now)

    def get_room(self, room_id: str, peer: str = "") -> dict | None:
        now = time.time()
        rid = str(room_id or "").strip()
        with self._lock:
            self._prune(now)
            room = self._rooms.get(rid)
            if not room:
                return None
            pname = clean_ws(str(peer or ""))[:32]
            self._touch_peer(room, pname, now)
            return self._snapshot(room, now)

    def sync_room(self, room_id: str, body: dict) -> dict | None:
        now = time.time()
        rid = str(room_id or "").strip()
        with self._lock:
            self._prune(now)
            room = self._rooms.get(rid)
            if not room:
                return None
            pname = clean_ws(str(body.get("peer") or ""))[:32]
            self._touch_peer(room, pname, now)
            if "playing" in body:
                room["playing"] = bool(body.get("playing"))
                room["playbackAt"] = now
            if "positionSec" in body:
                try:
                    room["positionSec"] = max(0.0, float(body.get("positionSec") or 0.0))
                    room["playbackAt"] = now
                except Exception:
                    pass
            if "audioOnly" in body:
                room["audioOnly"] = bool(body.get("audioOnly"))
            for field, limit_len in (("cardId", 64), ("cardTitle", 140), ("provider", 32)):
                if field in body and body.get(field) is not None:
                    room[field] = clean_ws(str(body.get(field) or ""))[:limit_len]
            for url_field in ("mediaUrl", "embedUrl", "posterUrl"):
                if url_field in body and body.get(url_field) is not None:
                    raw_val = str(body.get(url_field) or "").strip()
                    if not raw_val:
                        room[url_field] = ""
                    else:
                        clean_u = self._sanitize_cowatch_url(raw_val)
                        if clean_u:
                            room[url_field] = clean_u
            note_txt = clean_ws(str(body.get("note") or ""))[:240]
            if note_txt:
                at_sec = None
                if body.get("atSec") is not None:
                    try:
                        at_sec = max(0, int(float(body.get("atSec"))))
                    except Exception:
                        at_sec = None
                room["notes"].append({
                    "id": f"n-{secrets.token_hex(3)}",
                    "peer": pname or "Gast",
                    "text": note_txt,
                    "atSec": at_sec,
                    "ts": int(now * 1000),
                })
                room["notes"] = room["notes"][-30:]
            room["updatedAt"] = now
            return self._snapshot(room, now)

    def leave_room(self, room_id: str, peer: str = "") -> bool:
        rid = str(room_id or "").strip()
        pname = clean_ws(str(peer or ""))[:32]
        with self._lock:
            room = self._rooms.get(rid)
            if not room:
                return False
            if pname:
                room["peers"].pop(pname, None)
            return True


_DEFAULT_COWATCH_STORE: CoWatchStore | None = None


def get_default_cowatch_store() -> CoWatchStore:
    global _DEFAULT_COWATCH_STORE
    if _DEFAULT_COWATCH_STORE is None:
        _DEFAULT_COWATCH_STORE = CoWatchStore()
    return _DEFAULT_COWATCH_STORE


class P2PSignalHub:
    """Ephemeral RAM-only WebRTC signaling mailbox for mutual friends & own multi-device sync (zero disk storage)."""

    TTL_SECONDS = 90.0
    PRESENCE_TTL = 40.0
    MAX_MAILBOXES = 256
    MAX_PER_BOX = 24
    MAX_PAYLOAD_BYTES = 24_000

    def __init__(self) -> None:
        self._lock = threading.Lock()
        # key: (pub_id, client_id) -> {"ts": float, "queue": list[dict]}
        self._clients: dict[tuple[str, str], dict] = {}

    def _prune_unlocked(self, now: float) -> None:
        stale = [
            k
            for k, v in self._clients.items()
            if now - max(float(v.get("ts") or 0), float(v.get("box_ts") or 0)) > self.TTL_SECONDS
        ]
        for k in stale:
            self._clients.pop(k, None)
        if len(self._clients) > self.MAX_MAILBOXES:
            ordered = sorted(self._clients.items(), key=lambda kv: float(kv[1].get("ts") or 0))
            for k, _ in ordered[: len(self._clients) - self.MAX_MAILBOXES]:
                self._clients.pop(k, None)
        for v in self._clients.values():
            q = v.get("queue") or []
            v["queue"] = [m for m in q if now - float(m.get("ts") or 0) <= self.TTL_SECONDS][-self.MAX_PER_BOX :]

    def poll(self, pub_id: str, client_id: str, allowed_peers: set[str]) -> dict:
        pid = re.sub(r"[^a-f0-9]", "", str(pub_id or "").lower())[:16]
        cid = re.sub(r"[^A-Za-z0-9_-]", "", str(client_id or ""))[:32]
        if len(pid) < 8 or len(cid) < 4:
            raise ValueError("Invalid pubId or clientId")
        now = time.time()
        with self._lock:
            self._prune_unlocked(now)
            me = self._clients.setdefault((pid, cid), {"ts": now, "queue": []})
            me["ts"] = now
            msgs = list(me["queue"])
            me["queue"] = []
            online: list[dict] = []
            for (opid, ocid), entry in self._clients.items():
                if opid == pid and ocid == cid:
                    continue
                if now - float(entry.get("ts") or 0) > self.PRESENCE_TTL:
                    continue
                if opid == pid or opid in allowed_peers:
                    online.append({"pubId": opid, "clientId": ocid, "sameAccount": opid == pid})
        return {"signals": msgs, "onlinePeers": online[:32]}

    def enqueue(self, *, from_pub_id: str, from_client_id: str, to_pub_id: str, to_client_id: str, kind: str, payload: object) -> int:
        fpid = re.sub(r"[^a-f0-9]", "", str(from_pub_id or "").lower())[:16]
        fcid = re.sub(r"[^A-Za-z0-9_-]", "", str(from_client_id or ""))[:32]
        tpid = re.sub(r"[^a-f0-9]", "", str(to_pub_id or "").lower())[:16]
        tcid = re.sub(r"[^A-Za-z0-9_-]", "", str(to_client_id or ""))[:32]
        k = str(kind or "").strip().lower()
        if k not in ("offer", "answer", "ice", "bye"):
            raise ValueError("Invalid signal kind")
        if len(fpid) < 8 or len(fcid) < 4 or len(tpid) < 8:
            raise ValueError("Invalid signaling identifiers")
        raw_sz = len(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        if raw_sz > self.MAX_PAYLOAD_BYTES:
            raise ValueError("Signal payload too large")
        now = time.time()
        msg = {
            "fromPubId": fpid,
            "fromClientId": fcid,
            "kind": k,
            "payload": payload,
            "ts": now,
        }
        delivered = 0
        with self._lock:
            self._prune_unlocked(now)
            self._clients.setdefault((fpid, fcid), {"ts": now, "queue": []})["ts"] = now
            for (opid, ocid), entry in self._clients.items():
                if opid != tpid:
                    continue
                if opid == fpid and ocid == fcid:
                    continue
                if tcid and ocid != tcid:
                    continue
                entry["queue"].append(msg)
                entry["queue"] = entry["queue"][-self.MAX_PER_BOX :]
                delivered += 1
            if delivered == 0 and tcid and not (tpid == fpid and tcid == fcid):
                box = self._clients.setdefault((tpid, tcid), {"ts": 0.0, "box_ts": now, "queue": []})
                box["box_ts"] = now
                box["queue"].append(msg)
                box["queue"] = box["queue"][-self.MAX_PER_BOX :]
                delivered = 1
        return delivered


_DEFAULT_P2P_HUB: P2PSignalHub | None = None


def get_default_p2p_hub() -> P2PSignalHub:
    global _DEFAULT_P2P_HUB
    if _DEFAULT_P2P_HUB is None:
        _DEFAULT_P2P_HUB = P2PSignalHub()
    return _DEFAULT_P2P_HUB


def normalize_federation_peers(raw_items: list[str] | tuple[str, ...], *, allow_local_test: bool = False) -> list[str]:
    """Parse, validate (SSRF-guarded), and deduplicate operator-configured peer relay base URLs."""
    out: list[str] = []
    seen: set[str] = set()
    for item in raw_items or []:
        for part in re.split(r"[\s,;]+", str(item or "").strip()):
            u = part.strip().rstrip("/")
            if not u:
                continue
            try:
                safe_u = validate_public_http_url(u, allow_local_test=allow_local_test).rstrip("/")
                parsed = urllib.parse.urlparse(safe_u)
                base = f"{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip('/')}"
            except Exception as exc:
                sys.stderr.write(f"[feed-federation] Peer ignoriert ({u}): {exc}\n")
                continue
            if base and base not in seen:
                seen.add(base)
                out.append(base)
    return out


class FederationManager:
    """Signed Relay-to-Relay Peering (Push + Periodic Delta-Pull, zero-loop, zero-vault-leak).

    Every received post, profile, vouch, and delete is independently verified via ECDSA P-256
    before storage — relays never need to trust each other blindly.
    Private Device Vaults (`social_vaults`) and E2EE Live Rooms (`social_rooms`) are NEVER federated.
    """

    MAX_HOPS = 2
    MAX_BATCH_PER_TYPE = 50

    def __init__(
        self,
        store: SocialStore,
        *,
        peers: list[str] | None = None,
        public_relay: bool = False,
        allow_local_test: bool = False,
        sync_interval_sec: float = 60.0,
    ):
        self.store = store
        self.public_relay = bool(public_relay)
        self.allow_local_test = bool(allow_local_test)
        self.peers = normalize_federation_peers(peers or [], allow_local_test=self.allow_local_test)
        min_iv = 2.0 if self.allow_local_test else 15.0
        self.sync_interval_sec = max(min_iv, float(sync_interval_sec or 60.0))
        self.self_id = secrets.token_hex(6)
        self._stop_ev = threading.Event()
        self._thread: threading.Thread | None = None
        self._push_sem = threading.BoundedSemaphore(8)

    @property
    def accepts_federation(self) -> bool:
        """Private local companions with 0 peers do not expose federation endpoints; public relays & peered nodes do."""
        return bool(self.public_relay or self.peers)

    def start(self) -> None:
        if not self.peers or self._thread is not None:
            return
        self._stop_ev.clear()
        self._thread = threading.Thread(target=self._loop, name="feed-federation-sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_ev.set()
        t = self._thread
        self._thread = None
        if t is not None and t.is_alive():
            t.join(timeout=2.0)

    def _loop(self) -> None:
        # Short initial stagger so local HTTP listener is ready before first pull
        if self._stop_ev.wait(1.0 if self.allow_local_test else 3.0):
            return
        while not self._stop_ev.is_set():
            try:
                self.pull_all_peers_once()
            except Exception:
                pass
            if self._stop_ev.wait(self.sync_interval_sec):
                break

    def status_summary(self) -> dict:
        peer_rows = []
        for p_url in self.peers:
            st = self.store.get_peer_state(p_url)
            try:
                host = urllib.parse.urlparse(p_url).netloc or p_url
            except Exception:
                host = p_url
            peer_rows.append(
                {
                    "host": host,
                    "lastOkAt": st["lastOkAt"],
                    "lastError": st["lastError"],
                    "ingestedPosts": st["ingestedPosts"],
                    "ingestedProfiles": st["ingestedProfiles"],
                    "ingestedVouches": st["ingestedVouches"],
                }
            )
        return {
            "enabled": bool(self.peers),
            "accepting": self.accepts_federation,
            "peerCount": len(self.peers),
            "peers": peer_rows,
        }

    def ingest_bundle(
        self,
        bundle: dict,
        *,
        hop: int = 1,
        source_origin: str = "",
        forward: bool = True,
    ) -> dict:
        if not isinstance(bundle, dict):
            raise ValueError("Ungültiges Föderations-Paket")
        if source_origin and source_origin == self.self_id:
            return {"accepted": 0, "duplicates": 0, "rejected": 0, "loopSkipped": True}

        accepted_posts: list[dict] = []
        accepted_profiles: list[dict] = []
        accepted_vouches: list[dict] = []
        accepted_deletes: list[dict] = []
        duplicates = 0
        rejected = 0

        raw_posts = bundle.get("posts")
        if isinstance(raw_posts, list):
            for item in raw_posts[: self.MAX_BATCH_PER_TYPE]:
                if not isinstance(item, dict):
                    rejected += 1
                    continue
                try:
                    c_vis = normalize_social_vis(item.get("contentVisibility"))
                    n_vis = "all" if bool(item.get("burner")) else normalize_social_vis(item.get("nameVisibility"))
                    m_vis = "all" if bool(item.get("burner")) else normalize_social_vis(item.get("mediaVisibility"))
                    if not SocialStore._is_post_federatable_fields(
                        c_vis, n_vis, m_vis, str(item.get("bodyText") or ""), str(item.get("bodyHtml") or "")
                    ):
                        rejected += 1
                        continue
                    _post, is_new = self.store._create_post_ex(item, allow_historical=True)
                    if is_new:
                        accepted_posts.append(item)
                    else:
                        duplicates += 1
                except Exception:
                    rejected += 1

        raw_profiles = bundle.get("profiles")
        if isinstance(raw_profiles, list):
            for item in raw_profiles[: self.MAX_BATCH_PER_TYPE]:
                if not isinstance(item, dict):
                    rejected += 1
                    continue
                try:
                    _prof, is_new = self.store._upsert_profile_ex(item, allow_historical=True)
                    if is_new:
                        accepted_profiles.append(item)
                    else:
                        duplicates += 1
                except Exception:
                    rejected += 1

        raw_vouches = bundle.get("vouches")
        if isinstance(raw_vouches, list):
            for item in raw_vouches[: self.MAX_BATCH_PER_TYPE]:
                if not isinstance(item, dict):
                    rejected += 1
                    continue
                try:
                    _v, is_new = self.store._upsert_vouch_ex(item, allow_historical=True)
                    if is_new:
                        accepted_vouches.append(item)
                    else:
                        duplicates += 1
                except Exception:
                    rejected += 1

        raw_deletes = bundle.get("deletes")
        if isinstance(raw_deletes, list):
            for item in raw_deletes[: self.MAX_BATCH_PER_TYPE]:
                if not isinstance(item, dict):
                    rejected += 1
                    continue
                try:
                    deleted = self.store.delete_post(item)
                    if deleted:
                        accepted_deletes.append(item)
                    else:
                        duplicates += 1
                except Exception:
                    rejected += 1

        total_accepted = len(accepted_posts) + len(accepted_profiles) + len(accepted_vouches) + len(accepted_deletes)
        if forward and total_accepted > 0 and self.peers and hop < self.MAX_HOPS:
            fwd_bundle = {
                "protocol": "feed-fed-v1",
                "posts": accepted_posts,
                "profiles": accepted_profiles,
                "vouches": accepted_vouches,
                "deletes": accepted_deletes,
            }
            self._spawn_push(fwd_bundle, hop=hop + 1, origin=source_origin or self.self_id)

        return {
            "accepted": total_accepted,
            "acceptedPosts": len(accepted_posts),
            "acceptedProfiles": len(accepted_profiles),
            "acceptedVouches": len(accepted_vouches),
            "acceptedDeletes": len(accepted_deletes),
            "duplicates": duplicates,
            "rejected": rejected,
        }

    def broadcast_local_item(self, bucket: str, wire_payload: dict) -> None:
        """Fire-and-forget signed push of a newly published local post/profile/vouch/delete to all peers."""
        if not self.peers or not isinstance(wire_payload, dict):
            return
        if bucket == "posts":
            c_vis = normalize_social_vis(wire_payload.get("contentVisibility"))
            n_vis = "all" if bool(wire_payload.get("burner")) else normalize_social_vis(wire_payload.get("nameVisibility"))
            m_vis = "all" if bool(wire_payload.get("burner")) else normalize_social_vis(wire_payload.get("mediaVisibility"))
            if not SocialStore._is_post_federatable_fields(
                c_vis, n_vis, m_vis, str(wire_payload.get("bodyText") or ""), str(wire_payload.get("bodyHtml") or "")
            ):
                return
        bundle = {"protocol": "feed-fed-v1", bucket: [wire_payload]}
        self._spawn_push(bundle, hop=1, origin=self.self_id)

    def _spawn_push(self, bundle: dict, *, hop: int, origin: str) -> None:
        if not self.peers:
            return
        if not self._push_sem.acquire(blocking=False):
            return

        def _worker():
            try:
                raw_bytes = json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                for peer in list(self.peers):
                    if self._stop_ev.is_set():
                        break
                    self._push_one_peer(peer, raw_bytes, hop=hop, origin=origin)
            finally:
                self._push_sem.release()

        threading.Thread(target=_worker, name="feed-fed-push", daemon=True).start()

    def _push_one_peer(self, peer_url: str, raw_bytes: bytes, *, hop: int, origin: str) -> bool:
        target = f"{peer_url.rstrip('/')}/api/social/federation/inbox"
        req = urllib.request.Request(
            target,
            data=raw_bytes,
            method="POST",
            headers={
                "Content-Type": "application/json; charset=utf-8",
                "User-Agent": USER_AGENT,
                "X-Feed-Fed-Hop": str(int(hop)),
                "X-Feed-Fed-Origin": str(origin)[:32],
            },
        )
        try:
            with safe_urlopen(req, allow_local_test=self.allow_local_test, timeout=6.0, max_redirects=2) as resp:
                resp.read(4096)
                return 200 <= int(getattr(resp, "status", 200)) < 300
        except Exception:
            return False

    def pull_peer_once(self, peer_url: str) -> dict:
        st = self.store.get_peer_state(peer_url)
        # Small 5s overlap window prevents missing same-second records; dedup handles repeats idempotently.
        since_q = max(0, int(st["lastSince"] or 0) - 5) if int(st["lastSince"] or 0) > 0 else 0
        url = f"{peer_url.rstrip('/')}/api/social/federation/since?since={since_q}&limit=100"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
                "X-Feed-Fed-Origin": self.self_id,
            },
        )
        now_s = int(time.time())
        try:
            with safe_urlopen(req, allow_local_test=self.allow_local_test, timeout=10.0, max_redirects=2) as resp:
                raw = resp.read(2_000_000)
            data = json.loads(raw.decode("utf-8", errors="replace"))
            if not isinstance(data, dict) or not data.get("ok"):
                raise ValueError(str(data.get("error") if isinstance(data, dict) else "Invalid response"))
            res = self.ingest_bundle(data, hop=self.MAX_HOPS, source_origin="", forward=False)
            next_since = int(data.get("nextSince") or 0)
            self.store.update_peer_state(
                peer_url,
                last_since=next_since if next_since > 0 else st["lastSince"],
                last_ok_at=now_s,
                last_error="",
                add_posts=res.get("acceptedPosts", 0),
                add_profiles=res.get("acceptedProfiles", 0),
                add_vouches=res.get("acceptedVouches", 0),
            )
            return {"ok": True, "peer": peer_url, **res}
        except Exception as exc:
            err_msg = str(exc)[:200]
            self.store.update_peer_state(peer_url, last_error=err_msg)
            return {"ok": False, "peer": peer_url, "error": err_msg}

    def pull_all_peers_once(self) -> list[dict]:
        results = []
        for p in list(self.peers):
            if self._stop_ev.is_set():
                break
            results.append(self.pull_peer_once(p))
        return results


class FeedRequestHandler(SimpleHTTPRequestHandler):
    allow_local_test = False
    trust_proxy = False
    protocol_version = "HTTP/1.1"
    verbose_logs = False
    public_relay = False
    no_access_log = False
    social_store: SocialStore | None = None
    seo_store: SeoIndexStore | None = None
    public_origin: str = DEFAULT_PUBLIC_ORIGIN
    local_media_lib: LocalMediaLibrary | None = None
    federation_manager: FederationManager | None = None

    def __init__(self, *args, **kwargs):
        self._explicit_csp_sent = False
        self._apply_app_csp = False
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def setup(self):
        # Bound socket read timeout to defeat Slowloris / hung half-open connections
        self.timeout = 25.0
        super().setup()

    def version_string(self) -> str:
        # Never leak exact Python/stdlib patch version in Server header
        return "Feed"

    def _get_seo_store(self) -> SeoIndexStore:
        if self.seo_store is not None:
            return self.seo_store
        store = self._get_social_store()
        return SeoIndexStore(store.db_path, public_origin=self.public_origin or DEFAULT_PUBLIC_ORIGIN)

    def _send_ssr(self, status: int, ctype: str, body: bytes, extra_headers: dict[str, str], *, head_only: bool = False):
        if ctype.startswith("text/html"):
            self._apply_app_csp = True
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def _handle_seo_route(self, parsed, *, head_only: bool = False) -> bool:
        path = parsed.path or "/"
        ua_low = (self.headers.get("User-Agent") or "").lower()
        is_bot = any(k in ua_low for k in ("bot", "crawl", "spider", "slurp", "duckduck", "bingpreview", "facebookexternalhit", "bsky"))

        def _hit_and_send(res, track_path: str = ""):
            if not head_only and track_path and res[0] == 200:
                self._get_seo_store().record_hit(track_path, is_bot=is_bot)
            self._send_ssr(*res, head_only=head_only)

        if path == "/robots.txt":
            self._send_ssr(*self._get_seo_store().render_robots_txt(), head_only=head_only)
            return True
        if path == "/sitemap.xml":
            _hit_and_send(self._get_seo_store().render_sitemap_xml(), "/sitemap.xml")
            return True
        if path == "/feed.xml":
            _hit_and_send(self._get_seo_store().render_atom_feed(), "/feed.xml")
            return True
        if path in ("/explore", "/explore/"):
            _hit_and_send(self._get_seo_store().render_explore_page(), "/explore")
            return True
        if path.startswith("/l/"):
            m_live = re.fullmatch(r"/l/([a-f0-9]{8,24})/?", path.lower())
            if m_live:
                _hit_and_send(self._get_seo_store().render_live_sheet_page(m_live.group(1)), f"/l/{m_live.group(1)}")
                return True
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/explore")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return True
        if path.startswith("/p/"):
            m_post = re.fullmatch(r"/p/([a-z0-9_-]{6,64})/?", path.lower())
            pid = m_post.group(1) if m_post else ""
            _hit_and_send(self._get_seo_store().render_post_page(pid), f"/p/{pid}" if pid else "")
            return True
        if path.startswith("/t/"):
            m_topic = re.fullmatch(r"/t/([a-z0-9-]{2,80})/?", path.lower())
            ts = m_topic.group(1) if m_topic else ""
            _hit_and_send(self._get_seo_store().render_topic_page(ts), f"/t/{ts}" if ts else "")
            return True
        if path.startswith("/e/"):
            m_entry = re.fullmatch(r"/e/([a-z0-9-]{2,96})/?", path.lower())
            es = m_entry.group(1) if m_entry else ""
            _hit_and_send(self._get_seo_store().render_entry_page(es), f"/e/{es}" if es else "")
            return True
        # IndexNow key verification file: /<key>.txt
        if re.fullmatch(r"/[a-f0-9]{16,64}\.txt", path):
            inow_key = self._get_seo_store().get_indexnow_key()
            if inow_key and path == f"/{inow_key}.txt":
                self._send_ssr(200, "text/plain; charset=utf-8", inow_key.encode("ascii"), {"Cache-Control": "public, max-age=3600"}, head_only=head_only)
                return True
        return False

    def do_HEAD(self):
        self._explicit_csp_sent = False
        self._apply_app_csp = False
        self._no_cache_sw = False
        parsed = urllib.parse.urlparse(self.path)
        if self._handle_seo_route(parsed, head_only=True):
            return
        if parsed.path.startswith("/s/"):
            m_short = re.fullmatch(r"/s/([a-f0-9]{6,24})/?", parsed.path.lower())
            tok = self._get_social_store().get_short_recipe(m_short.group(1)) if m_short else None
            target_loc = f"/#sheet={tok[6:]}" if (tok and tok.startswith("sheet:")) else (f"/#card-recipe={tok}" if tok else "/")
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", target_loc)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if parsed.path == "/api/proxy/audio":
            self._handle_proxy_audio(parsed, head_only=True)
            return
        static_path = resolve_allowed_static_path(parsed.path)
        if static_path is None:
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return
        if static_path.suffix.lower() == ".html":
            self._apply_app_csp = True
        if static_path.name == "sw.js":
            self._no_cache_sw = True
        super().do_HEAD()

    def _handle_proxy_audio(self, parsed, head_only: bool = False):
        if not is_allowed_same_site_proxy_request(self.headers, self.headers.get("Host", "")):
            self.send_error(HTTPStatus.FORBIDDEN, "Cross-site proxy blocked")
            return
        if not self._check_rate(PROXY_RATE_LIMITER):
            return
        qs = urllib.parse.parse_qs(parsed.query)
        raw_u = (qs.get("url") or [""])[0].strip()
        is_live = (qs.get("live") or ["0"])[0].strip() == "1"
        if not AUDIO_PROXY_SEMAPHORE.acquire(blocking=False):
            self.send_error(HTTPStatus.SERVICE_UNAVAILABLE, "Audio proxy busy — please retry shortly")
            return
        try:
            safe_u = validate_public_http_url(raw_u, allow_local_test=self.allow_local_test)
            req_hdrs = {"User-Agent": USER_AGENT, "Accept": "audio/*, video/*, */*;q=0.5"}
            rng_in = (self.headers.get("Range") or "").strip()
            if rng_in and not is_live and not head_only:
                req_hdrs["Range"] = rng_in

            def _open_upstream(method: str, hdrs: dict):
                r = urllib.request.Request(safe_u, headers=hdrs, method=method)
                return safe_urlopen(r, allow_local_test=self.allow_local_test, timeout=FETCH_TIMEOUT)

            try:
                cm = _open_upstream("HEAD" if head_only else "GET", req_hdrs)
            except urllib.error.HTTPError as he:
                if head_only and he.code in (405, 501):
                    fb_hdrs = {**req_hdrs, "Range": "bytes=0-0"}
                    cm = _open_upstream("GET", fb_hdrs)
                else:
                    raise

            with cm as resp:
                ctype = resp.headers.get("Content-Type", "")
                mime = (ctype.split(";", 1)[0] or "").strip().lower()
                if not (mime.startswith("audio/") or mime in ("application/ogg", "application/octet-stream", "video/mp4", "video/webm", "video/ogg")):
                    self.send_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Not audio or video")
                    return
                status_out = resp.status if resp.status in (200, 206) else HTTPStatus.OK
                if head_only and status_out == 206:
                    status_out = HTTPStatus.OK
                self.send_response(status_out)
                out_mime = mime if (mime.startswith("audio/") or mime.startswith("video/")) else "audio/mpeg"
                self.send_header("Content-Type", out_mime)
                clen = resp.headers.get("Content-Length")
                crng = resp.headers.get("Content-Range")
                has_exact_len = bool(clen and clen.isdigit() and not is_live)
                if head_only:
                    if has_exact_len:
                        self.send_header("Content-Length", clen)
                    self.send_header("Connection", "close")
                    self.close_connection = True
                elif has_exact_len:
                    self.send_header("Content-Length", clen)
                else:
                    self.send_header("Connection", "close")
                    self.close_connection = True
                if crng and not is_live and not head_only:
                    self.send_header("Content-Range", crng)
                if not is_live:
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Cache-Control", "public, max-age=1800")
                else:
                    self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
                self.end_headers()
                if head_only:
                    return
                max_stream = 64_000_000 if not is_live else 256_000_000
                deadline = time.monotonic() + (4 * 3600.0 if is_live else 180.0)
                sent = 0
                while sent < max_stream and time.monotonic() < deadline:
                    chunk = resp.read(16384)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    sent += len(chunk)
                if has_exact_len and sent != int(clen):
                    self.close_connection = True
        except (BrokenPipeError, ConnectionResetError):
            pass
        except ValueError as exc:
            self.send_error(HTTPStatus.BAD_REQUEST, str(exc))
        except Exception:
            try:
                self.send_error(HTTPStatus.BAD_GATEWAY, "Audio fetch failed")
            except Exception:
                pass
        finally:
            AUDIO_PROXY_SEMAPHORE.release()

    def _get_local_media_lib(self) -> LocalMediaLibrary:
        return self.local_media_lib if self.local_media_lib is not None else get_default_local_media_library()

    def _is_strict_local_companion(self) -> bool:
        """Strictly loopback-only check (blocks forwarded proxy requests and --public-relay deployments)."""
        if self.public_relay:
            return False
        if self.headers.get("X-Forwarded-For") or self.headers.get("X-Real-IP"):
            return False
        ip = self.client_address[0] if self.client_address else ""
        return ip in ("127.0.0.1", "::1")

    def _client_rate_key(self) -> str:
        ip = self.client_address[0] if self.client_address else "local"
        if self.trust_proxy:
            xff = (self.headers.get("X-Real-IP") or self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
            if xff:
                ip = xff
        return ip

    def _is_loopback_client(self) -> bool:
        ip = self._client_rate_key()
        return ip in ("127.0.0.1", "::1", "localhost")

    def _check_rate(self, limiter: TokenBucketLimiter) -> bool:
        if self._is_loopback_client():
            return True
        if limiter.allow(self._client_rate_key()):
            return True
        self._send_json({"ok": False, "error": "Too many requests — please pause briefly"}, status=HTTPStatus.TOO_MANY_REQUESTS)
        return False

    def send_header(self, keyword: str, value: str):
        if keyword.lower() == "content-security-policy":
            self._explicit_csp_sent = True
        super().send_header(keyword, value)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        # Minimal bare origin only for explicitly clicked cross-origin media embeds (e.g. YouTube Error-153 check); all outgoing <a> links stay rel="noopener noreferrer" and proxy fetches stay server-side!
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
        if self._apply_app_csp and not self._explicit_csp_sent:
            self.send_header("Content-Security-Policy", APP_HTML_CSP)
        if getattr(self, "_no_cache_sw", False):
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        super().end_headers()

    def log_message(self, format: str, *args):
        if self.no_access_log:
            return
        if self.verbose_logs:
            sys.stderr.write(f"[feed-server] {self.address_string()} - {format % args}\n")
            return
        # Privacy-first GDPR logging: never write client IPs or proxied URLs/query strings to logs!
        raw_msg = format % args
        sanitized = re.sub(r"\?[^\s\"]+", "", raw_msg)
        sys.stderr.write(f"[feed-server] {sanitized}\n")

    def _get_social_store(self) -> SocialStore:
        return self.social_store if self.social_store is not None else get_default_social_store()

    def _get_federation_manager(self) -> FederationManager:
        if self.federation_manager is not None:
            return self.federation_manager
        return FederationManager(
            self._get_social_store(),
            peers=[],
            public_relay=self.public_relay,
            allow_local_test=self.allow_local_test,
        )

    def _send_json(self, payload: dict, status: int = 200, *, cors: bool = False, cors_origin: str = ""):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if cors_origin:
            self.send_header("Access-Control-Allow-Origin", cors_origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        elif cors:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Feed-Auth, X-Feed-Vault-Delete, X-Feed-Room-Token, X-Feed-Room-Delete, X-Feed-Fed-Hop, X-Feed-Fed-Origin")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/social/"):
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Feed-Auth, X-Feed-Vault-Delete, X-Feed-Room-Token, X-Feed-Room-Delete, X-Feed-Fed-Hop, X-Feed-Fed-Origin")
            self.send_header("Access-Control-Max-Age", "3600")
            self.end_headers()
            return
        if parsed.path in BRIDGE_READONLY_ENDPOINTS:
            bridge_origin = is_allowed_bridge_origin(self.headers.get("Origin", ""))
            if bridge_origin:
                self.send_response(HTTPStatus.NO_CONTENT)
                self.send_header("Access-Control-Allow-Origin", bridge_origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Access-Control-Max-Age", "3600")
                self.end_headers()
                return
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED, "OPTIONS not allowed")

    def do_DELETE(self):
        self._explicit_csp_sent = False
        self._apply_app_csp = False
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/social/vault":
            if not self._check_rate(API_RATE_LIMITER):
                return
            viewer_id = verify_vault_delete_header(self.headers.get("X-Feed-Vault-Delete"))
            if not viewer_id:
                self._send_json(
                    {"ok": False, "error": "Signierter X-Feed-Vault-Delete Header erforderlich"},
                    status=HTTPStatus.UNAUTHORIZED,
                    cors=True,
                )
                return
            deleted = self._get_social_store().delete_vault(viewer_id)
            self._send_json({"ok": True, "deleted": deleted}, cors=True)
            return
        if parsed.path == "/api/social/room":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            room_id = (qs.get("id") or [""])[0].strip()
            viewer_id = verify_room_delete_header(self.headers.get("X-Feed-Room-Delete"), room_id)
            if not viewer_id:
                self._send_json(
                    {"ok": False, "error": "Signierter X-Feed-Room-Delete Header erforderlich"},
                    status=HTTPStatus.UNAUTHORIZED,
                    cors=True,
                )
                return
            try:
                deleted = self._get_social_store().delete_room(room_id, viewer_id)
                self._send_json({"ok": True, "deleted": deleted}, cors=True)
            except PermissionError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.FORBIDDEN, cors=True)
            return
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED, "DELETE not allowed")

    def _read_json_body(self, max_bytes: int = 500_000) -> dict:
        raw_len = (self.headers.get("Content-Length") or "0").strip()
        try:
            length = int(raw_len)
        except ValueError as exc:
            raise ValueError("Ungültige Content-Length") from exc
        if length < 0:
            raise ValueError("Ungültige Content-Length")
        if length > max_bytes:
            raise PayloadTooLargeError(f"Anfrage zu groß (Limit {max_bytes // 1000} KB)")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise ValueError("Ungültiges JSON-Format") from exc
        if not isinstance(parsed, dict):
            raise ValueError("JSON-Objekt erwartet")
        return parsed

    def do_GET(self):
        self._explicit_csp_sent = False
        self._apply_app_csp = False
        parsed = urllib.parse.urlparse(self.path)
        if self._handle_seo_route(parsed, head_only=False):
            return
        if parsed.path.startswith("/s/"):
            m_short = re.fullmatch(r"/s/([a-f0-9]{6,24})/?", parsed.path.lower())
            tok = self._get_social_store().get_short_recipe(m_short.group(1)) if m_short else None
            target_loc = f"/#sheet={tok[6:]}" if (tok and tok.startswith("sheet:")) else (f"/#card-recipe={tok}" if tok else "/")
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", target_loc)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if parsed.path == "/api/sheet/live":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            sid = (qs.get("id") or [""])[0].strip().lower()
            rec = self._get_social_store().get_live_sheet(sid)
            if not rec:
                self._send_json({"ok": False, "error": "Live-Blatt nicht gefunden"}, status=HTTPStatus.NOT_FOUND, cors=True)
                return
            self._send_json({"ok": True, **rec}, cors=True)
            return
        if parsed.path == "/api/share/short":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            slug = (qs.get("slug") or [""])[0].strip().lower()
            tok = self._get_social_store().get_short_recipe(slug)
            if not tok:
                self._send_json({"ok": False, "error": "Kurzlink nicht gefunden oder abgelaufen"}, status=HTTPStatus.NOT_FOUND, cors=True)
                return
            self._send_json({"ok": True, "slug": slug, "token": tok}, cors=True)
            return
        if parsed.path == "/api/health":
            fed = self._get_federation_manager()
            self._send_json(
                {
                    "ok": True,
                    "mode": "public-relay" if self.public_relay else "local-companion",
                    "version": "0.6",
                    "social": True,
                    "federation": fed.status_summary(),
                    "adapters": [a["id"] for a in ADAPTER_CATALOG],
                },
                cors=True,
            )
            return
        if parsed.path == "/api/social/federation/status":
            fed = self._get_federation_manager()
            self._send_json({"ok": True, **fed.status_summary()}, cors=True)
            return
        if parsed.path == "/api/social/federation/since":
            if not self._check_rate(API_RATE_LIMITER):
                return
            fed = self._get_federation_manager()
            if not fed.accepts_federation:
                self._send_json(
                    {"ok": False, "error": "Federation ist nur aktiv, wenn --public-relay oder --peers konfiguriert ist"},
                    status=HTTPStatus.FORBIDDEN,
                    cors=True,
                )
                return
            qs = urllib.parse.parse_qs(parsed.query)
            try:
                since_ts = max(0, int((qs.get("since") or ["0"])[0] or 0))
            except ValueError:
                since_ts = 0
            try:
                lim = max(1, min(100, int((qs.get("limit") or ["100"])[0] or 100)))
            except ValueError:
                lim = 100
            bundle = self._get_social_store().export_federation_bundle(since=since_ts, limit=lim)
            self._send_json(bundle, cors=True)
            return
        if parsed.path == "/api/social/thread":
            qs = urllib.parse.parse_qs(parsed.query)
            raw_u = (qs.get("url") or [""])[0].strip()
            inc_b = (qs.get("include_burners") or ["1"])[0].strip() != "0"
            lim = int((qs.get("limit") or ["50"])[0] or 50)
            viewer_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
            try:
                posts = self._get_social_store().list_thread(raw_u, include_burners=inc_b, limit=lim, viewer_pub_id=viewer_id)
                self._send_json({"ok": True, "targetUrl": canonicalize_social_target(raw_u), "viewerPubId": viewer_id, "posts": posts}, cors=True)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=True)
            return
        if parsed.path == "/api/social/feed":
            qs = urllib.parse.parse_qs(parsed.query)
            raw_authors = (qs.get("authors") or [""])[0].strip()
            authors = [a.strip() for a in raw_authors.split(",") if a.strip()] if raw_authors else None
            inc_b = (qs.get("include_burners") or ["1"])[0].strip() != "0"
            lim = int((qs.get("limit") or ["40"])[0] or 40)
            viewer_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
            store = self._get_social_store()
            posts = store.list_feed(authors=authors, include_burners=inc_b, limit=lim, viewer_pub_id=viewer_id)
            self._send_json(
                {"ok": True, "viewerPubId": viewer_id, "e2eeTtlDays": store.e2ee_ttl_days, "posts": posts},
                cors=True,
            )
            return
        if parsed.path == "/api/social/vault":
            if not self._check_rate(API_RATE_LIMITER):
                return
            viewer_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
            if not viewer_id:
                self._send_json({"ok": False, "error": "Signierter X-Feed-Auth Header erforderlich"}, status=HTTPStatus.UNAUTHORIZED, cors=True)
                return
            vault = self._get_social_store().get_vault(viewer_id)
            self._send_json({"ok": True, "vault": vault}, cors=True)
            return
        if parsed.path == "/api/social/room":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            room_id = (qs.get("id") or [""])[0].strip()
            raw_since = (qs.get("sinceRev") or ["0"])[0].strip()
            try:
                since_rev = max(0, int(raw_since))
            except ValueError:
                since_rev = 0
            raw_tok = self.headers.get("X-Feed-Room-Token")
            try:
                room = self._get_social_store().get_room(room_id, raw_tok)
                if not room:
                    self._send_json({"ok": False, "revoked": True, "error": "Raum nicht gefunden oder Schlüssel rotiert"}, status=HTTPStatus.NOT_FOUND, cors=True)
                    return
                if since_rev > 0 and int(room.get("rev") or 0) <= since_rev:
                    self._send_json(
                        {
                            "ok": True,
                            "unchanged": True,
                            "rev": int(room.get("rev") or 1),
                            "ownerPubId": room.get("ownerPubId") or "",
                            "writePolicy": room.get("writePolicy") or "anyone",
                        },
                        cors=True,
                    )
                    return
                self._send_json({"ok": True, "room": room}, cors=True)
            except PermissionError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.FORBIDDEN, cors=True)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=True)
            return
        if parsed.path == "/api/social/signal":
            if not self._check_rate(API_RATE_LIMITER):
                return
            viewer_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
            if not viewer_id:
                self._send_json({"ok": False, "error": "Signierter X-Feed-Auth Header erforderlich"}, status=HTTPStatus.UNAUTHORIZED, cors=True)
                return
            qs = urllib.parse.parse_qs(parsed.query)
            cid = (qs.get("clientId") or [""])[0].strip()
            try:
                wot = self._get_social_store().compute_wot(viewer_id, max_hops=1)
                allowed = set(wot.get("mutualIds") or [])
                hub = getattr(self, "p2p_signal_hub", None) or get_default_p2p_hub()
                res = hub.poll(viewer_id, cid, allowed)
                self._send_json({"ok": True, **res}, cors=True)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=True)
            return
        if parsed.path == "/api/social/wot":
            qs = urllib.parse.parse_qs(parsed.query)
            viewer_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
            root_id = (qs.get("root") or [""])[0].strip() or viewer_id or ""
            wot = self._get_social_store().compute_wot(root_id, max_hops=3)
            self._send_json({"ok": True, **wot}, cors=True)
            return
        if parsed.path == "/api/social/space":
            qs = urllib.parse.parse_qs(parsed.query)
            pub_id = (qs.get("pubId") or [""])[0].strip()
            lim = int((qs.get("limit") or ["80"])[0] or 80)
            viewer_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
            try:
                sp_res = self._get_social_store().get_user_space(pub_id, viewer_pub_id=viewer_id, limit=lim)
                self._send_json({"ok": True, **sp_res}, cors=True)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=True)
            return
        if parsed.path.startswith("/api/social/atom/") and parsed.path.endswith(".xml"):
            pub_id = parsed.path[len("/api/social/atom/"):-4]
            host_hdr = _sanitize_host_header(self.headers.get("Host") or "", "127.0.0.1:8092")
            scheme = "https" if (self.trust_proxy and self.headers.get("X-Forwarded-Proto") == "https") else "http"
            xml_bytes = self._get_social_store().build_atom_xml(pub_id, f"{scheme}://{host_hdr}").encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/atom+xml; charset=utf-8")
            self.send_header("Content-Length", str(len(xml_bytes)))
            self.send_header("Cache-Control", "public, max-age=60")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(xml_bytes)
            return
        if parsed.path == "/api/adapters":
            bridge_origin = is_allowed_bridge_origin(self.headers.get("Origin", ""))
            self._send_json({"ok": True, "adapters": ADAPTER_CATALOG}, cors_origin=bridge_origin)
            return
        if parsed.path == "/api/adapters/archive-meta":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            ident = re.sub(r"[^a-zA-Z0-9._-]+", "", (qs.get("id") or [""])[0].strip())[:140]
            if not ident:
                self._send_json({"ok": False, "error": "Archive identifier fehlt"}, status=HTTPStatus.BAD_REQUEST)
                return
            try:
                raw, ctype, _ = fetch_url_bytes(f"https://archive.org/metadata/{urllib.parse.quote(ident)}", allow_local_test=self.allow_local_test, timeout=10)
                data = json.loads(decode_bytes(raw, ctype))
                meta = (data.get("metadata") if isinstance(data, dict) else {}) or {}
                files = (data.get("files") if isinstance(data, dict) else []) or []
                # v188: Skip private/borrow-locked files & prefer mobile-universal MP3/M4A over FLAC/OGG (iOS Safari cannot play .ogg)
                codec_rank = {"mp3": 0, "m4a": 1, "flac": 2, "ogg": 3}
                by_stem: dict[str, tuple[int, int, dict]] = {}
                for idx_f, f in enumerate(files):
                    if not isinstance(f, dict):
                        continue
                    if str(f.get("private") or "").strip().lower() in ("true", "1", "yes"):
                        continue
                    fname = str(f.get("name") or "")
                    m_ext = re.search(r"\.(mp3|ogg|flac|m4a)$", fname, re.I)
                    if not fname or not m_ext or re.search(r"64kb", fname, re.I):
                        continue
                    ext = m_ext.group(1).lower()
                    rank = codec_rank.get(ext, 9)
                    stem_key = re.sub(r"\.[^.]+$", "", fname).lower()
                    raw_dl = f"https://archive.org/download/{urllib.parse.quote(ident)}/{'/'.join(urllib.parse.quote(p) for p in fname.split('/'))}"
                    try:
                        dur_s = max(10, int(round(float(f.get("length") or 120))))
                    except Exception:
                        dur_s = 120
                    cand = {
                        "name": clean_ws(str(f.get("title") or re.sub(r"\.[^.]+$", "", fname)))[:84],
                        "fileName": fname,
                        "durationSec": dur_s,
                        "audioUrl": proxy_audio_url(raw_dl),
                    }
                    prev = by_stem.get(stem_key)
                    if prev is None or rank < prev[0]:
                        by_stem[stem_key] = (rank, idx_f if prev is None else prev[1], cand)
                audio_tracks = [item[2] for item in sorted(by_stem.values(), key=lambda x: (x[0], x[1]))[:8]]
                readable_files = []
                for f in files:
                    if not isinstance(f, dict):
                        continue
                    fname = str(f.get("name") or "")
                    if not fname or not re.search(r"\.(pdf|epub|txt)$", fname, re.I):
                        continue
                    raw_dl = f"https://archive.org/download/{urllib.parse.quote(ident)}/{'/'.join(urllib.parse.quote(p) for p in fname.split('/'))}"
                    readable_files.append({
                        "format": fname.rsplit(".", 1)[-1].upper(),
                        "fileName": fname,
                        "url": raw_dl,
                    })
                    if len(readable_files) >= 4:
                        break
                lang_raw = meta.get("language")
                desc_raw = meta.get("description")
                subj_raw = meta.get("subject")
                self._send_json({
                    "ok": True,
                    "identifier": ident,
                    "title": clean_ws(strip_html_tags(str(meta.get("title") or ident)))[:140],
                    "publisher": clean_ws(strip_html_tags(str(meta.get("publisher") or "")))[:80],
                    "language": ", ".join(str(x) for x in lang_raw[:4]) if isinstance(lang_raw, list) else clean_ws(str(lang_raw or ""))[:40],
                    "pages": meta.get("imagecount") or meta.get("pages") or None,
                    "description": clean_ws(strip_html_tags(" ".join(str(x) for x in desc_raw) if isinstance(desc_raw, list) else str(desc_raw or "")))[:800],
                    "subjects": [clean_ws(str(x))[:40] for x in (subj_raw[:8] if isinstance(subj_raw, list) else ([subj_raw] if subj_raw else []))],
                    "audioTracks": audio_tracks,
                    "readableFiles": readable_files,
                })
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Archive-Metadaten fehlgeschlagen: {exc}"}, status=HTTPStatus.BAD_GATEWAY)
            return
        if parsed.path == "/api/adapters/audio-refresh":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            aid = (qs.get("adapter") or [""])[0].strip()
            tid = (qs.get("id") or [""])[0].strip()
            surl = (qs.get("url") or [""])[0].strip()
            bc_bid = (qs.get("bandId") or [""])[0].strip()
            bc_tid = (qs.get("tralbumId") or [""])[0].strip()
            bc_ttype = (qs.get("tralbumType") or [""])[0].strip()
            try:
                res = refresh_adapter_audio_url(
                    aid,
                    tid,
                    surl,
                    band_id=bc_bid,
                    tralbum_id=bc_tid,
                    tralbum_type=bc_ttype,
                    allow_local_test=self.allow_local_test,
                )
                self._send_json(res)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Audio-Refresh fehlgeschlagen: {exc}"}, status=HTTPStatus.BAD_GATEWAY)
            return
        if parsed.path == "/api/adapters/match-audio":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0].strip()
            surl = (qs.get("sourceUrl") or [""])[0].strip()
            try:
                res = match_audio_for_query(q, source_url=surl, allow_local_test=self.allow_local_test)
                self._send_json(res, status=HTTPStatus.OK if res.get("ok") else HTTPStatus.NOT_FOUND)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Audio-Suche fehlgeschlagen: {exc}"}, status=HTTPStatus.BAD_GATEWAY)
            return
        if parsed.path == "/api/adapters/suggest":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0].strip()
            kind = (qs.get("kind") or ["entity"])[0].strip()
            try:
                items = suggest_context_completions(q, kind=kind, allow_local_test=self.allow_local_test)
                self._send_json({"ok": True, "items": items})
            except Exception as exc:
                self._send_json({"ok": False, "items": [], "error": str(exc)}, status=HTTPStatus.OK)
            return
        if parsed.path == "/api/video/subtitles":
            if not is_allowed_same_site_proxy_request(self.headers, self.headers.get("Host", "")):
                self.send_error(HTTPStatus.FORBIDDEN, "Cross-site proxy blocked")
                return
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            raw_u = (qs.get("url") or [""])[0].strip()
            if not raw_u:
                self.send_error(HTTPStatus.BAD_REQUEST, "Missing subtitle url")
                return
            try:
                raw_b, ctype, _ = fetch_url_bytes(raw_u, allow_local_test=self.allow_local_test)
                vtt_txt = _srt_to_vtt(decode_bytes(raw_b, ctype))
                vtt_bytes = vtt_txt.encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/vtt; charset=utf-8")
                self.send_header("Content-Length", str(len(vtt_bytes)))
                self.send_header("Cache-Control", "public, max-age=1800")
                self.end_headers()
                self.wfile.write(vtt_bytes)
            except Exception as exc:
                self.send_error(HTTPStatus.BAD_GATEWAY, f"Subtitle fetch failed: {exc}")
            return
        if parsed.path.startswith("/api/cowatch/"):
            rid = parsed.path[len("/api/cowatch/"):].strip("/")
            if not rid or "/" in rid:
                self._send_json({"ok": False, "error": "Ungültige Co-Watch-Raum-ID"}, status=HTTPStatus.BAD_REQUEST)
                return
            qs = urllib.parse.parse_qs(parsed.query)
            peer = (qs.get("peer") or [""])[0].strip()
            snap = get_default_cowatch_store().get_room(rid, peer=peer)
            if not snap:
                self._send_json({"ok": False, "error": "Co-Watch-Raum nicht gefunden"}, status=HTTPStatus.NOT_FOUND)
                return
            self._send_json({"ok": True, "room": snap})
            return
        if parsed.path == "/api/book/read":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            ia_id = (qs.get("ia") or [""])[0].strip()
            title_hint = (qs.get("title") or [""])[0].strip()
            try:
                offset = max(0, int((qs.get("offset") or ["0"])[0]))
            except Exception:
                offset = 0
            try:
                res = fetch_readable_book_chunk(ia_id, offset=offset, title_hint=title_hint, allow_local_test=self.allow_local_test)
                self._send_json(res)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return
        if parsed.path == "/api/copyright/check":
            if not self._check_rate(API_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0].strip()
            try:
                res = check_copyright_reference(q, allow_local_test=self.allow_local_test)
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return
        if parsed.path == "/api/local-media/config":
            if not self._is_strict_local_companion():
                self._send_json({"ok": False, "error": "Lokale Mediathek ist nur auf 127.0.0.1 verfügbar"}, status=HTTPStatus.FORBIDDEN)
                return
            self._send_json({"ok": True, **self._get_local_media_lib().status()})
            return
        if parsed.path == "/api/local-media/stream":
            if not self._is_strict_local_companion():
                self.send_error(HTTPStatus.FORBIDDEN, "Local media is strictly loopback-only")
                return
            qs = urllib.parse.parse_qs(parsed.query)
            tid = (qs.get("id") or [""])[0].strip()
            entry = self._get_local_media_lib().resolve_item(tid)
            if not entry:
                self.send_error(HTTPStatus.NOT_FOUND, "Local media item not found")
                return
            fpath = Path(entry["path"])
            try:
                fsize = fpath.stat().st_size
                rng_hdr = (self.headers.get("Range") or "").strip()
                start = 0
                end = fsize - 1
                partial = False
                if rng_hdr.startswith("bytes="):
                    m = re.match(r"bytes=(\d*)-(\d*)", rng_hdr)
                    if m:
                        if m.group(1):
                            start = int(m.group(1))
                        if m.group(2):
                            end = int(m.group(2))
                        elif not m.group(1):
                            start = 0
                        if start >= fsize or start > end:
                            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                            self.send_header("Content-Range", f"bytes */{fsize}")
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                            return
                        end = min(end, fsize - 1)
                        partial = True
                length = max(0, end - start + 1)
                self.send_response(HTTPStatus.PARTIAL_CONTENT if partial else HTTPStatus.OK)
                self.send_header("Content-Type", entry["mime"])
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(length))
                if partial:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{fsize}")
                self.send_header("Cache-Control", "private, no-store")
                self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
                self.end_headers()
                with fpath.open("rb") as fh:
                    fh.seek(start)
                    rem = length
                    while rem > 0:
                        chunk = fh.read(min(65536, rem))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        rem -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception:
                try:
                    self.send_error(HTTPStatus.INTERNAL_SERVER_ERROR, "Local stream error")
                except Exception:
                    pass
            return
        if parsed.path == "/api/proxy/image":
            if not is_allowed_same_site_proxy_request(self.headers, self.headers.get("Host", "")):
                self.send_error(HTTPStatus.FORBIDDEN, "Cross-site proxy blocked")
                return
            if not self._check_rate(PROXY_RATE_LIMITER):
                return
            qs = urllib.parse.parse_qs(parsed.query)
            raw_u = (qs.get("url") or [""])[0].strip()
            try:
                data, mime = fetch_image_bytes_resilient(raw_u, allow_local_test=self.allow_local_test)
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
                self.end_headers()
                self.wfile.write(data)
            except TypeError:
                self.send_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Unsupported or unsafe image type")
            except ValueError as exc:
                self.send_error(HTTPStatus.BAD_REQUEST, str(exc))
            except Exception:
                self.send_error(HTTPStatus.BAD_GATEWAY, "Image fetch failed")
            return
        if parsed.path.startswith("/s/"):
            m_short = re.fullmatch(r"/s/([a-f0-9]{6,24})/?", parsed.path.lower())
            tok = self._get_social_store().get_short_recipe(m_short.group(1)) if m_short else None
            target_loc = f"/#sheet={tok[6:]}" if (tok and tok.startswith("sheet:")) else (f"/#card-recipe={tok}" if tok else "/")
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", target_loc)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if parsed.path == "/api/proxy/audio":
            self._handle_proxy_audio(parsed, head_only=False)
            return
        static_path = resolve_allowed_static_path(parsed.path)
        if static_path is None:
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return
        if static_path.suffix.lower() == ".html":
            self._apply_app_csp = True
        self._no_cache_sw = static_path.name == "sw.js"
        super().do_GET()

    def do_POST(self):
        self._explicit_csp_sent = False
        self._apply_app_csp = False
        parsed = urllib.parse.urlparse(self.path)
        is_social_post = parsed.path in ("/api/social/post", "/api/social/delete", "/api/social/visibility", "/api/social/vouch", "/api/social/profile", "/api/social/signal", "/api/social/vault", "/api/social/room", "/api/social/federation/inbox")
        bridge_origin = is_allowed_bridge_origin(self.headers.get("Origin", "")) if parsed.path in BRIDGE_READONLY_ENDPOINTS else ""
        # Signed social endpoints are ECDSA P-256 authenticated; read-only bridge endpoints allow strictly whitelisted Aethelnet/local/Tailscale origins.
        if not is_social_post and not bridge_origin and not is_same_origin_request(self.headers.get("Origin", ""), self.headers.get("Host", "")):
            self._send_json({"ok": False, "error": "Cross-origin POST blocked"}, status=HTTPStatus.FORBIDDEN)
            return
        if parsed.path == "/api/cowatch/create":
            if not self._check_rate(COWATCH_CREATE_LIMITER):
                return
        elif parsed.path in ("/api/social/signal", "/api/social/vault", "/api/social/room", "/api/social/delete", "/api/social/visibility", "/api/social/federation/inbox"):
            if not self._check_rate(API_RATE_LIMITER):
                return
        elif not self._check_rate(SOCIAL_POST_LIMITER if is_social_post else API_RATE_LIMITER):
            return
        try:
            max_body = 2_000_000 if parsed.path in ("/api/social/vault", "/api/social/room") else (500_000 if parsed.path == "/api/social/federation/inbox" else (128_000 if (is_social_post or parsed.path.startswith("/api/cowatch/")) else 500_000))
            body = self._read_json_body(max_bytes=max_body)
            if parsed.path == "/api/social/federation/inbox":
                fed = self._get_federation_manager()
                if not fed.accepts_federation:
                    self._send_json(
                        {"ok": False, "error": "Federation ist nur aktiv, wenn --public-relay oder --peers konfiguriert ist"},
                        status=HTTPStatus.FORBIDDEN,
                        cors=True,
                    )
                    return
                try:
                    hop = max(1, min(8, int(self.headers.get("X-Feed-Fed-Hop") or "1")))
                except ValueError:
                    hop = 1
                origin_id = str(self.headers.get("X-Feed-Fed-Origin") or "").strip()[:32]
                res = fed.ingest_bundle(body, hop=hop, source_origin=origin_id, forward=True)
                self._send_json({"ok": True, **res}, cors=True)
                return
            if parsed.path == "/api/sheet/live":
                try:
                    rec = self._get_social_store().upsert_live_sheet(
                        (body or {}).get("sheet_id") or (body or {}).get("id") or "",
                        (body or {}).get("edit_secret") or "",
                        (body or {}).get("token") or "",
                        (body or {}).get("title") or "",
                    )
                    self._send_json(
                        {"ok": True, **rec, "path": f"/l/{rec['id']}"},
                        status=HTTPStatus.CREATED if rec.get("created") else HTTPStatus.OK,
                        cors=True,
                    )
                except PermissionError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.FORBIDDEN, cors=True)
                except ValueError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=True)
                return
            if parsed.path == "/api/share/short":
                tok = str((body or {}).get("token") or "").strip()
                try:
                    slug = self._get_social_store().create_short_recipe(tok)
                    self._send_json({"ok": True, "slug": slug, "path": f"/s/{slug}"}, status=HTTPStatus.CREATED, cors=True)
                except ValueError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=True)
                return
            if parsed.path == "/api/social/vault":
                try:
                    v = self._get_social_store().upsert_vault(body)
                    self._send_json({"ok": True, "vault": v}, status=HTTPStatus.CREATED, cors=True)
                except VaultConflictError as conf:
                    self._send_json({"ok": False, "conflict": True, "vault": conf.remote}, status=HTTPStatus.CONFLICT, cors=True)
                return
            if parsed.path == "/api/social/room":
                try:
                    rm = self._get_social_store().upsert_room(body)
                    self._send_json({"ok": True, "room": rm}, status=HTTPStatus.CREATED, cors=True)
                except VaultConflictError as conf:
                    self._send_json({"ok": False, "conflict": True, "room": conf.remote}, status=HTTPStatus.CONFLICT, cors=True)
                except LookupError as exc:
                    self._send_json({"ok": False, "revoked": True, "error": str(exc)}, status=HTTPStatus.GONE, cors=True)
                except PermissionError as exc:
                    msg_txt = str(exc)
                    self._send_json(
                        {"ok": False, "readOnly": ("Nur lesen" in msg_txt), "error": msg_txt},
                        status=HTTPStatus.FORBIDDEN,
                        cors=True,
                    )
                return
            if parsed.path == "/api/social/post":
                post = self._get_social_store().create_post(body)
                self._get_federation_manager().broadcast_local_item("posts", body)
                self._send_json({"ok": True, "post": post}, status=HTTPStatus.CREATED, cors=True)
                return
            if parsed.path == "/api/social/delete":
                deleted = self._get_social_store().delete_post(body)
                if deleted:
                    self._get_federation_manager().broadcast_local_item("deletes", body)
                self._send_json({"ok": True, "deleted": deleted}, cors=True)
                return
            if parsed.path == "/api/social/visibility":
                post = self._get_social_store().update_post_visibility(body)
                self._send_json({"ok": True, "post": post}, cors=True)
                return
            if parsed.path == "/api/social/vouch":
                vouch = self._get_social_store().upsert_vouch(body)
                self._get_federation_manager().broadcast_local_item("vouches", body)
                self._send_json({"ok": True, "vouch": vouch}, status=HTTPStatus.CREATED, cors=True)
                return
            if parsed.path == "/api/social/profile":
                prof = self._get_social_store().upsert_profile(body)
                self._get_federation_manager().broadcast_local_item("profiles", body)
                self._send_json({"ok": True, "profile": prof}, status=HTTPStatus.CREATED, cors=True)
                return
            if parsed.path == "/api/social/signal":
                sender_id = verify_viewer_auth_header(self.headers.get("X-Feed-Auth"))
                if not sender_id:
                    self._send_json({"ok": False, "error": "Signierter X-Feed-Auth Header erforderlich"}, status=HTTPStatus.UNAUTHORIZED, cors=True)
                    return
                to_pub = str(body.get("toPubId") or "").strip().lower()
                if not self._get_social_store().is_mutual_pair(sender_id, to_pub):
                    self._send_json({"ok": False, "error": "Direktes Signaling nur zwischen gegenseitigen Freunden (↔) oder eigenen Geräten"}, status=HTTPStatus.FORBIDDEN, cors=True)
                    return
                hub = getattr(self, "p2p_signal_hub", None) or get_default_p2p_hub()
                delivered = hub.enqueue(
                    from_pub_id=sender_id,
                    from_client_id=str(body.get("clientId") or ""),
                    to_pub_id=to_pub,
                    to_client_id=str(body.get("toClientId") or ""),
                    kind=str(body.get("kind") or ""),
                    payload=body.get("payload"),
                )
                self._send_json({"ok": True, "delivered": delivered}, cors=True)
                return
            if parsed.path == "/api/local-media/config":
                if not self._is_strict_local_companion():
                    self._send_json({"ok": False, "error": "Lokale Mediathek ist nur auf 127.0.0.1 verfügbar"}, status=HTTPStatus.FORBIDDEN)
                    return
                raw_dirs = body.get("dirs")
                if isinstance(raw_dirs, str):
                    raw_dirs = [p.strip() for p in re.split(r"[\n,;]+", raw_dirs) if p.strip()]
                if not isinstance(raw_dirs, list):
                    raw_dirs = []
                st = self._get_local_media_lib().set_dirs([str(d) for d in raw_dirs], persist=True)
                self._send_json({"ok": True, **st})
                return
            if parsed.path == "/api/cowatch/create":
                snap = get_default_cowatch_store().create_room(body)
                self._send_json({"ok": True, "room": snap, "shareHash": f"#cowatch={snap['roomId']}"}, status=HTTPStatus.CREATED)
                return
            if parsed.path.startswith("/api/cowatch/") and parsed.path.endswith("/sync"):
                rid = parsed.path[len("/api/cowatch/"):-len("/sync")].strip("/")
                snap = get_default_cowatch_store().sync_room(rid, body)
                if not snap:
                    self._send_json({"ok": False, "error": "Co-Watch-Raum nicht gefunden"}, status=HTTPStatus.NOT_FOUND)
                    return
                self._send_json({"ok": True, "room": snap})
                return
            if parsed.path.startswith("/api/cowatch/") and parsed.path.endswith("/leave"):
                rid = parsed.path[len("/api/cowatch/"):-len("/leave")].strip("/")
                get_default_cowatch_store().leave_room(rid, peer=str(body.get("peer") or ""))
                self._send_json({"ok": True})
                return
            if parsed.path == "/api/rss/fetch":
                url = str(body.get("url") or "").strip()
                max_items = max(1, min(20, int(body.get("maxItems") or 10)))
                res = fetch_rss_with_autodiscovery(url, max_items=max_items, allow_local_test=self.allow_local_test)
                self._send_json({"ok": True, **res})
                return
            if parsed.path == "/api/web/distill":
                url = str(body.get("url") or "").strip()
                # Fast-path structured API distill for Are.na, Vimeo, Twitch, Mixcloud & SoundCloud
                p_in = urllib.parse.urlparse(url)
                h_in = (p_in.hostname or "").lower().replace("www.", "")
                tw_target = extract_twitch_target(url)
                if tw_target:
                    tw_kind, tw_val = tw_target
                    host_hdr = (self.headers.get("Host") or "127.0.0.1").split(":")[0].strip() or "127.0.0.1"
                    tw_parent = host_hdr if re.fullmatch(r"[A-Za-z0-9.-]+", host_hdr) else "127.0.0.1"
                    if tw_kind == "video":
                        tw_embed = f"https://player.twitch.tv/?video={tw_val}&parent={tw_parent}&autoplay=false"
                        tw_title = f"Twitch VOD #{tw_val}"
                        tw_meta = "Twitch · Video"
                    else:
                        tw_embed = f"https://player.twitch.tv/?channel={tw_val}&parent={tw_parent}&autoplay=false"
                        tw_title = f"Twitch Live · {tw_val}"
                        tw_meta = "Twitch · Livestream"
                    tw_cid = make_cid(f"twitch:{tw_kind}:{tw_val}")
                    tw_desc = f"Twitch {('VOD' if tw_kind == 'video' else 'Livestream')} ({tw_val}) — erst beim Klick laden (Privacy-Embed)."
                    self._send_json({
                        "ok": True,
                        "card": {
                            "id": f"web-{tw_cid.split(':')[1]}",
                            "cid": tw_cid,
                            "pool": "offen",
                            "cluster": "Twitch",
                            "minutesAgo": 1,
                            "author": tw_val if tw_kind == "channel" else "Twitch",
                            "initials": "TW",
                            "meta": tw_meta,
                            "source": "Web · Twitch",
                            "color": "#6441a5",
                            "visibility": "local",
                            "isUserLocal": True,
                            "isWebDistilled": True,
                            "aspectRatio": 1.7778,
                            "format": "video",
                            "title": tw_title,
                            "body": tw_desc,
                            "blocks": [
                                {"type": "video", "provider": "twitch", "videoId": tw_val, "embedUrl": tw_embed, "posterUrl": "", "aspectRatio": 1.7778, "label": tw_title},
                                {"type": "text", "text": tw_desc},
                            ],
                            "artifact": f"Twitch · {tw_cid}",
                            "tags": ["twitch", "livestream", "video"],
                            "signals": {"text": {"terms": ["twitch", _slug_tag(tw_val)], "era": None}},
                            "calmFriendly": True,
                            "outgoingLinks": _adapter_link(url, tw_title),
                            "depthFloors": {},
                        },
                        "discoveredFeeds": [],
                    })
                    return
                mc_key = extract_mixcloud_key(url)
                if mc_key:
                    try:
                        mc_raw, mc_type, _ = fetch_url_bytes(f"https://api.mixcloud.com{mc_key}", allow_local_test=self.allow_local_test)
                        mc_obj = json.loads(decode_bytes(mc_raw, mc_type))
                        if isinstance(mc_obj, dict) and mc_obj.get("name"):
                            m_title = clean_ws(str(mc_obj.get("name") or "Mixcloud Set"))[:120]
                            m_user = mc_obj.get("user") if isinstance(mc_obj.get("user"), dict) else {}
                            m_auth = clean_ws(str(m_user.get("name") or m_user.get("username") or "Mixcloud"))[:56]
                            m_pics = mc_obj.get("pictures") if isinstance(mc_obj.get("pictures"), dict) else {}
                            m_poster = proxy_image_url(str(m_pics.get("extra_large") or m_pics.get("large") or "")) or ""
                            m_dur = max(60, int(mc_obj.get("audio_length") or 3600))
                            m_tags = [str(tg.get("name") or "") for tg in (mc_obj.get("tags") or [])[:5] if isinstance(tg, dict)]
                            m_desc = clean_ws(str(mc_obj.get("description") or ""))[:220] or f"Mixcloud · {m_auth}"
                            m_embed = f"https://player-widget.mixcloud.com/widget/iframe?hide_cover=1&light=1&feed={urllib.parse.quote(mc_key, safe='')}"
                            m_cid = make_cid(f"mixcloud:{mc_key}")
                            tags_mc, terms_mc = extract_content_tags(m_title, m_desc, "mixcloud.com", existing_tags=m_tags[:4])
                            self._send_json({
                                "ok": True,
                                "card": {
                                    "id": f"web-{m_cid.split(':')[1]}",
                                    "cid": m_cid,
                                    "pool": "offen",
                                    "cluster": "Mixcloud",
                                    "minutesAgo": 1,
                                    "author": m_auth,
                                    "initials": "MC",
                                    "meta": f"Mixcloud · {m_dur // 60} min",
                                    "source": "Web · Mixcloud",
                                    "color": "#445a7c",
                                    "visibility": "local",
                                    "isUserLocal": True,
                                    "isWebDistilled": True,
                                    "coverImage": m_poster or None,
                                    "format": "audio",
                                    "title": m_title,
                                    "body": m_desc,
                                    "blocks": [
                                        {"type": "video", "provider": "mixcloud", "videoId": mc_key, "embedUrl": m_embed, "posterUrl": m_poster, "durationSec": m_dur, "aspectRatio": 1.7778, "label": m_title[:64]},
                                        {"type": "text", "text": m_desc},
                                    ],
                                    "artifact": f"Mixcloud · {m_cid}",
                                    "tags": tags_mc[:6],
                                    "signals": {"text": {"terms": terms_mc, "era": None}},
                                    "calmFriendly": True,
                                    "outgoingLinks": _adapter_link(url, f"Mixcloud · {m_title}"),
                                    "depthFloors": {},
                                },
                                "discoveredFeeds": [],
                            })
                            return
                    except Exception:
                        pass
                if is_soundcloud_url(url):
                    try:
                        sc_raw, sc_type, _ = fetch_url_bytes(f"https://soundcloud.com/oembed?format=json&url={urllib.parse.quote(url, safe='')}", allow_local_test=self.allow_local_test)
                        sc = json.loads(decode_bytes(sc_raw, sc_type))
                        if isinstance(sc, dict) and sc.get("title"):
                            s_title = clean_ws(str(sc.get("title") or "SoundCloud"))[:120]
                            s_auth = clean_ws(str(sc.get("author_name") or "SoundCloud"))[:56]
                            s_poster = proxy_image_url(str(sc.get("thumbnail_url") or "")) or ""
                            s_desc = clean_ws(str(sc.get("description") or ""))[:220] or f"SoundCloud · {s_auth}"
                            s_html = str(sc.get("html") or "")
                            m_src = re.search(r'src=["\'](https://w\.soundcloud\.com/player/\?[^"\']+)["\']', s_html)
                            s_embed = html.unescape(m_src.group(1)) if m_src else ""
                            s_cid = make_cid(f"soundcloud:{url}")
                            s_tags, s_terms = extract_content_tags(s_title, s_desc, "soundcloud.com", existing_tags=[])
                            s_blks = []
                            if s_embed:
                                s_blks.append({"type": "video", "provider": "soundcloud", "videoId": s_cid, "embedUrl": s_embed, "posterUrl": s_poster, "aspectRatio": 1.7778, "label": s_title[:64]})
                            elif s_poster:
                                s_blks.append({"type": "image", "imageUrl": s_poster, "caption": s_title})
                            s_blks.append({"type": "text", "text": s_desc})
                            self._send_json({
                                "ok": True,
                                "card": {
                                    "id": f"web-{s_cid.split(':')[1]}",
                                    "cid": s_cid,
                                    "pool": "offen",
                                    "cluster": "SoundCloud",
                                    "minutesAgo": 1,
                                    "author": s_auth,
                                    "initials": "SC",
                                    "meta": f"SoundCloud · {s_auth}",
                                    "source": "Web · SoundCloud",
                                    "color": "#c95a2b",
                                    "visibility": "local",
                                    "isUserLocal": True,
                                    "isWebDistilled": True,
                                    "coverImage": s_poster or None,
                                    "format": "audio",
                                    "title": s_title,
                                    "body": s_desc,
                                    "blocks": s_blks,
                                    "artifact": f"SoundCloud · {s_cid}",
                                    "tags": s_tags[:6],
                                    "signals": {"text": {"terms": s_terms, "era": None}},
                                    "calmFriendly": True,
                                    "outgoingLinks": _adapter_link(url, f"SoundCloud · {s_title}"),
                                    "depthFloors": {},
                                },
                                "discoveredFeeds": [],
                            })
                            return
                    except Exception:
                        pass
                if h_in == "are.na":
                    segs = [s for s in p_in.path.split("/") if s]
                    if len(segs) >= 2 and segs[0] not in ("search", "explore", "about", "block"):
                        slug = segs[1]
                        c_raw, c_type, _ = fetch_url_bytes(f"https://api.are.na/v2/channels/{urllib.parse.quote(slug)}?per=8", allow_local_test=self.allow_local_test)
                        ch = json.loads(decode_bytes(c_raw, c_type))
                        if isinstance(ch, dict) and ch.get("title"):
                            imgs = []
                            for blk in (ch.get("contents") or []):
                                img_obj = blk.get("image") if isinstance(blk, dict) else None
                                disp = (img_obj.get("display") or img_obj.get("large") or {}) if isinstance(img_obj, dict) else {}
                                u_i = str(disp.get("url") or "").strip()
                                if u_i:
                                    prox = proxy_image_url(u_i)
                                    if prox:
                                        imgs.append({"imageUrl": prox, "caption": clean_ws(str(blk.get("title") or blk.get("generated_title") or ch["title"]))[:90]})
                                        if len(imgs) >= 6:
                                            break
                            if imgs:
                                curator = clean_ws(str((ch.get("user") or {}).get("full_name") or (ch.get("user") or {}).get("username") or "Are.na"))[:60]
                                title_ch = clean_ws(str(ch.get("title") or slug))[:120]
                                cid_ch = make_cid(f"arena:{slug}")
                                desc_ch = clean_ws(str((ch.get("metadata") or {}).get("description") or ""))[:220] or f"Are.na Kanal von {curator} ({len(imgs)} Bilder)"
                                tags_ch, terms_ch = extract_content_tags(title_ch, desc_ch, "are.na", existing_tags=[])
                                blks_ch = [{"type": "gallery", "items": imgs} if len(imgs) >= 2 else {"type": "image", "imageUrl": imgs[0]["imageUrl"], "caption": title_ch}, {"type": "text", "text": desc_ch}]
                                self._send_json({
                                    "ok": True,
                                    "card": {
                                        "id": f"web-{cid_ch.split(':')[1]}",
                                        "cid": cid_ch,
                                        "pool": "offen",
                                        "cluster": "Are.na",
                                        "minutesAgo": 1,
                                        "author": curator,
                                        "initials": "AR",
                                        "meta": f"Are.na · {len(imgs)} Bilder",
                                        "source": "Web · Are.na",
                                        "color": "#3d5a4c",
                                        "visibility": "local",
                                        "isUserLocal": True,
                                        "isWebDistilled": True,
                                        "coverImage": imgs[0]["imageUrl"],
                                        "mediaImages": [x["imageUrl"] for x in imgs],
                                        "galleryFrameCount": len(imgs),
                                        "format": "image",
                                        "title": title_ch,
                                        "body": desc_ch,
                                        "blocks": blks_ch,
                                        "artifact": f"Are.na · {len(imgs)} Bilder · {cid_ch}",
                                        "tags": tags_ch[:6],
                                        "signals": {"text": {"terms": terms_ch, "era": None}},
                                        "calmFriendly": True,
                                        "outgoingLinks": _adapter_link(url, f"Are.na · {title_ch}"),
                                        "depthFloors": {},
                                    },
                                    "discoveredFeeds": [],
                                })
                                return
                vm_id = extract_vimeo_video_id(url)
                if vm_id:
                    try:
                        oe_raw, oe_type, _ = fetch_url_bytes(f"https://vimeo.com/api/oembed.json?url={urllib.parse.quote(url, safe='')}", allow_local_test=self.allow_local_test)
                        oe = json.loads(decode_bytes(oe_raw, oe_type))
                        if isinstance(oe, dict) and oe.get("title"):
                            v_title = clean_ws(str(oe.get("title") or "Vimeo Video"))[:120]
                            v_auth = clean_ws(str(oe.get("author_name") or "Vimeo"))[:60]
                            v_poster = proxy_image_url(str(oe.get("thumbnail_url") or "")) or ""
                            v_ar = _clamp_aspect_ratio(oe.get("width"), oe.get("height"), 1.7778)
                            v_dur = int(oe.get("duration") or 0)
                            v_desc = clean_ws(str(oe.get("description") or ""))[:220] or f"Vimeo · {v_auth}"
                            v_tags, v_terms = extract_content_tags(v_title, v_desc, "vimeo.com", existing_tags=["film"])
                            v_cid = make_cid(f"vimeo:{vm_id}")
                            self._send_json({
                                "ok": True,
                                "card": {
                                    "id": f"web-{v_cid.split(':')[1]}",
                                    "cid": v_cid,
                                    "pool": "offen",
                                    "cluster": "Vimeo",
                                    "minutesAgo": 1,
                                    "author": v_auth,
                                    "initials": "VM",
                                    "meta": f"Vimeo · {v_auth}",
                                    "source": "Web · Vimeo",
                                    "color": "#3d6b7d",
                                    "visibility": "local",
                                    "isUserLocal": True,
                                    "isWebDistilled": True,
                                    "coverImage": v_poster or None,
                                    "aspectRatio": v_ar,
                                    "format": "video",
                                    "title": v_title,
                                    "body": v_desc,
                                    "blocks": [
                                        {"type": "video", "provider": "vimeo", "videoId": vm_id, "embedUrl": f"https://player.vimeo.com/video/{vm_id}?dnt=1", "posterUrl": v_poster, "durationSec": v_dur, "aspectRatio": v_ar, "label": v_title[:64]},
                                        {"type": "text", "text": v_desc},
                                    ],
                                    "artifact": f"Vimeo · {v_cid}",
                                    "tags": v_tags[:6],
                                    "signals": {"text": {"terms": v_terms, "era": None}},
                                    "calmFriendly": True,
                                    "outgoingLinks": _adapter_link(url, f"Vimeo · {v_title}"),
                                    "depthFloors": {},
                                },
                                "discoveredFeeds": [],
                            })
                            return
                    except Exception:
                        pass
                yt_id = extract_youtube_video_id(url)
                if yt_id:
                    try:
                        yt_canon = f"https://www.youtube.com/watch?v={yt_id}"
                        oe_raw, oe_type, _ = fetch_url_bytes(
                            f"https://www.youtube.com/oembed?format=json&url={urllib.parse.quote(yt_canon, safe='')}",
                            allow_local_test=self.allow_local_test,
                        )
                        oe = json.loads(decode_bytes(oe_raw, oe_type))
                        if isinstance(oe, dict) and oe.get("title"):
                            y_title = clean_ws(str(oe.get("title") or "YouTube Video"))[:140]
                            y_auth = clean_ws(str(oe.get("author_name") or "YouTube"))[:60]
                            raw_thumb = str(oe.get("thumbnail_url") or f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg")
                            y_poster = proxy_image_url(raw_thumb) or raw_thumb
                            is_short = "/shorts/" in (p_in.path or "").lower()
                            y_ar = 0.5625 if is_short else _clamp_aspect_ratio(oe.get("width"), oe.get("height"), 1.7778)
                            y_desc = f"YouTube · {y_auth}"
                            y_tags, y_terms = extract_content_tags(y_title, y_desc, "youtube.com", existing_tags=[], is_youtube=True)
                            y_cid = make_cid(f"youtube:{yt_id}")
                            self._send_json({
                                "ok": True,
                                "card": {
                                    "id": f"web-{y_cid.split(':')[1]}",
                                    "cid": y_cid,
                                    "pool": "offen",
                                    "cluster": "YouTube",
                                    "minutesAgo": 1,
                                    "author": y_auth,
                                    "initials": "YT",
                                    "meta": f"YouTube · {y_auth}",
                                    "source": "Web · YouTube",
                                    "color": "#7d3d3d",
                                    "visibility": "local",
                                    "isUserLocal": True,
                                    "isWebDistilled": True,
                                    "coverImage": y_poster or None,
                                    "aspectRatio": y_ar,
                                    "format": "video",
                                    "title": y_title,
                                    "body": y_desc,
                                    "blocks": [
                                        {
                                            "type": "video",
                                            "provider": "youtube",
                                            "videoId": yt_id,
                                            "embedUrl": f"https://www.youtube-nocookie.com/embed/{yt_id}?rel=0",
                                            "posterUrl": y_poster,
                                            "aspectRatio": y_ar,
                                            "label": y_title[:80],
                                        },
                                        {"type": "text", "text": y_desc},
                                    ],
                                    "artifact": f"YouTube · {y_cid}",
                                    "tags": y_tags[:6],
                                    "signals": {"text": {"terms": y_terms, "era": None}},
                                    "calmFriendly": True,
                                    "outgoingLinks": _adapter_link(url, f"YouTube · {y_title}"),
                                    "depthFloors": {},
                                },
                                "discoveredFeeds": [],
                            })
                            return
                    except Exception:
                        pass
                use_wayback = bool(body.get("useWayback"))
                if use_wayback:
                    snap_url = resolve_wayback_snapshot(url, allow_local_test=self.allow_local_test)
                    if not snap_url:
                        self._send_json(
                            {
                                "ok": False,
                                "deadLink": True,
                                "error": "Kein Snapshot im Web Archive (Wayback Machine) gefunden",
                                "originalUrl": url,
                                "waybackUrl": f"https://web.archive.org/web/*/{url}",
                            },
                            status=HTTPStatus.BAD_GATEWAY,
                        )
                        return
                    raw, ctype, final_url = fetch_url_bytes(snap_url, allow_local_test=self.allow_local_test)
                    res = distill_html_to_card(decode_bytes(raw, ctype), final_url)
                    if isinstance(res.get("card"), dict):
                        res["card"]["archiveSnapshotUrl"] = final_url
                        res["card"]["meta"] = f"Wayback · {res['card'].get('meta') or 'Archiv-Snapshot'}"
                    self._send_json({"ok": True, "fromWayback": True, "snapshotUrl": final_url, **res})
                    return
                try:
                    # v120: Prefer native arXiv HTML5 fulltext when given an arXiv /pdf/ or /abs/ link (falls back cleanly to PDF text extraction!)
                    arxiv_m = re.match(r"^https?://(?:www\.)?arxiv\.org/(?:pdf|abs)/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+/[0-9]{7})(?:\.pdf)?(?:[?#].*)?$", url, re.I)
                    if arxiv_m:
                        aid = arxiv_m.group(1)
                        pdf_canonical = f"https://arxiv.org/pdf/{aid}.pdf"
                        try:
                            h_raw, h_ctype, h_final = fetch_url_bytes(f"https://arxiv.org/html/{aid}", allow_local_test=self.allow_local_test, max_bytes=4_000_000)
                            if "html" in (h_ctype or "").lower() and len(h_raw) > 2500:
                                res = distill_html_to_card(decode_bytes(h_raw, h_ctype), h_final)
                                if isinstance(res.get("card"), dict) and len(res["card"].get("blocks") or []) >= 3:
                                    res["card"]["format"] = "paper"
                                    res["card"]["pdfUrl"] = pdf_canonical
                                    res["card"]["outgoingLinks"] = [
                                        {"id": f"lnk-pdf-{aid}", "label": "arXiv PDF", "url": pdf_canonical, "status": "ok"},
                                        *(res["card"].get("outgoingLinks") or []),
                                    ]
                                    self._send_json({"ok": True, **res})
                                    return
                        except Exception:
                            pass
                        p_raw, p_ctype, p_final = fetch_url_bytes(pdf_canonical, allow_local_test=self.allow_local_test, max_bytes=8_000_000)
                        if "pdf" in (p_ctype or "").lower() or p_raw.lstrip()[:5].startswith(b"%PDF-"):
                            res = distill_pdf_bytes_to_card(p_raw, p_final)
                            self._send_json({"ok": True, **res})
                            return

                    is_pdf_hint = bool(re.search(r"\.pdf(?:[?#]|$)|/pdf/", url, re.I))
                    raw, ctype, final_url = fetch_url_bytes(
                        url,
                        allow_local_test=self.allow_local_test,
                        max_bytes=8_000_000 if is_pdf_hint else MAX_FETCH_BYTES,
                    )
                    if "pdf" in (ctype or "").lower() or raw.lstrip()[:5].startswith(b"%PDF-"):
                        res = distill_pdf_bytes_to_card(raw, final_url)
                        self._send_json({"ok": True, **res})
                        return
                    html_decoded = decode_bytes(raw, ctype)
                    res = distill_html_to_card(html_decoded, final_url)
                    card_obj = res.get("card") if isinstance(res, dict) else None
                    card_title = str((card_obj or {}).get("title") or "")
                    if _is_bot_challenge_html(html_decoded, card_title):
                        bc_fallback = _lookup_bandcamp_card_from_public_api(final_url, allow_local_test=self.allow_local_test)
                        if bc_fallback:
                            self._send_json({"ok": True, "fromPublicCatalog": True, **bc_fallback})
                            return
                        self._send_json(
                            {
                                "ok": False,
                                "blockedByChallenge": True,
                                "deadLink": True,
                                "error": "Zielseite blockiert automatische Vorschau (Bot-Schutz / Client Challenge) — bitte direkt im Browser öffnen oder als eigene Link-Notiz anlegen.",
                                "originalUrl": url,
                                "waybackUrl": f"https://web.archive.org/web/*/{url}",
                            },
                            status=HTTPStatus.BAD_GATEWAY,
                        )
                        return
                    self._send_json({"ok": True, **res})
                except ValueError as exc:
                    if "Host nicht auflösbar" in str(exc):
                        self._send_json(
                            {
                                "ok": False,
                                "deadLink": True,
                                "error": str(exc),
                                "originalUrl": url,
                                "waybackUrl": f"https://web.archive.org/web/*/{url}",
                            },
                            status=HTTPStatus.BAD_GATEWAY,
                        )
                        return
                    raise
                except Exception as exc:
                    reason = (
                        f"HTTP {exc.code}" if isinstance(exc, urllib.error.HTTPError)
                        else "Zeitüberschreitung (Server antwortet zu langsam)" if isinstance(exc, TimeoutError) or "timed out" in str(exc).lower()
                        else f"Nicht erreichbar ({str(exc)[:80]})"
                    )
                    self._send_json(
                        {
                            "ok": False,
                            "deadLink": True,
                            "error": reason,
                            "originalUrl": url,
                            "waybackUrl": f"https://web.archive.org/web/*/{url}",
                        },
                        status=HTTPStatus.BAD_GATEWAY,
                    )
                return
            if parsed.path == "/api/adapters/query":
                adapters = body.get("adapters") or DEFAULT_ADAPTERS
                query = str(body.get("query") or "").strip()
                tags = body.get("tags") or []
                lim = max(1, min(12, int(body.get("limit") or 6)))
                keys = body.get("keys") if isinstance(body.get("keys"), dict) else {}
                res = query_source_adapters(
                    adapters,
                    query,
                    tags=tags,
                    limit_per_adapter=lim,
                    keys=keys,
                    allow_local_test=self.allow_local_test,
                )
                self._send_json({"ok": True, **res}, cors_origin=bridge_origin)
                return
            if parsed.path == "/api/adapters/match-audio":
                q = str(body.get("q") or "").strip()
                surl = str(body.get("sourceUrl") or "").strip()
                keys = body.get("keys") if isinstance(body.get("keys"), dict) else {}
                res = match_audio_for_query(
                    q,
                    source_url=surl,
                    keys=keys,
                    allow_local_test=self.allow_local_test,
                )
                self._send_json(res, status=HTTPStatus.OK if res.get("ok") else HTTPStatus.NOT_FOUND)
                return
            if parsed.path == "/api/adapters/context-dive":
                res = context_dive_for_card(
                    title=str(body.get("title") or ""),
                    body=str(body.get("body") or ""),
                    author=str(body.get("author") or ""),
                    card_format=str(body.get("cardFormat") or ""),
                    card_source=str(body.get("cardSource") or ""),
                    tags=body.get("tags") if isinstance(body.get("tags"), list) else [],
                    anchors=body.get("anchors") if isinstance(body.get("anchors"), list) else [],
                    include_tags=body.get("includeTags") if isinstance(body.get("includeTags"), list) else [],
                    exclude_tags=body.get("excludeTags") if isinstance(body.get("excludeTags"), list) else [],
                    known_entities=body.get("knownEntities") if isinstance(body.get("knownEntities"), list) else [],
                    depth=int(body.get("depth") or 1),
                    adapters=body.get("adapters") if isinstance(body.get("adapters"), list) else None,
                    keys=body.get("keys") if isinstance(body.get("keys"), dict) else {},
                    exclude_ids=body.get("excludeIds") if isinstance(body.get("excludeIds"), list) else [],
                    limit=int(body.get("limit") or 10),
                    allow_local_test=self.allow_local_test,
                )
                self._send_json(res, status=HTTPStatus.OK, cors_origin=bridge_origin)
                return
            if parsed.path == "/api/verify/claim":
                res = verify_claim_via_openalex(
                    title=str(body.get("title") or ""),
                    body=str(body.get("body") or ""),
                    url=str(body.get("url") or ""),
                    author=str(body.get("author") or ""),
                    card_format=str(body.get("cardFormat") or ""),
                    tags=body.get("tags") if isinstance(body.get("tags"), list) else [],
                    outgoing_links=body.get("outgoingLinks") if isinstance(body.get("outgoingLinks"), list) else [],
                    custom_query=str(body.get("customQuery") or ""),
                    allow_local_test=self.allow_local_test,
                )
                self._send_json(res, status=HTTPStatus.OK, cors_origin=bridge_origin)
                return
            self._send_json({"ok": False, "error": "Unbekannter API-Endpunkt"}, status=HTTPStatus.NOT_FOUND)
        except PayloadTooLargeError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.REQUEST_ENTITY_TOO_LARGE, cors=is_social_post, cors_origin=bridge_origin)
        except PermissionError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.FORBIDDEN, cors=is_social_post, cors_origin=bridge_origin)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST, cors=is_social_post, cors_origin=bridge_origin)
        except urllib.error.HTTPError as exc:
            self._send_json({"ok": False, "error": f"Quelle antwortete mit HTTP {exc.code}"}, status=HTTPStatus.BAD_GATEWAY, cors_origin=bridge_origin)
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Abruf fehlgeschlagen: {exc}"}, status=HTTPStatus.BAD_GATEWAY, cors_origin=bridge_origin)


class HardenedFeedHTTPServer(ThreadingHTTPServer):
    """Bounded ThreadingHTTPServer with thread cap & daemon workers to resist connection-flood OOM."""

    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, server_address, RequestHandlerClass, *, max_concurrent: int = 128):
        self._conn_sem = threading.BoundedSemaphore(max(8, int(max_concurrent)))
        super().__init__(server_address, RequestHandlerClass)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._conn_sem.release()

    def process_request(self, request, client_address):
        if not self._conn_sem.acquire(blocking=False):
            try:
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 4\r\nConnection: close\r\n\r\nBusy")
            except Exception:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._conn_sem.release()
            raise


def main():
    global OUTBOUND_PROXY_URL
    ap = argparse.ArgumentParser(description="Feed Local-First Companion & Public Relay Server")
    ap.add_argument("-V", "--version", action="version", version=f"substrate-feed {APP_VERSION}")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8092)
    ap.add_argument("--social-db", default=str(DEFAULT_SOCIAL_DB), help="SQLite file for signed Social Relay posts")
    ap.add_argument("--media-dir", action="append", default=[], help="Optional local-only music/video directory (strictly 127.0.0.1)")
    ap.add_argument("--allow-local-test", action="store_true", help="Allow loopback URLs (for automated tests only)")
    ap.add_argument("--trust-proxy", action="store_true", help="Trust X-Real-IP / X-Forwarded-For for rate limiting behind Caddy/Nginx")
    ap.add_argument("--public-relay", action="store_true", help="Hard-disable local media endpoints even on loopback (recommended for public VPS)")
    ap.add_argument("--no-access-log", action="store_true", help="Suppress HTTP request logging completely")
    ap.add_argument("--outbound-proxy", default="", help="Optional outbound HTTP proxy URL for server-side fetches (or set FEED_PROXY)")
    ap.add_argument("--verbose-logs", action="store_true", help="Include IP/query details in stderr logs (off by default for GDPR)")
    ap.add_argument("--e2ee-ttl-days", type=int, default=int(os.environ.get("FEED_E2EE_TTL_DAYS", "14")), help="Auto-purge E2EE ciphertexts from relay after N days (0=disable, default 14)")
    ap.add_argument("--room-ttl-days", type=int, default=int(os.environ.get("FEED_ROOM_TTL_DAYS", "90")), help="Auto-purge untouched E2EE live rooms after N days (0=disable, default 90)")
    ap.add_argument("--vault-ttl-days", type=int, default=int(os.environ.get("FEED_VAULT_TTL_DAYS", "180")), help="Auto-purge untouched E2EE device vaults after N days (0=disable, default 180)")
    ap.add_argument("--admin-delete-post", default="", help="Local operator moderation: delete one social post by ID and exit")
    ap.add_argument("--admin-purge-pub", default="", help="Local operator moderation: purge all posts/vouches/profile for a pubId and exit")
    ap.add_argument("--public-origin", default=DEFAULT_PUBLIC_ORIGIN, help="Canonical public origin for SEO sitemaps & SSR pages (default FEED_PUBLIC_ORIGIN)")
    ap.add_argument("--admin-blacklist-add", default="", help="Add SEO blacklist rule as KIND:PATTERN[:REASON] (kind: domain|keyword|topic|sheet_id|pub_id) and exit")
    ap.add_argument("--admin-blacklist-remove", default="", help="Remove SEO blacklist rule as KIND:PATTERN and exit")
    ap.add_argument("--admin-blacklist-list", action="store_true", help="List all SEO blacklist rules and exit")
    ap.add_argument("--admin-seo-stats", action="store_true", help="Print anonymous 30-day SEO page/crawler hit stats and exit")
    ap.add_argument("--peer", action="append", default=[], help="Peer relay URL for signed Relay-to-Relay Peering (repeatable)")
    ap.add_argument("--peers", default=os.environ.get("FEED_PEERS", ""), help="Comma-separated peer relay URLs (or set FEED_PEERS)")
    ap.add_argument("--peer-sync-interval", type=float, default=float(os.environ.get("FEED_PEER_SYNC_INTERVAL", "60")), help="Periodic federation delta-sync interval in seconds (default 60)")
    args = ap.parse_args()

    store = SocialStore(
        Path(args.social_db),
        e2ee_ttl_days=args.e2ee_ttl_days,
        room_ttl_days=args.room_ttl_days,
        vault_ttl_days=args.vault_ttl_days,
    )
    seo_store = SeoIndexStore(Path(args.social_db), public_origin=args.public_origin)
    if args.admin_delete_post:
        n = store.admin_delete_post(args.admin_delete_post)
        print(json.dumps({"ok": True, "action": "admin_delete_post", "postId": args.admin_delete_post, "deleted": n}))
        return
    if args.admin_purge_pub:
        res = store.admin_purge_pub(args.admin_purge_pub)
        print(json.dumps({"ok": True, "action": "admin_purge_pub", "pubId": args.admin_purge_pub, **res}))
        return
    if args.admin_blacklist_add:
        parts = args.admin_blacklist_add.split(":", 2)
        if len(parts) < 2:
            raise SystemExit("Usage: --admin-blacklist-add KIND:PATTERN[:REASON]")
        res = seo_store.add_blacklist(parts[0], parts[1], parts[2] if len(parts) > 2 else "")
        print(json.dumps({"ok": True, "action": "admin_blacklist_add", **res}, ensure_ascii=False))
        return
    if args.admin_blacklist_remove:
        parts = args.admin_blacklist_remove.split(":", 1)
        if len(parts) < 2:
            raise SystemExit("Usage: --admin-blacklist-remove KIND:PATTERN")
        n = seo_store.remove_blacklist(parts[0], parts[1])
        print(json.dumps({"ok": True, "action": "admin_blacklist_remove", "removed": n}, ensure_ascii=False))
        return
    if args.admin_blacklist_list:
        print(json.dumps({"ok": True, "blacklist": seo_store.list_blacklist()}, ensure_ascii=False, indent=2))
        return
    if args.admin_seo_stats:
        print(json.dumps({"ok": True, **seo_store.get_stats(days=30, limit=40)}, ensure_ascii=False, indent=2))
        return

    public_relay = bool(args.public_relay or os.environ.get("FEED_PUBLIC_RELAY", "").strip() in ("1", "true", "yes"))
    no_access_log = bool(args.no_access_log or os.environ.get("FEED_NO_ACCESS_LOG", "").strip() in ("1", "true", "yes"))
    if args.outbound_proxy:
        OUTBOUND_PROXY_URL = args.outbound_proxy.strip()

    media_lib = get_default_local_media_library()
    if args.media_dir and not public_relay:
        try:
            media_lib.set_dirs(args.media_dir, persist=False)
        except Exception as exc:
            sys.stderr.write(f"[feed-server] Warnung --media-dir ignoriert: {exc}\n")
    peer_inputs = list(args.peer or [])
    if args.peers:
        peer_inputs.append(args.peers)
    fed_mgr = FederationManager(
        store,
        peers=peer_inputs,
        public_relay=public_relay,
        allow_local_test=args.allow_local_test,
        sync_interval_sec=args.peer_sync_interval,
    )
    handler_cls = type(
        "BoundFeedHandler",
        (FeedRequestHandler,),
        {
            "allow_local_test": args.allow_local_test,
            "trust_proxy": args.trust_proxy,
            "verbose_logs": args.verbose_logs,
            "public_relay": public_relay,
            "no_access_log": no_access_log,
            "social_store": store,
            "seo_store": seo_store,
            "public_origin": args.public_origin,
            "local_media_lib": media_lib,
            "federation_manager": fed_mgr,
        },
    )
    srv = HardenedFeedHTTPServer((args.host, args.port), handler_cls)
    fed_mgr.start()
    mode_lbl = "Public Relay" if public_relay else "Local Companion"
    peer_note = f" | Peering: {len(fed_mgr.peers)} Nachbar-Relay(s)" if fed_mgr.peers else ""
    print(f"Feed {mode_lbl} Server listening on http://{args.host}:{args.port}/{peer_note}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        fed_mgr.stop()
        srv.server_close()


if __name__ == "__main__":
    main()
