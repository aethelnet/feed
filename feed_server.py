#!/usr/bin/env python3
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
import hashlib
import html
import ipaddress
import json
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
USER_AGENT = "FeedLocalReader/0.1 (+local-first; https://github.com/aethelnet)"
MAX_FETCH_BYTES = 3_500_000
FETCH_TIMEOUT = 14


def make_cid(seed: str) -> str:
    h = hashlib.blake2b(seed.encode("utf-8", errors="ignore"), digest_size=4).hexdigest()
    return f"blake3:{h}"


def validate_public_http_url(raw_url: str, *, allow_local_test: bool = False) -> str:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("URL fehlt")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Nur gültige http:// oder https:// URLs erlaubt")
    host = parsed.hostname.strip().lower()
    if not allow_local_test:
        if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
            raise ValueError("Lokale/interne Hosts sind aus Sicherheitsgründen blockiert")
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
        except OSError as exc:
            raise ValueError(f"Host nicht auflösbar: {host}") from exc
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
                raise ValueError("Private/lokale IP-Adressen sind aus Sicherheitsgründen blockiert")
    return url


def fetch_url_bytes(url: str, *, allow_local_test: bool = False) -> tuple[bytes, str, str]:
    safe_url = validate_public_http_url(url, allow_local_test=allow_local_test)
    req = urllib.request.Request(
        safe_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.5",
            "Accept-Language": "de,en;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=FETCH_TIMEOUT) as resp:
        final_url = resp.geturl()
        validate_public_http_url(final_url, allow_local_test=allow_local_test)
        ctype = resp.headers.get("Content-Type", "")
        data = resp.read(MAX_FETCH_BYTES + 1)
        if len(data) > MAX_FETCH_BYTES:
            data = data[:MAX_FETCH_BYTES]
    return data, ctype, final_url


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


class ArticleDistiller(HTMLParser):
    """Lightweight stdlib HTML distiller stripping nav/ads/scripts into clean structured FeedCard blocks."""

    SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer", "aside", "form", "iframe", "template", "button"}
    VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
    BLOCK_TAGS = {"p", "h1", "h2", "h3", "blockquote", "pre", "li"}

    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.tag_depth = 0
        self.skip_until_depth: int | None = None
        self.in_title = False
        self.in_main = 0
        self.active_tag: str | None = None
        self.buf: list[str] = []
        self.page_title = ""
        self.meta: dict[str, str] = {}
        self.rss_links: list[dict[str, str]] = []
        self.blocks_main: list[dict] = []
        self.blocks_all: list[dict] = []
        self.images: list[str] = []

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
            return

        is_void = t in self.VOID_TAGS
        parent_depth = self.tag_depth
        if not is_void:
            self.tag_depth += 1

        if self.skip_until_depth is not None:
            return
        if t in self.SKIP_TAGS or re.search(r"\b(cookie|consent|banner|sidebar|advert|promo|newsletter|popup|modal|menu|navbar|breadcrumb)\b", cls_id):
            if not is_void:
                self.skip_until_depth = parent_depth
            return

        if t == "title":
            self.in_title = True
            return
        if t in ("article", "main") or re.search(r"\b(article|post-content|entry-content|story-body|prose)\b", cls_id):
            self.in_main += 1
        if t == "img":
            src = attr.get("src") or attr.get("data-src") or ""
            if src and not src.startswith("data:") and not re.search(r"(pixel|tracker|1x1|spacer|avatar|icon|logo)", src, re.I):
                full = urllib.parse.urljoin(self.base_url, src)
                if full not in self.images:
                    self.images.append(full)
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
        if t in ("article", "main") and self.in_main > 0:
            self.in_main -= 1
        if self.active_tag == t:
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
            elif t in ("h1", "h2", "h3") and len(text) >= 4:
                blk = {"type": "text", "text": f"**{text[:160]}**"}
            elif len(text) >= 28:
                blk = {"type": "text", "text": text[:1100]}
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
        elif self.active_tag is not None:
            self.buf.append(data)


def distill_html_to_card(html_text: str, url: str) -> dict:
    parser = ArticleDistiller(url)
    parser.feed(html_text)
    parsed_url = urllib.parse.urlparse(url)
    domain = (parsed_url.hostname or "web").replace("www.", "")
    title = clean_ws(
        parser.meta.get("og:title")
        or parser.meta.get("twitter:title")
        or parser.page_title
        or domain
    )[:140]
    author = clean_ws(
        parser.meta.get("author")
        or parser.meta.get("article:author")
        or parser.meta.get("og:site_name")
        or domain
    )[:42]
    desc = clean_ws(parser.meta.get("og:description") or parser.meta.get("description") or "")

    raw_blocks = parser.blocks_main if len(parser.blocks_main) >= 2 else parser.blocks_all
    blocks = raw_blocks[:10]
    if not blocks and desc:
        blocks = [{"type": "text", "text": desc}]
    if not blocks:
        blocks = [{"type": "text", "text": f"Entschlackter Web-Fund von {domain}."}]

    lead_text = next((b["text"] for b in blocks if b["type"] == "text" and not b["text"].startswith("**")), desc)
    body = clean_ws(re.sub(r"\*\*", "", lead_text or desc or title))[:260]
    tags_raw = [t.strip().lower() for t in re.split(r"[,;/#]+", parser.meta.get("keywords", "")) if t.strip()]
    tags = []
    for tg in tags_raw:
        slug = re.sub(r"[^a-z0-9äöüß-]+", "-", tg).strip("-")
        if 2 <= len(slug) <= 22 and slug not in tags:
            tags.append(slug)
    if not tags:
        host_tag = re.sub(r"[^a-z0-9]+", "", domain.split(".")[0])
        tags = [t for t in [host_tag, "web", "essay"] if t][:3]

    cid = make_cid(url + title)
    card_id = f"web-{cid.split(':')[1]}"
    wayback = f"https://web.archive.org/web/*/{url}"
    initials = "".join(w[0] for w in re.split(r"[\s.-]+", author) if w)[:2].upper() or "WB"

    return {
        "card": {
            "id": card_id,
            "cid": cid,
            "pool": "offen",
            "cluster": domain,
            "minutesAgo": 1,
            "author": author,
            "initials": initials,
            "meta": f"{domain} · entschlackt",
            "source": f"Web · {domain}",
            "color": "#3d6b7d",
            "visibility": "local",
            "isUserLocal": True,
            "title": title,
            "body": body,
            "blocks": blocks,
            "artifact": f"{domain} · {len(blocks)} Bausteine · {cid}",
            "tags": tags[:5],
            "calmFriendly": True,
            "outgoingLinks": [
                {
                    "id": f"lnk-{card_id}",
                    "label": f"Original-Artikel ({domain})",
                    "url": url,
                    "status": "ok",
                    "archiveFallback": wayback,
                }
            ],
            "depthFloors": {},
        },
        "discoveredFeeds": parser.rss_links[:4],
    }


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1].lower() if "}" in tag else tag.lower()


