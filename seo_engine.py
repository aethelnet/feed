#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Substrate Feed — Open-Index SSR, Sitemap, Atom Feed & Editorial Blacklist Engine (v250).

Zero external dependencies (pure Python 3 stdlib + SQLite).
- Renders indexable 200 OK semantic HTML5 pages for:
    * /l/<id>       (Live Blätter — decoded server-side with Article JSON-LD, OG tags & canonical)
    * /p/<post_id>  (Public signed social posts — strictly content_visibility='all' & non-E2EE)
    * /t/<slug>     (Curated + Trend Topic Hubs with editorial overview, cards, FAQs & cross-links)
    * /e/<slug>     (Individual indexable open-web cards/entries with rich schema.org markup)
    * /explore      (Master open-index hub linking all clusters, latest Blätter & entries)
- Generates dynamic /robots.txt, /sitemap.xml, /feed.xml (Atom 1.0) & optional IndexNow verification key.
- Enforces the operator's editorial blacklist (`seo_blacklist`): matching domains, keywords,
  topics, sheet IDs or pub IDs are stripped from sitemaps/hubs and served `X-Robots-Tag: noindex, nofollow, noarchive`.
"""

from __future__ import annotations

import base64
import contextlib
import datetime as dt
import hashlib
import html
import json
import os
import re
import secrets
import sqlite3
import time
import urllib.parse
from pathlib import Path
from typing import Any


DEFAULT_PUBLIC_ORIGIN = os.environ.get("FEED_PUBLIC_ORIGIN", "https://feed.aethelburg.network").rstrip("/")

CLUSTER_META: dict[str, dict[str, str]] = {
    "audio-dsp": {
        "title": "Audio, DSP, Synths & Linux Tools",
        "subtitle": "Open-source plugins, CLAP/VST3 synths, physical modeling, modular setups and sample instruments.",
    },
    "open-web": {
        "title": "Open Web, RSS, Local-First & Self-Hosting",
        "subtitle": "Independent feeds, smallweb search, local-first tools and self-hosted alternatives without lock-in.",
    },
    "culture-science": {
        "title": "Archives, Music, 90s Cyber, Design & Open Science",
        "subtitle": "Public-domain art, underground dub and tape archives, 90s anime, archive fashion and arXiv research.",
    },
    "society": {
        "title": "Society, Feminism, Care Economy & Media Criticism",
        "subtitle": "Primary texts, open-access research and historical archives beyond algorithmic ragebait.",
    },
    "trends": {
        "title": "Live Trends (Open Web Sources)",
        "subtitle": "Rising topics paired with independent sources, open archives and primary documents instead of SEO farms.",
    },
}


def slugify(raw: str, max_len: int = 72) -> str:
    """Create clean ASCII URL slug from DE/EN titles."""
    s = str(raw or "").strip().lower()
    repl = {"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "é": "e", "è": "e", "à": "a", "ñ": "n"}
    for k, v in repl.items():
        s = s.replace(k, v)
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    s = re.sub(r"-{2,}", "-", s)
    if len(s) > max_len:
        s = s[:max_len].rstrip("-")
    return s or "item"


def safe_http_url(raw: str) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    if re.match(r"^https?://", s, re.I):
        return s
    return ""


def _esc(raw: Any) -> str:
    return html.escape(str(raw or ""), quote=True)


def _iso_utc(ts: int | float) -> str:
    val = int(ts or 0)
    if val > 10_000_000_000:
        val = val // 1000
    if val <= 0:
        val = int(time.time())
    return dt.datetime.fromtimestamp(val, tz=dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _date_ymd(ts: int | float) -> str:
    return _iso_utc(ts)[:10]


def _trim_desc(raw: str, limit: int = 158) -> str:
    txt = re.sub(r"\s+", " ", str(raw or "")).strip()
    if len(txt) <= limit:
        return txt
    cut = txt[: limit - 1].rsplit(" ", 1)[0].rstrip(".,;:- ")
    return (cut or txt[: limit - 1]) + "..."


def _decode_b64u_json(token: str) -> dict | None:
    tok = str(token or "").strip()
    if tok.startswith("#sheet="):
        tok = tok[len("#sheet="):].strip()
    elif tok.startswith("sheet:"):
        tok = tok[len("sheet:"):].strip()
    if not tok:
        return None
    pad = "=" * ((4 - (len(tok) % 4)) % 4)
    try:
        raw = base64.urlsafe_b64decode((tok + pad).encode("ascii"))
        obj = json.loads(raw.decode("utf-8"))
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _render_inline_md(text: str) -> str:
    """Escape text safely and render lightweight inline Markdown (bold, code, https links)."""
    escaped = _esc(text)
    # Safe [label](https://...) links
    escaped = re.sub(
        r"\[([^\]]{1,140})\]\((https?://[^\s)]+)\)",
        lambda m: f'<a href="{m.group(2)}" rel="noopener nofollow">{m.group(1)}</a>',
        escaped,
    )
    escaped = re.sub(r"`([^`]{1,120})`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*\*([^*]{1,180})\*\*", r"<strong>\1</strong>", escaped)
    return escaped


def render_safe_markdown(md: str) -> str:
    """Convert plain/markdown body text into safe semantic HTML5 (100% escaped, zero raw HTML)."""
    lines = str(md or "").replace("\r\n", "\n").split("\n")
    out: list[str] = []
    para_buf: list[str] = []
    list_buf: list[str] = []

    def flush_para():
        if para_buf:
            joined = "<br />".join(_render_inline_md(x) for x in para_buf)
            out.append(f"<p>{joined}</p>")
            para_buf.clear()

    def flush_list():
        if list_buf:
            items = "".join(f"<li>{_render_inline_md(x)}</li>" for x in list_buf)
            out.append(f'<ul class="seo-list">{items}</ul>')
            list_buf.clear()

    for line in lines:
        s = line.strip()
        if not s:
            flush_para()
            flush_list()
            continue
        if s.startswith("### "):
            flush_para(); flush_list()
            out.append(f"<h3>{_render_inline_md(s[4:].strip())}</h3>")
        elif s.startswith("## "):
            flush_para(); flush_list()
            out.append(f"<h2>{_render_inline_md(s[3:].strip())}</h2>")
        elif s.startswith("# "):
            flush_para(); flush_list()
            out.append(f"<h2>{_render_inline_md(s[2:].strip())}</h2>")
        elif s.startswith("> "):
            flush_para(); flush_list()
            out.append(f'<aside class="seo-callout">{_render_inline_md(s[2:].strip())}</aside>')
        elif re.match(r"^[-*]\s+", s):
            flush_para()
            list_buf.append(re.sub(r"^[-*]\s+", "", s))
        else:
            flush_list()
            para_buf.append(s)
    flush_para()
    flush_list()
    return "\n".join(out)


def _extract_sheet_plain_text(node: Any, acc: list[str], urls: list[str], imgs: list[str], depth: int = 0) -> None:
    if not isinstance(node, dict) or depth > 6:
        return
    k = str(node.get("k") or "").lower()
    for field in ("x", "ti", "au", "ex", "nt", "c"):
        v = str(node.get(field) or "").strip()
        if v:
            acc.append(v)
    u = safe_http_url(node.get("u") or "")
    if u:
        urls.append(u)
        if k == "img":
            imgs.append(u)
    im = safe_http_url(node.get("img") or "")
    if im:
        imgs.append(im)
    if k == "l" and isinstance(node.get("i"), list):
        for it in node["i"]:
            if str(it or "").strip():
                acc.append(str(it).strip())
    if k == "row" and isinstance(node.get("c"), list):
        for child in node["c"]:
            _extract_sheet_plain_text(child, acc, urls, imgs, depth + 1)
    if k == "stk" and isinstance(node.get("i"), list):
        for child in node["i"]:
            _extract_sheet_plain_text(child, acc, urls, imgs, depth + 1)


def _render_sheet_node_html(node: Any, depth: int = 0) -> str:
    if not isinstance(node, dict) or depth > 6:
        return ""
    k = str(node.get("k") or "").lower()
    if k == "row" and isinstance(node.get("c"), list):
        cols = [_render_sheet_node_html(c, depth + 1) for c in node["c"]]
        cols = [c for c in cols if c]
        return f'<div class="seo-row">{"".join(f"<div>{c}</div>" for c in cols)}</div>' if cols else ""
    if k == "stk" and isinstance(node.get("i"), list):
        items = [_render_sheet_node_html(it, depth + 1) for it in node["i"]]
        return "\n".join(x for x in items if x)
    if k == "h":
        lvl = max(2, min(3, int(node.get("l") or 2) + 1))
        txt = str(node.get("x") or "").strip()
        return f"<h{lvl}>{_esc(txt)}</h{lvl}>" if txt else ""
    if k == "p":
        txt = str(node.get("x") or "").strip()
        return f"<p>{_esc(txt).replace(chr(10), '<br />')}</p>" if txt else ""
    if k == "c":
        txt = str(node.get("x") or "").strip()
        return f'<aside class="seo-callout">{_esc(txt).replace(chr(10), "<br />")}</aside>' if txt else ""
    if k == "l" and isinstance(node.get("i"), list):
        tag = "ol" if node.get("o") else "ul"
        items = "".join(f"<li>{_esc(str(it))}</li>" for it in node["i"] if str(it or "").strip())
        return f'<{tag} class="seo-list">{items}</{tag}>' if items else ""
    if k == "img":
        u = safe_http_url(node.get("u") or "")
        if not u:
            return ""
        cap = str(node.get("c") or "").strip()
        cap_html = f"<figcaption>{_esc(cap)}</figcaption>" if cap else ""
        return f'<figure class="seo-figure"><img src="{_esc(u)}" alt="{_esc(cap or "Image")}" loading="lazy" />{cap_html}</figure>'
    if k == "m":
        tex = str(node.get("x") or "").strip()
        return f'<pre class="seo-math">{_esc(tex)}</pre>' if tex else ""
    if k == "hr":
        return "<hr />"
    if k == "track":
        ti = str(node.get("ti") or "Audio Track").strip()
        au = str(node.get("au") or "").strip()
        u = safe_http_url(node.get("u") or "")
        nt = str(node.get("nt") or "").strip()
        link_html = f'<a class="seo-cta ghost" href="{_esc(u)}" rel="noopener nofollow">Listen / Source &rarr;</a>' if u else ""
        au_html = f'<div class="seo-quote-meta">{_esc(au)}</div>' if au else ""
        nt_html = f"<p>{_esc(nt)}</p>" if nt else ""
        return f'<div class="seo-track"><div><div class="seo-quote-title">{_esc(ti)}</div>{au_html}{nt_html}</div>{link_html}</div>'
    if k == "q":
        ti = str(node.get("ti") or "").strip()
        au = str(node.get("au") or "").strip()
        ex = str(node.get("ex") or "").strip()
        nt = str(node.get("nt") or "").strip()
        u = safe_http_url(node.get("u") or "")
        im = safe_http_url(node.get("img") or "")
        parts: list[str] = ['<div class="seo-quote">']
        if im:
            parts.append(f'<figure class="seo-figure"><img src="{_esc(im)}" alt="{_esc(ti or au or "Card")}" loading="lazy" /></figure>')
        if ti:
            if u:
                parts.append(f'<div class="seo-quote-title"><a href="{_esc(u)}" rel="noopener nofollow">{_esc(ti)}</a></div>')
            else:
                parts.append(f'<div class="seo-quote-title">{_esc(ti)}</div>')
        if au:
            parts.append(f'<div class="seo-quote-meta">{_esc(au)}</div>')
        if ex:
            parts.append(f"<blockquote>{_esc(ex)}</blockquote>")
        if nt:
            parts.append(f"<p>{_esc(nt)}</p>")
        if u and not ti:
            parts.append(f'<a href="{_esc(u)}" rel="noopener nofollow">{_esc(u)}</a>')
        parts.append("</div>")
        return "\n".join(parts)
    return ""


class SeoIndexStore:
    """SQLite-backed Open-Index SEO Store, Blacklist Manager & SSR Renderer."""

    def __init__(self, db_path: Path, *, public_origin: str = DEFAULT_PUBLIC_ORIGIN):
        self.db_path = Path(db_path)
        self.public_origin = str(public_origin or DEFAULT_PUBLIC_ORIGIN).rstrip("/")
        self._init_schema()

    @contextlib.contextmanager
    def _connect(self):
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seo_blacklist (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    kind TEXT NOT NULL,
                    pattern TEXT NOT NULL,
                    reason TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL,
                    UNIQUE(kind, pattern)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seo_topics (
                    slug TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    cluster TEXT NOT NULL DEFAULT 'open-web',
                    lang TEXT NOT NULL DEFAULT 'en',
                    description TEXT NOT NULL DEFAULT '',
                    editorial_md TEXT NOT NULL DEFAULT '',
                    faq_json TEXT NOT NULL DEFAULT '[]',
                    keywords_json TEXT NOT NULL DEFAULT '[]',
                    adapters_json TEXT NOT NULL DEFAULT '[]',
                    query TEXT NOT NULL DEFAULT '',
                    related_json TEXT NOT NULL DEFAULT '[]',
                    is_trend INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_seo_topics_cluster ON seo_topics(cluster, updated_at DESC)")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seo_entries (
                    slug TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    summary TEXT NOT NULL DEFAULT '',
                    source_url TEXT NOT NULL DEFAULT '',
                    source_domain TEXT NOT NULL DEFAULT '',
                    adapter TEXT NOT NULL DEFAULT '',
                    media_type TEXT NOT NULL DEFAULT 'article',
                    author TEXT NOT NULL DEFAULT '',
                    image_url TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    topic_slugs_json TEXT NOT NULL DEFAULT '[]',
                    published_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_seo_entries_upd ON seo_entries(updated_at DESC)")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seo_meta (
                    k TEXT PRIMARY KEY,
                    v TEXT NOT NULL
                )
                """
            )
            # Privacy-first anonymous hit counter (ZERO IPs, ZERO cookies, ZERO user-agents — only daily route totals!)
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seo_hits (
                    day TEXT NOT NULL,
                    path TEXT NOT NULL,
                    hits INTEGER NOT NULL DEFAULT 0,
                    bot_hits INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (day, path)
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_seo_hits_day ON seo_hits(day DESC)")
            # Ensure a persistent IndexNow verification key exists for instant Bing/DDG/Brave indexing
            env_key = re.sub(r"[^a-zA-Z0-9-]", "", os.environ.get("FEED_INDEXNOW_KEY", "").strip())[:64]
            if env_key and len(env_key) >= 16:
                conn.execute("INSERT OR REPLACE INTO seo_meta (k, v) VALUES ('indexnow_key', ?)", (env_key,))
            else:
                row = conn.execute("SELECT v FROM seo_meta WHERE k = 'indexnow_key'").fetchone()
                if not row:
                    conn.execute("INSERT OR IGNORE INTO seo_meta (k, v) VALUES ('indexnow_key', ?)", (secrets.token_hex(16),))

    def get_indexnow_key(self) -> str:
        with self._connect() as conn:
            row = conn.execute("SELECT v FROM seo_meta WHERE k = 'indexnow_key'").fetchone()
            return str(row["v"]) if row else ""

    def record_hit(self, path: str, *, is_bot: bool = False) -> None:
        """Record an anonymous daily page hit (stores zero IPs, cookies or personal data)."""
        clean_p = str(path or "/").split("?", 1)[0].rstrip("/") or "/"
        clean_p = clean_p[:120]
        day = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
        h_inc = 0 if is_bot else 1
        b_inc = 1 if is_bot else 0
        try:
            with self._connect() as conn:
                conn.execute(
                    """
                    INSERT INTO seo_hits (day, path, hits, bot_hits)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(day, path) DO UPDATE SET
                        hits = seo_hits.hits + excluded.hits,
                        bot_hits = seo_hits.bot_hits + excluded.bot_hits
                    """,
                    (day, clean_p, h_inc, b_inc),
                )
        except Exception:
            pass

    def get_stats(self, *, days: int = 30, limit: int = 40) -> dict:
        cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=max(1, int(days)))).strftime("%Y-%m-%d")
        with self._connect() as conn:
            tot = conn.execute(
                "SELECT COALESCE(SUM(hits), 0) AS h, COALESCE(SUM(bot_hits), 0) AS b FROM seo_hits WHERE day >= ?",
                (cutoff,),
            ).fetchone()
            top = conn.execute(
                """
                SELECT path, SUM(hits) AS hits, SUM(bot_hits) AS bot_hits, MAX(day) AS last_day
                FROM seo_hits
                WHERE day >= ?
                GROUP BY path
                ORDER BY (SUM(hits) + SUM(bot_hits)) DESC
                LIMIT ?
                """,
                (cutoff, int(limit)),
            ).fetchall()
            counts = {
                "topics": int(conn.execute("SELECT COUNT(*) FROM seo_topics").fetchone()[0]),
                "entries": int(conn.execute("SELECT COUNT(*) FROM seo_entries").fetchone()[0]),
                "blacklist": int(conn.execute("SELECT COUNT(*) FROM seo_blacklist").fetchone()[0]),
            }
            try:
                counts["live_sheets"] = int(conn.execute("SELECT COUNT(*) FROM live_sheets").fetchone()[0])
            except sqlite3.OperationalError:
                counts["live_sheets"] = 0
        return {
            "days": int(days),
            "human_hits": int(tot["h"] or 0),
            "bot_hits": int(tot["b"] or 0),
            "counts": counts,
            "top_pages": [dict(r) for r in top],
        }

    # ------------------------------------------------------------------
    # Editorial Blacklist (keeps unwanted domains/topics/keywords out of Google)
    # ------------------------------------------------------------------

    def add_blacklist(self, kind: str, pattern: str, reason: str = "") -> dict:
        k = str(kind or "").strip().lower()
        if k not in ("domain", "keyword", "topic", "sheet_id", "pub_id"):
            raise ValueError("Blacklist kind must be one of: domain, keyword, topic, sheet_id, pub_id")
        p = str(pattern or "").strip().lower()
        if k == "domain":
            p = re.sub(r"^https?://", "", p).split("/", 1)[0].lstrip(".")
        elif k == "topic":
            p = slugify(p)
        if not p:
            raise ValueError("Blacklist pattern cannot be empty")
        now_ts = int(time.time())
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO seo_blacklist (kind, pattern, reason, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(kind, pattern) DO UPDATE SET reason = excluded.reason
                """,
                (k, p, str(reason or "").strip()[:160], now_ts),
            )
        return {"kind": k, "pattern": p, "reason": str(reason or "").strip()[:160]}

    def remove_blacklist(self, kind: str, pattern: str) -> int:
        k = str(kind or "").strip().lower()
        p = str(pattern or "").strip().lower()
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM seo_blacklist WHERE kind = ? AND pattern = ?", (k, p))
            return int(cur.rowcount or 0)

    def list_blacklist(self) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT kind, pattern, reason, created_at FROM seo_blacklist ORDER BY kind, pattern"
            ).fetchall()
            return [dict(r) for r in rows]

    def is_blacklisted(
        self,
        *,
        text: str = "",
        urls: list[str] | None = None,
        topic_slug: str = "",
        sheet_id: str = "",
        pub_id: str = "",
        rules: list[dict] | None = None,
    ) -> tuple[bool, str]:
        bl = rules if rules is not None else self.list_blacklist()
        if not bl:
            return False, ""
        low_text = str(text or "").lower()
        low_topic = str(topic_slug or "").strip().lower()
        low_sheet = str(sheet_id or "").strip().lower()
        low_pub = str(pub_id or "").strip().lower()
        hosts: set[str] = set()
        for u in urls or []:
            try:
                h = (urllib.parse.urlparse(str(u)).hostname or "").lower().lstrip(".")
                if h:
                    hosts.add(h)
            except Exception:
                pass
        for r in bl:
            k = r["kind"]
            p = r["pattern"]
            if not p:
                continue
            if k == "sheet_id" and low_sheet and low_sheet == p:
                return True, f"sheet_id:{p}"
            if k == "pub_id" and low_pub and low_pub == p:
                return True, f"pub_id:{p}"
            if k == "topic" and low_topic and (low_topic == p or p in low_topic):
                return True, f"topic:{p}"
            if k == "domain":
                for h in hosts:
                    if h == p or h.endswith("." + p):
                        return True, f"domain:{p}"
            if k == "keyword" and low_text:
                if re.search(r"(?i)(?<!\w)" + re.escape(p) + r"(?!\w)", low_text):
                    return True, f"keyword:{p}"
        return False, ""

    # ------------------------------------------------------------------
    # Topics & Entries CRUD
    # ------------------------------------------------------------------

    def upsert_topic(self, topic: dict) -> dict:
        slug = slugify(topic.get("slug") or topic.get("title") or "")
        title = str(topic.get("title") or "").strip()[:140]
        if not slug or not title:
            raise ValueError("Topic requires slug and title")
        cluster = str(topic.get("cluster") or "open-web").strip().lower()
        if cluster not in CLUSTER_META:
            cluster = "open-web"
        lang = "de" if str(topic.get("lang") or "en").lower().startswith("de") else "en"
        desc = _trim_desc(topic.get("description") or title, 160)
        editorial = str(topic.get("editorial_md") or "").strip()[:12000]
        faq = topic.get("faq") if isinstance(topic.get("faq"), list) else []
        keywords = [str(k).strip()[:80] for k in (topic.get("keywords") or []) if str(k).strip()][:24]
        adapters = [str(a).strip()[:40] for a in (topic.get("adapters") or []) if str(a).strip()][:12]
        related = [slugify(r) for r in (topic.get("related") or []) if str(r).strip()][:12]
        query = str(topic.get("query") or title).strip()[:120]
        is_trend = 1 if topic.get("is_trend") else 0
        now_ts = int(time.time())
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO seo_topics (
                    slug, title, cluster, lang, description, editorial_md,
                    faq_json, keywords_json, adapters_json, query, related_json, is_trend, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(slug) DO UPDATE SET
                    title=excluded.title,
                    cluster=excluded.cluster,
                    lang=excluded.lang,
                    description=excluded.description,
                    editorial_md=excluded.editorial_md,
                    faq_json=excluded.faq_json,
                    keywords_json=excluded.keywords_json,
                    adapters_json=excluded.adapters_json,
                    query=excluded.query,
                    related_json=excluded.related_json,
                    is_trend=excluded.is_trend,
                    updated_at=excluded.updated_at
                """,
                (
                    slug, title, cluster, lang, desc, editorial,
                    json.dumps(faq, ensure_ascii=False),
                    json.dumps(keywords, ensure_ascii=False),
                    json.dumps(adapters, ensure_ascii=False),
                    query,
                    json.dumps(related, ensure_ascii=False),
                    is_trend,
                    now_ts,
                ),
            )
        return {"slug": slug, "title": title, "cluster": cluster, "updated_at": now_ts}

    def upsert_entry(self, entry: dict) -> dict | None:
        title = str(entry.get("title") or "").strip()[:180]
        if not title:
            return None
        source_url = safe_http_url(entry.get("source_url") or "")
        source_domain = ""
        if source_url:
            source_domain = (urllib.parse.urlparse(source_url).hostname or "").lower().removeprefix("www.")
        summary = _trim_desc(entry.get("summary") or "", 420)
        raw_slug = str(entry.get("slug") or "").strip()
        if raw_slug:
            slug = slugify(raw_slug, max_len=78)
        else:
            fp = hashlib.sha256(f"{title}\n{source_url}".encode("utf-8")).hexdigest()[:6]
            slug = f"{slugify(title, max_len=66)}-{fp}"

        tags = [slugify(t, 40) for t in (entry.get("tags") or []) if str(t).strip()][:12]
        topics = [slugify(t, 72) for t in (entry.get("topic_slugs") or []) if str(t).strip()][:10]
        # Merge existing topic_slugs so multi-topic entries accumulate cleanly
        now_ts = int(time.time())
        with self._connect() as conn:
            prev = conn.execute("SELECT topic_slugs_json, tags_json FROM seo_entries WHERE slug = ?", (slug,)).fetchone()
            if prev:
                try:
                    for t in json.loads(prev["topic_slugs_json"] or "[]"):
                        if t and t not in topics:
                            topics.append(t)
                except Exception:
                    pass
                try:
                    for t in json.loads(prev["tags_json"] or "[]"):
                        if t and t not in tags:
                            tags.append(t)
                except Exception:
                    pass
            conn.execute(
                """
                INSERT INTO seo_entries (
                    slug, title, summary, source_url, source_domain, adapter,
                    media_type, author, image_url, tags_json, topic_slugs_json, published_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(slug) DO UPDATE SET
                    title=excluded.title,
                    summary=CASE WHEN excluded.summary != '' THEN excluded.summary ELSE seo_entries.summary END,
                    source_url=CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE seo_entries.source_url END,
                    source_domain=CASE WHEN excluded.source_domain != '' THEN excluded.source_domain ELSE seo_entries.source_domain END,
                    adapter=CASE WHEN excluded.adapter != '' THEN excluded.adapter ELSE seo_entries.adapter END,
                    media_type=excluded.media_type,
                    author=CASE WHEN excluded.author != '' THEN excluded.author ELSE seo_entries.author END,
                    image_url=CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE seo_entries.image_url END,
                    tags_json=excluded.tags_json,
                    topic_slugs_json=excluded.topic_slugs_json,
                    updated_at=excluded.updated_at
                """,
                (
                    slug,
                    title,
                    summary,
                    source_url,
                    source_domain,
                    str(entry.get("adapter") or "").strip()[:32],
                    str(entry.get("media_type") or "article").strip()[:24],
                    str(entry.get("author") or "").strip()[:96],
                    safe_http_url(entry.get("image_url") or ""),
                    json.dumps(tags[:14], ensure_ascii=False),
                    json.dumps(topics[:12], ensure_ascii=False),
                    int(entry.get("published_at") or now_ts),
                    now_ts,
                ),
            )
        return {"slug": slug, "title": title}

    # ------------------------------------------------------------------
    # Data Fetchers (strictly respecting privacy & blacklist)
    # ------------------------------------------------------------------

    def _list_public_live_sheets(self, rules: list[dict]) -> list[dict]:
        out: list[dict] = []
        with self._connect() as conn:
            try:
                rows = conn.execute(
                    "SELECT sheet_id, token, title, updated_at FROM live_sheets ORDER BY updated_at DESC LIMIT 500"
                ).fetchall()
            except sqlite3.OperationalError:
                return out
        for r in rows:
            sid = str(r["sheet_id"])
            doc = _decode_b64u_json(str(r["token"] or "")) or {}
            title = str(r["title"] or doc.get("t") or f"Blatt {sid}").strip()
            tags = [str(t).strip() for t in (doc.get("tags") or []) if str(t).strip()]
            texts, urls, imgs = [title] + tags, [], []
            for blk in (doc.get("b") or []):
                _extract_sheet_plain_text(blk, texts, urls, imgs)
            full_text = " ".join(texts)
            blocked, _ = self.is_blacklisted(text=full_text, urls=urls, sheet_id=sid, rules=rules)
            if blocked:
                continue
            out.append(
                {
                    "id": sid,
                    "title": title,
                    "tags": tags,
                    "summary": _trim_desc(" ".join(texts[1 + len(tags):]) or title, 160),
                    "image": imgs[0] if imgs else "",
                    "updated_at": int(r["updated_at"] or 0),
                    "doc": doc,
                }
            )
        return out

    def _list_public_posts(self, rules: list[dict], limit: int = 300) -> list[dict]:
        out: list[dict] = []
        now_ts = int(time.time())
        with self._connect() as conn:
            try:
                rows = conn.execute(
                    """
                    SELECT id, kind, target_url, author_name, pub_id, burner, title,
                           body_text, tags_json, created_at, name_visibility, content_visibility
                    FROM social_posts
                    WHERE content_visibility = 'all'
                      AND (expires_at = 0 OR expires_at > ?)
                      AND body_text NOT LIKE 'FEED_E2EE_V1:%'
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (now_ts, int(limit)),
                ).fetchall()
            except sqlite3.OperationalError:
                return out
        for r in rows:
            pid = str(r["id"])
            title = str(r["title"] or "").strip()
            body = str(r["body_text"] or "").strip()
            if not title:
                first_line = next((ln.strip().lstrip("#> -") for ln in body.splitlines() if ln.strip()), "")
                title = first_line[:110] or f"Post {pid[:8]}"
            turl = safe_http_url(r["target_url"] or "")
            try:
                tags = [str(t).strip() for t in json.loads(r["tags_json"] or "[]") if str(t).strip()]
            except Exception:
                tags = []
            pub_id = str(r["pub_id"] or "")
            blocked, _ = self.is_blacklisted(
                text=f"{title}\n{body}\n{' '.join(tags)}",
                urls=[turl] if turl else [],
                pub_id=pub_id,
                rules=rules,
            )
            if blocked:
                continue
            author = str(r["author_name"] or "") if str(r["name_visibility"] or "all") == "all" and not int(r["burner"] or 0) else "Feed Member"
            out.append(
                {
                    "id": pid,
                    "kind": str(r["kind"] or "note"),
                    "title": title,
                    "body": body,
                    "summary": _trim_desc(re.sub(r"[#>*_`]+", " ", body) or title, 160),
                    "target_url": turl,
                    "author": author,
                    "pub_id": pub_id,
                    "tags": tags,
                    "created_at": int(r["created_at"] or 0),
                }
            )
        return out

    def _list_topics(self, rules: list[dict]) -> list[dict]:
        out: list[dict] = []
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM seo_topics ORDER BY is_trend ASC, updated_at DESC").fetchall()
        for r in rows:
            d = dict(r)
            blocked, _ = self.is_blacklisted(
                text=f"{d['title']} {d['description']} {d['keywords_json']}",
                topic_slug=d["slug"],
                rules=rules,
            )
            if blocked:
                continue
            for jf, dst in (("faq_json", "faq"), ("keywords_json", "keywords"), ("adapters_json", "adapters"), ("related_json", "related")):
                try:
                    d[dst] = json.loads(d.get(jf) or "[]")
                except Exception:
                    d[dst] = []
            out.append(d)
        return out

    def _list_entries(self, rules: list[dict], *, topic_slug: str = "", limit: int = 500) -> list[dict]:
        out: list[dict] = []
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM seo_entries ORDER BY updated_at DESC LIMIT ?", (int(limit),)).fetchall()
        for r in rows:
            d = dict(r)
            try:
                d["tags"] = json.loads(d.get("tags_json") or "[]")
                d["topic_slugs"] = json.loads(d.get("topic_slugs_json") or "[]")
            except Exception:
                d["tags"], d["topic_slugs"] = [], []
            if topic_slug and topic_slug not in d["topic_slugs"]:
                continue
            blocked, _ = self.is_blacklisted(
                text=f"{d['title']} {d['summary']} {' '.join(d['tags'])}",
                urls=[d["source_url"]] if d.get("source_url") else [],
                rules=rules,
            )
            if blocked:
                continue
            out.append(d)
        return out

    # ------------------------------------------------------------------
    # HTML Shell & JSON-LD Builder (Strict CSP, Zero Inline JS)
    # ------------------------------------------------------------------

    def _render_shell(
        self,
        *,
        title: str,
        description: str,
        canonical_path: str,
        body_html: str,
        lang: str = "en",
        og_type: str = "website",
        og_image: str = "",
        json_ld: list[dict] | None = None,
        noindex: bool = False,
        open_app_href: str = "/",
        open_app_label: str = "Open in 2D Feed",
        include_bridge_js: bool = False,
    ) -> bytes:
        canon = f"{self.public_origin}{canonical_path}"
        img = safe_http_url(og_image) or f"{self.public_origin}/icon-512.png"
        robots_meta = '<meta name="robots" content="noindex, nofollow, noarchive" />' if noindex else '<meta name="robots" content="index, follow, max-image-preview:large" />'
        ld_html = ""
        for obj in (json_ld or []):
            # Escape '</' inside JSON-LD so untrusted strings can never break out of <script>
            safe_json = json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")
            ld_html += f'\n  <script type="application/ld+json">{safe_json}</script>'
        bridge_tag = '\n  <script src="/seo-bridge.js" defer></script>' if include_bridge_js else ""
        page = f"""<!DOCTYPE html>
<html lang="{_esc(lang)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{_esc(title)}</title>
  <meta name="description" content="{_esc(_trim_desc(description, 160))}" />
  {robots_meta}
  <link rel="canonical" href="{_esc(canon)}" />
  <link rel="alternate" type="application/atom+xml" title="Feed Open Index" href="{_esc(self.public_origin)}/feed.xml" />
  <meta property="og:site_name" content="Feed · aethelburg.network" />
  <meta property="og:type" content="{_esc(og_type)}" />
  <meta property="og:title" content="{_esc(title)}" />
  <meta property="og:description" content="{_esc(_trim_desc(description, 160))}" />
  <meta property="og:url" content="{_esc(canon)}" />
  <meta property="og:image" content="{_esc(img)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{_esc(title)}" />
  <meta name="twitter:description" content="{_esc(_trim_desc(description, 160))}" />
  <meta name="twitter:image" content="{_esc(img)}" />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="stylesheet" href="/seo.css" />{bridge_tag}{ld_html}
</head>
<body>
  <header class="seo-topbar">
    <div class="seo-brand">
      <a href="/">Feed</a>
      <span style="color:var(--ink-dim);font-weight:400;">/</span>
      <a href="/explore" style="font-weight:500;color:var(--ink-mid);">Explore Index</a>
    </div>
    <nav class="seo-nav" aria-label="Primary">
      <a href="/explore">Topics</a>
      <a href="/feed.xml">RSS</a>
      <a class="seo-cta" href="{_esc(open_app_href)}">{_esc(open_app_label)} &rarr;</a>
    </nav>
  </header>
  <main class="seo-wrap">
    {body_html}
    <footer class="seo-footer">
      <div><strong>Feed</strong> (aethelburg.network) · Open-source 2D reader &amp; curated open-web index (AGPL-3.0).</div>
      <div><a href="/explore">All Topics</a> · <a href="/sitemap.xml">Sitemap</a> · <a href="/feed.xml">Atom Feed</a> · <a href="/">Launch 2D App</a></div>
    </footer>
  </main>
</body>
</html>
"""
        return page.encode("utf-8")

    # ------------------------------------------------------------------
    # Route Renderers -> return (status_code, content_type, body_bytes, extra_headers)
    # ------------------------------------------------------------------

    def render_robots_txt(self) -> tuple[int, str, bytes, dict[str, str]]:
        rules = self.list_blacklist()
        lines = [
            "User-agent: *",
            "Allow: /",
            "Allow: /explore",
            "Allow: /l/",
            "Allow: /p/",
            "Allow: /t/",
            "Allow: /e/",
            "Allow: /feed.xml",
            "Allow: /sitemap.xml",
            "Disallow: /api/",
            "Disallow: /s/",
            "Disallow: /?",
        ]
        for r in rules:
            if r["kind"] == "topic" and r["pattern"]:
                lines.append(f"Disallow: /t/{r['pattern']}")
            elif r["kind"] == "sheet_id" and r["pattern"]:
                lines.append(f"Disallow: /l/{r['pattern']}")
        lines.append(f"Sitemap: {self.public_origin}/sitemap.xml")
        return 200, "text/plain; charset=utf-8", ("\n".join(lines) + "\n").encode("utf-8"), {"Cache-Control": "public, max-age=600"}

    def render_sitemap_xml(self) -> tuple[int, str, bytes, dict[str, str]]:
        rules = self.list_blacklist()
        sheets = self._list_public_live_sheets(rules)
        posts = self._list_public_posts(rules)
        topics = self._list_topics(rules)
        entries = self._list_entries(rules)
        now_iso = _iso_utc(int(time.time()))

        urls: list[tuple[str, str, str, str]] = [
            (f"{self.public_origin}/", now_iso, "daily", "1.0"),
            (f"{self.public_origin}/explore", now_iso, "daily", "0.9"),
        ]
        for sh in sheets:
            urls.append((f"{self.public_origin}/l/{sh['id']}", _iso_utc(sh["updated_at"]), "weekly", "0.85"))
        for po in posts:
            urls.append((f"{self.public_origin}/p/{po['id']}", _iso_utc(po["created_at"]), "monthly", "0.75"))
        for tp in topics:
            freq = "daily" if tp.get("is_trend") else "weekly"
            urls.append((f"{self.public_origin}/t/{tp['slug']}", _iso_utc(tp["updated_at"]), freq, "0.85"))
        for en in entries:
            urls.append((f"{self.public_origin}/e/{en['slug']}", _iso_utc(en["updated_at"]), "weekly", "0.75"))

        parts = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
        for loc, lastmod, freq, prio in urls:
            parts.append(
                f"  <url><loc>{_esc(loc)}</loc><lastmod>{lastmod}</lastmod><changefreq>{freq}</changefreq><priority>{prio}</priority></url>"
            )
        parts.append("</urlset>\n")
        return 200, "application/xml; charset=utf-8", "\n".join(parts).encode("utf-8"), {"Cache-Control": "public, max-age=300"}

    def render_atom_feed(self) -> tuple[int, str, bytes, dict[str, str]]:
        rules = self.list_blacklist()
        items: list[tuple[int, str, str, str, str]] = []
        for sh in self._list_public_live_sheets(rules)[:25]:
            ts = int(sh["updated_at"] or 0)
            if ts > 10_000_000_000:
                ts //= 1000
            items.append((ts, sh["title"], f"{self.public_origin}/l/{sh['id']}", sh["summary"], "Feed Sheet"))
        for po in self._list_public_posts(rules, limit=25):
            items.append((int(po["created_at"] or 0), po["title"], f"{self.public_origin}/p/{po['id']}", po["summary"], po["author"]))
        for en in self._list_entries(rules, limit=30):
            items.append((int(en["updated_at"] or 0), en["title"], f"{self.public_origin}/e/{en['slug']}", en["summary"], en["author"] or en["source_domain"] or "Feed"))
        items.sort(key=lambda x: x[0], reverse=True)
        items = items[:50]
        upd = _iso_utc(items[0][0] if items else int(time.time()))
        parts = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<feed xmlns="http://www.w3.org/2005/Atom">',
            f"  <title>Feed Open Index ({_esc(self.public_origin)})</title>",
            f'  <id>{_esc(self.public_origin)}/feed.xml</id>',
            f'  <link href="{_esc(self.public_origin)}/feed.xml" rel="self" />',
            f'  <link href="{_esc(self.public_origin)}/explore" />',
            f"  <updated>{upd}</updated>",
        ]
        for ts, title, link, summary, author in items:
            parts.append("  <entry>")
            parts.append(f"    <title>{_esc(title)}</title>")
            parts.append(f"    <id>{_esc(link)}</id>")
            parts.append(f'    <link href="{_esc(link)}" />')
            parts.append(f"    <updated>{_iso_utc(ts)}</updated>")
            parts.append(f"    <author><name>{_esc(author)}</name></author>")
            parts.append(f"    <summary>{_esc(summary)}</summary>")
            parts.append("  </entry>")
        parts.append("</feed>\n")
        return 200, "application/atom+xml; charset=utf-8", "\n".join(parts).encode("utf-8"), {"Cache-Control": "public, max-age=300"}

    def render_live_sheet_page(self, raw_sheet_id: str) -> tuple[int, str, bytes, dict[str, str]]:
        sid = re.sub(r"[^a-f0-9]", "", str(raw_sheet_id or "").lower())
        if len(sid) < 8 or len(sid) > 24:
            return self._render_not_found("Blatt nicht gefunden", f"/l/{sid}")
        with self._connect() as conn:
            try:
                row = conn.execute(
                    "SELECT sheet_id, token, title, updated_at FROM live_sheets WHERE sheet_id = ?",
                    (sid,),
                ).fetchone()
            except sqlite3.OperationalError:
                row = None
        if not row:
            return self._render_not_found("Blatt nicht gefunden", f"/l/{sid}")

        doc = _decode_b64u_json(str(row["token"] or "")) or {}
        title = str(row["title"] or doc.get("t") or f"Blatt {sid}").strip()
        tags = [str(t).strip() for t in (doc.get("tags") or []) if str(t).strip()]
        blocks = doc.get("b") if isinstance(doc.get("b"), list) else []
        texts, urls, imgs = [title] + tags, [], []
        for blk in blocks:
            _extract_sheet_plain_text(blk, texts, urls, imgs)
        full_text = " ".join(texts)

        rules = self.list_blacklist()
        blocked, _ = self.is_blacklisted(text=full_text, urls=urls, sheet_id=sid, rules=rules)

        desc = _trim_desc(" ".join(texts[1 + len(tags):]) or title, 160)
        upd_ms = int(row["updated_at"] or 0)
        upd_iso = _iso_utc(upd_ms)

        # Render blocks safely
        rendered_blocks = "\n".join(_render_sheet_node_html(b) for b in blocks)
        topics = self._list_topics(rules)
        topic_by_slug = {t["slug"]: t for t in topics}
        tag_html_parts: list[str] = []
        for tg in tags:
            tslug = slugify(tg)
            href = f"/t/{tslug}" if tslug in topic_by_slug else "/explore"
            tag_html_parts.append(f'<a class="seo-tag" href="{_esc(href)}">#{_esc(tg)}</a>')
        tags_bar = f'<div class="seo-tags">{"".join(tag_html_parts)}</div>' if tag_html_parts else ""

        # Related topics mesh
        rel_topics: list[dict] = []
        low_tags = {slugify(t) for t in tags}
        for t in topics:
            t_kw = {slugify(k) for k in (t.get("keywords") or [])} | {t["slug"]}
            if (low_tags & t_kw) or any(tg in t["slug"] for tg in low_tags if len(tg) >= 3):
                rel_topics.append(t)
        if len(rel_topics) < 4:
            for t in topics:
                if t not in rel_topics:
                    rel_topics.append(t)
                if len(rel_topics) >= 4:
                    break
        rel_cards = "".join(
            f'<div class="seo-card"><div class="seo-card-badge">{_esc(t["cluster"])}</div>'
            f'<div class="seo-card-title"><a href="/t/{_esc(t["slug"])}">{_esc(t["title"])}</a></div>'
            f'<p class="seo-card-desc">{_esc(_trim_desc(t["description"], 120))}</p></div>'
            for t in rel_topics[:4]
        )

        body = f"""
        <div class="seo-crumb"><a href="/">Feed</a> <span>/</span> <a href="/explore">Index</a> <span>/</span> <span>Blatt</span></div>
        <article>
          <h1>{_esc(title)}</h1>
          <div class="seo-meta">
            <span>Published Sheet · /l/{_esc(sid)}</span>
            <time datetime="{upd_iso}">Updated {_date_ymd(upd_ms)}</time>
            <span>{len(blocks)} blocks</span>
          </div>
          {tags_bar}
          <div class="seo-actions">
            <a class="seo-cta" href="/?live-sheet={_esc(sid)}">Open Interactive Sheet in 2D Feed &rarr;</a>
            <a class="seo-cta ghost" href="/explore">Browse All Topics</a>
          </div>
          <div class="seo-editorial">{rendered_blocks}</div>
        </article>
        <h2>Related Topics on Feed</h2>
        <div class="seo-grid">{rel_cards}</div>
        """
        ld = [
            {
                "@context": "https://schema.org",
                "@type": "Article",
                "headline": title,
                "description": desc,
                "dateModified": upd_iso,
                "datePublished": upd_iso,
                "mainEntityOfPage": f"{self.public_origin}/l/{sid}",
                "keywords": ", ".join(tags),
                "publisher": {"@type": "Organization", "name": "Feed (aethelburg.network)", "url": self.public_origin},
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "Feed", "item": f"{self.public_origin}/"},
                    {"@type": "ListItem", "position": 2, "name": "Explore", "item": f"{self.public_origin}/explore"},
                    {"@type": "ListItem", "position": 3, "name": title, "item": f"{self.public_origin}/l/{sid}"},
                ],
            },
        ]
        html_bytes = self._render_shell(
            title=f"{title} | Feed",
            description=desc,
            canonical_path=f"/l/{sid}",
            body_html=body,
            lang="de" if any(w in full_text.lower() for w in (" und ", " für ", " oder ", " mit ")) else "en",
            og_type="article",
            og_image=imgs[0] if imgs else "",
            json_ld=ld,
            noindex=blocked,
            open_app_href=f"/?live-sheet={sid}",
            open_app_label="Open Live Sheet",
            include_bridge_js=True,
        )
        hdrs = {"Cache-Control": "public, max-age=120"}
        if blocked:
            hdrs["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        return 200, "text/html; charset=utf-8", html_bytes, hdrs

    def render_post_page(self, raw_post_id: str) -> tuple[int, str, bytes, dict[str, str]]:
        pid = re.sub(r"[^a-z0-9_-]", "", str(raw_post_id or "").lower())
        if len(pid) < 6 or len(pid) > 64:
            return self._render_not_found("Post not found", f"/p/{pid}")
        now_ts = int(time.time())
        with self._connect() as conn:
            try:
                row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (pid,)).fetchone()
            except sqlite3.OperationalError:
                row = None
        if not row:
            return self._render_not_found("Post not found", f"/p/{pid}")
        # Strictly refuse private, circle-only, expired or E2EE posts!
        body_text = str(row["body_text"] or "")
        if (
            str(row["content_visibility"] or "all") != "all"
            or body_text.startswith("FEED_E2EE_V1:")
            or (int(row["expires_at"] or 0) > 0 and int(row["expires_at"]) <= now_ts)
        ):
            return self._render_not_found("Post not public", f"/p/{pid}")

        title = str(row["title"] or "").strip()
        if not title:
            first_line = next((ln.strip().lstrip("#> -") for ln in body_text.splitlines() if ln.strip()), "")
            title = first_line[:110] or f"Post {pid[:8]}"
        turl = safe_http_url(row["target_url"] or "")
        try:
            tags = [str(t).strip() for t in json.loads(row["tags_json"] or "[]") if str(t).strip()]
        except Exception:
            tags = []
        pub_id = str(row["pub_id"] or "")
        rules = self.list_blacklist()
        blocked, _ = self.is_blacklisted(
            text=f"{title}\n{body_text}\n{' '.join(tags)}",
            urls=[turl] if turl else [],
            pub_id=pub_id,
            rules=rules,
        )
        author = (
            str(row["author_name"] or "Feed Member")
            if str(row["name_visibility"] or "all") == "all" and not int(row["burner"] or 0)
            else "Feed Member"
        )
        created_at = int(row["created_at"] or now_ts)
        desc = _trim_desc(re.sub(r"[#>*_`]+", " ", body_text) or title, 160)
        rendered = render_safe_markdown(body_text)
        src_btn = f'<a class="seo-cta ghost" href="{_esc(turl)}" rel="noopener nofollow">Primary Link &rarr;</a>' if turl else ""
        tags_bar = (
            '<div class="seo-tags">' + "".join(f'<a class="seo-tag" href="/explore">#{_esc(t)}</a>' for t in tags) + "</div>"
            if tags else ""
        )
        body = f"""
        <div class="seo-crumb"><a href="/">Feed</a> <span>/</span> <a href="/explore">Index</a> <span>/</span> <span>Post</span></div>
        <article>
          <h1>{_esc(title)}</h1>
          <div class="seo-meta">
            <span>By {_esc(author)}</span>
            <time datetime="{_iso_utc(created_at)}">{_date_ymd(created_at)}</time>
            <span>Signed P-256 · {_esc(row["kind"] or "note")}</span>
          </div>
          {tags_bar}
          <div class="seo-actions">
            <a class="seo-cta" href="/">Open Feed 2D App &rarr;</a>
            {src_btn}
          </div>
          <div class="seo-editorial">{rendered}</div>
        </article>
        """
        ld = [
            {
                "@context": "https://schema.org",
                "@type": "Article",
                "headline": title,
                "description": desc,
                "author": {"@type": "Person", "name": author},
                "datePublished": _iso_utc(created_at),
                "mainEntityOfPage": f"{self.public_origin}/p/{pid}",
            }
        ]
        html_bytes = self._render_shell(
            title=f"{title} | Feed",
            description=desc,
            canonical_path=f"/p/{pid}",
            body_html=body,
            og_type="article",
            json_ld=ld,
            noindex=blocked,
        )
        hdrs = {"Cache-Control": "public, max-age=180"}
        if blocked:
            hdrs["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        return 200, "text/html; charset=utf-8", html_bytes, hdrs

    def render_topic_page(self, raw_slug: str) -> tuple[int, str, bytes, dict[str, str]]:
        slug = slugify(raw_slug, max_len=72)
        rules = self.list_blacklist()
        blocked_slug, _ = self.is_blacklisted(topic_slug=slug, rules=rules)
        if blocked_slug:
            return self._render_not_found("Topic not indexed on this instance", f"/t/{slug}")
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM seo_topics WHERE slug = ?", (slug,)).fetchone()
        if not row:
            return self._render_not_found("Topic not found", f"/t/{slug}")
        topic = dict(row)
        blocked, _ = self.is_blacklisted(
            text=f"{topic['title']} {topic['description']} {topic['keywords_json']}",
            topic_slug=slug,
            rules=rules,
        )
        if blocked:
            return self._render_not_found("Topic not indexed on this instance", f"/t/{slug}")

        faq = json.loads(topic.get("faq_json") or "[]")
        keywords = json.loads(topic.get("keywords_json") or "[]")
        related_slugs = json.loads(topic.get("related_json") or "[]")
        cluster = topic.get("cluster") or "open-web"
        cluster_title = CLUSTER_META.get(cluster, {}).get("title", cluster)

        entries = self._list_entries(rules, topic_slug=slug, limit=80)
        sheets = self._list_public_live_sheets(rules)
        kw_tokens = {slugify(k) for k in keywords} | {slug}
        matching_sheets = [
            s for s in sheets
            if (set(slugify(t) for t in s["tags"]) & kw_tokens)
            or any(tok in slugify(s["title"]) for tok in slug.split("-") if len(tok) >= 4)
        ][:6]

        # Cards HTML
        entry_cards = "".join(
            f'<article class="seo-card">'
            f'<div class="seo-card-badge">{_esc(e["media_type"])} · {_esc(e["adapter"] or e["source_domain"] or "open-web")}</div>'
            f'<div class="seo-card-title"><a href="/e/{_esc(e["slug"])}">{_esc(e["title"])}</a></div>'
            f'<p class="seo-card-desc">{_esc(_trim_desc(e["summary"] or e["author"] or e["source_domain"], 145))}</p>'
            f'<div class="seo-card-foot"><span>{_esc(e["author"] or e["source_domain"] or "Open Web")}</span>'
            f'<a href="/e/{_esc(e["slug"])}">Details &rarr;</a></div>'
            f"</article>"
            for e in entries[:36]
        )
        sheets_html = ""
        if matching_sheets:
            sh_cards = "".join(
                f'<article class="seo-card">'
                f'<div class="seo-card-badge">LIVE SHEET</div>'
                f'<div class="seo-card-title"><a href="/l/{_esc(s["id"])}">{_esc(s["title"])}</a></div>'
                f'<p class="seo-card-desc">{_esc(_trim_desc(s["summary"], 135))}</p>'
                f'<div class="seo-card-foot"><span>Updated {_date_ymd(s["updated_at"])}</span><a href="/l/{_esc(s["id"])}">Read &rarr;</a></div>'
                f"</article>"
                for s in matching_sheets
            )
            sheets_html = f"<h2>Published Feed Sheets</h2><div class=\"seo-grid\">{sh_cards}</div>"

        faq_html = ""
        if faq:
            faq_items = "".join(
                f"<details open><summary>{_esc(item.get('q', ''))}</summary><p>{_esc(item.get('a', ''))}</p></details>"
                for item in faq if item.get("q") and item.get("a")
            )
            if faq_items:
                faq_html = f'<h2>Quick Reference &amp; FAQ</h2><section class="seo-faq">{faq_items}</section>'

        # Related topic hubs mesh
        all_topics = self._list_topics(rules)
        tmap = {t["slug"]: t for t in all_topics if t["slug"] != slug}
        rel_objs = [tmap[rs] for rs in related_slugs if rs in tmap]
        for t in all_topics:
            if t["slug"] != slug and t["cluster"] == cluster and t not in rel_objs:
                rel_objs.append(t)
            if len(rel_objs) >= 6:
                break
        rel_html = "".join(
            f'<a class="seo-tag" href="/t/{_esc(t["slug"])}">{_esc(t["title"])}</a>'
            for t in rel_objs[:6]
        )
        kw_html = "".join(f'<span class="seo-tag">#{_esc(k)}</span>' for k in keywords[:10])
        q_enc = urllib.parse.quote(topic.get("query") or topic["title"])

        body = f"""
        <div class="seo-crumb"><a href="/">Feed</a> <span>/</span> <a href="/explore">Explore</a> <span>/</span> <a href="/explore#{_esc(cluster)}">{_esc(cluster_title)}</a> <span>/</span> <span>{_esc(topic["title"])}</span></div>
        <h1>{_esc(topic["title"])}</h1>
        <div class="seo-meta">
          <span>Cluster: {_esc(cluster_title)}</span>
          <span>{len(entries)} indexed cards</span>
          <time datetime="{_iso_utc(topic['updated_at'])}">Updated {_date_ymd(topic['updated_at'])}</time>
        </div>
        <p class="seo-lead">{_esc(topic["description"])}</p>
        <div class="seo-actions">
          <a class="seo-cta" href="/?q={q_enc}">Explore Live in 2D Feed &rarr;</a>
          <a class="seo-cta ghost" href="/explore">All Topics</a>
        </div>
        <div class="seo-editorial">{render_safe_markdown(topic.get("editorial_md") or "")}</div>
        {sheets_html}
        <h2>Curated Open-Web Cards &amp; Resources ({len(entries)})</h2>
        <div class="seo-grid">{entry_cards or '<p class="seo-lead">Fresh cards are being indexed from open archives and independent sources.</p>'}</div>
        {faq_html}
        <h2>Related Topics</h2>
        <div class="seo-tags">{rel_html}</div>
        <div class="seo-tags">{kw_html}</div>
        """

        item_list = [
            {
                "@type": "ListItem",
                "position": idx + 1,
                "name": e["title"],
                "url": f"{self.public_origin}/e/{e['slug']}",
            }
            for idx, e in enumerate(entries[:20])
        ]
        ld: list[dict] = [
            {
                "@context": "https://schema.org",
                "@type": "CollectionPage",
                "name": topic["title"],
                "description": topic["description"],
                "url": f"{self.public_origin}/t/{slug}",
                "dateModified": _iso_utc(topic["updated_at"]),
                "mainEntity": {"@type": "ItemList", "numberOfItems": len(entries), "itemListElement": item_list},
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "Feed", "item": f"{self.public_origin}/"},
                    {"@type": "ListItem", "position": 2, "name": "Explore", "item": f"{self.public_origin}/explore"},
                    {"@type": "ListItem", "position": 3, "name": topic["title"], "item": f"{self.public_origin}/t/{slug}"},
                ],
            },
        ]
        if faq:
            ld.append(
                {
                    "@context": "https://schema.org",
                    "@type": "FAQPage",
                    "mainEntity": [
                        {
                            "@type": "Question",
                            "name": item["q"],
                            "acceptedAnswer": {"@type": "Answer", "text": item["a"]},
                        }
                        for item in faq if item.get("q") and item.get("a")
                    ],
                }
            )
        html_bytes = self._render_shell(
            title=f"{topic['title']} | Feed Open Index",
            description=topic["description"],
            canonical_path=f"/t/{slug}",
            body_html=body,
            lang=topic.get("lang") or "en",
            og_type="website",
            json_ld=ld,
            open_app_href=f"/?q={q_enc}",
            open_app_label="Open Topic in 2D Feed",
        )
        return 200, "text/html; charset=utf-8", html_bytes, {"Cache-Control": "public, max-age=300"}

    def render_entry_page(self, raw_slug: str) -> tuple[int, str, bytes, dict[str, str]]:
        slug = slugify(raw_slug, max_len=78)
        rules = self.list_blacklist()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM seo_entries WHERE slug = ?", (slug,)).fetchone()
        if not row:
            return self._render_not_found("Entry not found", f"/e/{slug}")
        e = dict(row)
        e["tags"] = json.loads(e.get("tags_json") or "[]")
        e["topic_slugs"] = json.loads(e.get("topic_slugs_json") or "[]")
        blocked, _ = self.is_blacklisted(
            text=f"{e['title']} {e['summary']} {' '.join(e['tags'])}",
            urls=[e["source_url"]] if e.get("source_url") else [],
            rules=rules,
        )
        if blocked:
            return self._render_not_found("Entry not indexed on this instance", f"/e/{slug}")

        all_topics = {t["slug"]: t for t in self._list_topics(rules)}
        topic_links = [all_topics[ts] for ts in e["topic_slugs"] if ts in all_topics]
        first_topic = topic_links[0] if topic_links else None

        # Related entries sharing the first topic
        related_entries: list[dict] = []
        if first_topic:
            related_entries = [x for x in self._list_entries(rules, topic_slug=first_topic["slug"], limit=12) if x["slug"] != slug][:6]

        img_html = (
            f'<figure class="seo-figure"><img src="{_esc(e["image_url"])}" alt="{_esc(e["title"])}" loading="lazy" /></figure>'
            if e.get("image_url") else ""
        )
        src_btn = (
            f'<a class="seo-cta" href="{_esc(e["source_url"])}" rel="noopener nofollow">Open Primary Source ({_esc(e["source_domain"] or "Web")}) &rarr;</a>'
            if e.get("source_url") else ""
        )
        q_enc = urllib.parse.quote(e["title"])
        t_pills = "".join(f'<a class="seo-tag" href="/t/{_esc(t["slug"])}">{_esc(t["title"])}</a>' for t in topic_links)
        tag_pills = "".join(f'<span class="seo-tag">#{_esc(tg)}</span>' for tg in e["tags"][:10])
        rel_cards = "".join(
            f'<article class="seo-card">'
            f'<div class="seo-card-badge">{_esc(r["media_type"])}</div>'
            f'<div class="seo-card-title"><a href="/e/{_esc(r["slug"])}">{_esc(r["title"])}</a></div>'
            f'<p class="seo-card-desc">{_esc(_trim_desc(r["summary"], 115))}</p></article>'
            for r in related_entries
        )

        crumb_mid = (
            f'<a href="/t/{_esc(first_topic["slug"])}">{_esc(first_topic["title"])}</a> <span>/</span> '
            if first_topic else ""
        )
        body = f"""
        <div class="seo-crumb"><a href="/">Feed</a> <span>/</span> <a href="/explore">Explore</a> <span>/</span> {crumb_mid}<span>Entry</span></div>
        <article>
          <div class="seo-card-badge" style="margin-bottom:6px;">{_esc(e["media_type"])} · {_esc(e["adapter"] or e["source_domain"] or "open-web")}</div>
          <h1>{_esc(e["title"])}</h1>
          <div class="seo-meta">
            <span>{_esc(e["author"] or e["source_domain"] or "Open Web")}</span>
            <time datetime="{_iso_utc(e['updated_at'])}">Indexed {_date_ymd(e['updated_at'])}</time>
          </div>
          {img_html}
          <p class="seo-lead">{_esc(e["summary"] or e["title"])}</p>
          <div class="seo-actions">
            {src_btn}
            <a class="seo-cta ghost" href="/?q={q_enc}">Find Related in 2D Feed &rarr;</a>
          </div>
          <div class="seo-tags">{t_pills}{tag_pills}</div>
        </article>
        {f'<h2>More in {_esc(first_topic["title"])}</h2><div class="seo-grid">{rel_cards}</div>' if rel_cards and first_topic else ''}
        """

        schema_type = {
            "software": "SoftwareApplication",
            "audio": "MusicRecording",
            "paper": "ScholarlyArticle",
            "book": "Book",
            "video": "VideoObject",
        }.get(e.get("media_type") or "", "CreativeWork")
        work_ld: dict[str, Any] = {
            "@context": "https://schema.org",
            "@type": schema_type,
            "name": e["title"],
            "description": _trim_desc(e["summary"] or e["title"], 220),
            "url": f"{self.public_origin}/e/{slug}",
            "dateModified": _iso_utc(e["updated_at"]),
        }
        if e.get("author"):
            work_ld["author"] = {"@type": "Person", "name": e["author"]}
        if e.get("source_url"):
            work_ld["sameAs"] = e["source_url"]
        if schema_type == "SoftwareApplication":
            work_ld["applicationCategory"] = "MultimediaApplication"
            work_ld["operatingSystem"] = "Linux, macOS, Windows"

        html_bytes = self._render_shell(
            title=f"{e['title']} — Feed",
            description=e["summary"] or e["title"],
            canonical_path=f"/e/{slug}",
            body_html=body,
            og_type="article",
            og_image=e.get("image_url") or "",
            json_ld=[work_ld],
            open_app_href=f"/?q={q_enc}",
            open_app_label="Open in 2D Feed",
        )
        return 200, "text/html; charset=utf-8", html_bytes, {"Cache-Control": "public, max-age=300"}

    def render_explore_page(self) -> tuple[int, str, bytes, dict[str, str]]:
        rules = self.list_blacklist()
        topics = self._list_topics(rules)
        sheets = self._list_public_live_sheets(rules)
        posts = self._list_public_posts(rules, limit=18)
        entries = self._list_entries(rules, limit=24)

        by_cluster: dict[str, list[dict]] = {k: [] for k in CLUSTER_META}
        for t in topics:
            by_cluster.setdefault(t["cluster"], []).append(t)

        sections: list[str] = []
        if sheets:
            sh_html = "".join(
                f'<article class="seo-card">'
                f'<div class="seo-card-badge">PUBLISHED BLATT</div>'
                f'<div class="seo-card-title"><a href="/l/{_esc(s["id"])}">{_esc(s["title"])}</a></div>'
                f'<p class="seo-card-desc">{_esc(_trim_desc(s["summary"], 130))}</p>'
                f'<div class="seo-card-foot"><span>{_date_ymd(s["updated_at"])}</span><a href="/l/{_esc(s["id"])}">Read &rarr;</a></div>'
                f"</article>"
                for s in sheets[:12]
            )
            sections.append(f'<h2>Published Sheets (Blätter)</h2><div class="seo-grid">{sh_html}</div>')

        for cid, meta in CLUSTER_META.items():
            tlist = by_cluster.get(cid) or []
            if not tlist:
                continue
            cards = "".join(
                f'<article class="seo-card">'
                f'<div class="seo-card-badge">{"TREND" if t.get("is_trend") else "TOPIC HUB"}</div>'
                f'<div class="seo-card-title"><a href="/t/{_esc(t["slug"])}">{_esc(t["title"])}</a></div>'
                f'<p class="seo-card-desc">{_esc(_trim_desc(t["description"], 130))}</p>'
                f'<div class="seo-card-foot"><span>{_esc(t["lang"].upper())}</span><a href="/t/{_esc(t["slug"])}">Open Hub &rarr;</a></div>'
                f"</article>"
                for t in tlist
            )
            sections.append(
                f'<section id="{_esc(cid)}"><h2>{_esc(meta["title"])}</h2>'
                f'<p class="seo-lead">{_esc(meta["subtitle"])}</p>'
                f'<div class="seo-grid">{cards}</div></section>'
            )

        if posts:
            p_html = "".join(
                f'<article class="seo-card">'
                f'<div class="seo-card-badge">PUBLIC POST</div>'
                f'<div class="seo-card-title"><a href="/p/{_esc(p["id"])}">{_esc(p["title"])}</a></div>'
                f'<p class="seo-card-desc">{_esc(_trim_desc(p["summary"], 125))}</p>'
                f'<div class="seo-card-foot"><span>{_esc(p["author"])}</span><a href="/p/{_esc(p["id"])}">Read &rarr;</a></div>'
                f"</article>"
                for p in posts[:12]
            )
            sections.append(f'<h2>Latest Public Notes &amp; Posts</h2><div class="seo-grid">{p_html}</div>')

        if entries:
            e_html = "".join(
                f'<article class="seo-card">'
                f'<div class="seo-card-badge">{_esc(e["media_type"])} · {_esc(e["adapter"] or "web")}</div>'
                f'<div class="seo-card-title"><a href="/e/{_esc(e["slug"])}">{_esc(e["title"])}</a></div>'
                f'<p class="seo-card-desc">{_esc(_trim_desc(e["summary"], 120))}</p>'
                f'<div class="seo-card-foot"><span>{_esc(e["source_domain"] or "open-web")}</span><a href="/e/{_esc(e["slug"])}">View &rarr;</a></div>'
                f"</article>"
                for e in entries[:12]
            )
            sections.append(f'<h2>Recently Indexed Open-Web Entries</h2><div class="seo-grid">{e_html}</div>')

        body = f"""
        <div class="seo-crumb"><a href="/">Feed</a> <span>/</span> <span>Explore Open Index</span></div>
        <h1>Feed Open Index: Curated Topics, Sheets &amp; Independent Web</h1>
        <p class="seo-lead">A fast, human-curated open-web directory built directly on Feed (aethelburg.network). Browse audio DSP tools, open-source Linux synths, RSS and smallweb readers, public archives, science papers and rising topics without algorithmic clutter or paywalls.</p>
        <div class="seo-meta">
          <span>{len(topics)} Topic Hubs</span>
          <span>{len(sheets)} Published Sheets</span>
          <span>{len(posts)} Public Posts</span>
          <span>{len(entries)}+ Indexed Entries</span>
        </div>
        <div class="seo-actions">
          <a class="seo-cta" href="/">Launch Interactive 2D Feed App &rarr;</a>
          <a class="seo-cta ghost" href="/feed.xml">Subscribe via Atom RSS</a>
        </div>
        {"".join(sections)}
        """
        ld = [
            {
                "@context": "https://schema.org",
                "@type": "WebSite",
                "name": "Feed · aethelburg.network",
                "url": self.public_origin,
                "potentialAction": {
                    "@type": "SearchAction",
                    "target": f"{self.public_origin}/?q={{search_term_string}}",
                    "query-input": "required name=search_term_string",
                },
            }
        ]
        html_bytes = self._render_shell(
            title="Feed Open Index | Audio DSP, Open Web, RSS, Archives & Curated Topics",
            description="Browse curated open-web topic hubs, published sheets, free Linux audio plugins, RSS readers, archives and science papers on Feed.",
            canonical_path="/explore",
            body_html=body,
            json_ld=ld,
        )
        return 200, "text/html; charset=utf-8", html_bytes, {"Cache-Control": "public, max-age=180"}

    def _render_not_found(self, msg: str, path: str) -> tuple[int, str, bytes, dict[str, str]]:
        body = f"""
        <h1>{_esc(msg)}</h1>
        <p class="seo-lead">This page is either private, removed, or excluded from indexing on this Feed instance.</p>
        <div class="seo-actions">
          <a class="seo-cta" href="/explore">Browse Open Index &rarr;</a>
          <a class="seo-cta ghost" href="/">Open 2D Feed</a>
        </div>
        """
        html_bytes = self._render_shell(
            title=f"{msg} — Feed",
            description=msg,
            canonical_path=path or "/explore",
            body_html=body,
            noindex=True,
        )
        return 404, "text/html; charset=utf-8", html_bytes, {"X-Robots-Tag": "noindex, nofollow, noarchive", "Cache-Control": "no-cache"}