def _child_text(elem: ET.Element, *names: str) -> str:
    wanted = {n.lower() for n in names}
    for ch in elem:
        if _strip_ns(ch.tag) in wanted:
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
        feed_title = clean_ws(_child_text(channel, "title") or domain)[:46]
        items = [ch for ch in channel if _strip_ns(ch.tag) == "item"]
        if not items and rtag == "rdf":
            items = [ch for ch in root if _strip_ns(ch.tag) == "item"]
        for it in items[:max_items]:
            title = clean_ws(_child_text(it, "title") or "Ohne Titel")[:140]
            link = clean_ws(_child_text(it, "link") or feed_url)
            desc_raw = _child_text(it, "encoded", "description", "summary")
            desc_plain = strip_html_tags(desc_raw)
            author = clean_ws(_child_text(it, "creator", "author") or feed_title)[:38]
            pub = _child_text(it, "pubdate", "date", "updated")
            mins = _parse_minutes_ago(pub)
            cats = [clean_ws("".join(ch.itertext())).lower() for ch in it if _strip_ns(ch.tag) == "category"]
            tags = []
            for c in cats:
                slug = re.sub(r"[^a-z0-9äöüß-]+", "-", c).strip("-")
                if 2 <= len(slug) <= 22 and slug not in tags:
                    tags.append(slug)
            if not tags:
                tags = ["rss", re.sub(r"[^a-z0-9]+", "", domain.split(".")[0]) or "web"]
            # Check for audio enclosure (podcasts!)
            audio_url = ""
            for ch in it:
                if _strip_ns(ch.tag) == "enclosure" and "audio" in (ch.attrib.get("type", "").lower()):
                    audio_url = ch.attrib.get("url", "")
                    break
            paragraphs = [p.strip() for p in desc_plain.split("\n") if len(p.strip()) >= 16][:6]
            blocks = [{"type": "text", "text": p[:900]} for p in paragraphs] or [{"type": "text", "text": title}]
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
                "format": "audio" if audio_url else "text",
                "title": title,
                "body": (paragraphs[0] if paragraphs else title)[:240],
                "blocks": blocks,
                "artifact": f"RSS · {domain} · {cid}",
                "tags": tags[:5],
                "calmFriendly": True,
                "outgoingLinks": [
                    {
                        "id": f"lnk-{card_id}",
                        "label": f"{feed_title} · Original",
                        "url": link,
                        "status": "ok",
                        "archiveFallback": f"https://web.archive.org/web/*/{link}",
                    }
                ],
                "depthFloors": {},
            })
    elif rtag == "feed":
        feed_title = clean_ws(_child_text(root, "title") or domain)[:46]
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
            tags = []
            for ch in en:
                if _strip_ns(ch.tag) == "category":
                    term = (ch.attrib.get("term") or ch.attrib.get("label") or "").lower().strip()
                    slug = re.sub(r"[^a-z0-9äöüß-]+", "-", term).strip("-")
                    if 2 <= len(slug) <= 22 and slug not in tags:
                        tags.append(slug)
            if not tags:
                tags = ["rss", re.sub(r"[^a-z0-9]+", "", domain.split(".")[0]) or "web"]
            paragraphs = [p.strip() for p in desc_plain.split("\n") if len(p.strip()) >= 16][:6]
            blocks = [{"type": "text", "text": p[:900]} for p in paragraphs] or [{"type": "text", "text": title}]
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
                "format": "text",
                "title": title,
                "body": (paragraphs[0] if paragraphs else title)[:240],
                "blocks": blocks,
                "artifact": f"Atom · {domain} · {cid}",
                "tags": tags[:5],
                "calmFriendly": True,
                "outgoingLinks": [
                    {
                        "id": f"lnk-{card_id}",
                        "label": f"{feed_title} · Original",
                        "url": link,
                        "status": "ok",
                        "archiveFallback": f"https://web.archive.org/web/*/{link}",
                    }
                ],
                "depthFloors": {},
            })
    else:
        raise ValueError("Kein gültiges RSS- oder Atom-XML erkannt")

    return {"feedTitle": feed_title, "feedUrl": feed_url, "cards": cards}


def fetch_rss_with_autodiscovery(url: str, max_items: int = 12, *, allow_local_test: bool = False) -> dict:
    raw, ctype, final_url = fetch_url_bytes(url, allow_local_test=allow_local_test)
    text = decode_bytes(raw, ctype)
    # Try direct RSS/Atom XML parse first
    try:
        return parse_rss_or_atom(text, final_url, max_items=max_items)
    except Exception:
        # Auto-discover <link rel="alternate" type="application/rss+xml|atom+xml"> from HTML homepage!
        parser = ArticleDistiller(final_url)
        parser.feed(text)
        if not parser.rss_links:
            raise ValueError("Kein RSS- oder Atom-Feed unter dieser URL gefunden")
        feed_href = parser.rss_links[0]["url"]
        raw2, ctype2, final_feed_url = fetch_url_bytes(feed_href, allow_local_test=allow_local_test)
        return parse_rss_or_atom(decode_bytes(raw2, ctype2), final_feed_url, max_items=max_items)


class FeedRequestHandler(SimpleHTTPRequestHandler):
    allow_local_test = False

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def log_message(self, format: str, *args):
        sys.stderr.write(f"[feed-server] {self.address_string()} - {format % args}\n")

    def _send_json(self, payload: dict, status: int = 200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 500_000:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json({"ok": True, "mode": "local-companion", "version": "0.1"})
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        try:
            body = self._read_json_body()
            if parsed.path == "/api/rss/fetch":
                url = str(body.get("url") or "").strip()
                max_items = max(1, min(20, int(body.get("maxItems") or 10)))
                res = fetch_rss_with_autodiscovery(url, max_items=max_items, allow_local_test=self.allow_local_test)
                self._send_json({"ok": True, **res})
                return
            if parsed.path == "/api/web/distill":
                url = str(body.get("url") or "").strip()
                raw, ctype, final_url = fetch_url_bytes(url, allow_local_test=self.allow_local_test)
                res = distill_html_to_card(decode_bytes(raw, ctype), final_url)
                self._send_json({"ok": True, **res})
                return
            self._send_json({"ok": False, "error": "Unbekannter API-Endpunkt"}, status=HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
        except urllib.error.HTTPError as exc:
            self._send_json({"ok": False, "error": f"Quelle antwortete mit HTTP {exc.code}"}, status=HTTPStatus.BAD_GATEWAY)
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Abruf fehlgeschlagen: {exc}"}, status=HTTPStatus.BAD_GATEWAY)


def main():
    ap = argparse.ArgumentParser(description="Feed Local-First Companion Server")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8092)
    ap.add_argument("--allow-local-test", action="store_true", help="Allow loopback URLs (for automated tests only)")
    args = ap.parse_args()

    handler_cls = type("BoundFeedHandler", (FeedRequestHandler,), {"allow_local_test": args.allow_local_test})
    srv = ThreadingHTTPServer((args.host, args.port), handler_cls)
    print(f"Feed Local Server listening on http://{args.host}:{args.port}/", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
