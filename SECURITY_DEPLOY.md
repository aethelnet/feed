# Feed — Security Architecture & Production Deployment Guide

This guide covers running `feed_server.py` safely as a public relay / web app behind HTTPS (e.g. `feed.aethelburg.network`), as well as operator moderation and backups.

---

## 1. Built-in Security Guarantees (`v138`)

- **Local-First Browser Isolation:** User spaces, cards, notes, stacks, and private ECDSA P-256 identity keys live exclusively in the browser (`IndexedDB` + `localStorage`). The server never holds user passwords or session cookies.
- **Strict Content-Security-Policy (CSP):** `index.html` ships with `script-src 'self'` (zero `'unsafe-inline'`, zero `'unsafe-eval'`), `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy`. Even if untrusted HTML were ever injected, the browser engine blocks inline script execution.
- **Zero-Leak SSRF & Redirect Guard:** `validate_public_http_url` + `_SafePublicRedirectHandler` validate the initial URL **and every HTTP 301/302/307/308 redirect hop before opening a socket**, blocking loopback (`127.0.0.0/8`, `::1`), RFC1918 private nets, link-local / cloud metadata (`169.254.169.254`), CGNAT (`100.64.0.0/10`), IPv6-mapped IPv4 (`::ffff:127.0.0.1`), `.local`/`.internal` hostnames, embedded URL credentials, and non-HTTP schemes (`file://`, `gopher://`).
- **Static File Allowlist & Public-Relay Lock:** Only explicitly allowlisted frontend assets can be served (`resolve_allowed_static_path`); `.git/`, `feed_server.py`, `tests/`, and `.feed_social.sqlite3` always return `404`. Running with `--public-relay` (or `FEED_PUBLIC_RELAY=1`) hard-disables `/api/local-media/*` even on `127.0.0.1`.
- **Anti-Abuse & DoS Bounds:**
  - Cross-site hotlinking on `/api/proxy/image`, `/api/proxy/audio`, and `/api/video/subtitles` is blocked via `Sec-Fetch-Site` / `Origin` / `Referer` validation (`403`).
  - Bounded `HardenedFeedHTTPServer` (max `128` concurrent connections, `25s` socket timeout against Slowloris, `24` concurrent audio streams, `64 MB` file / `256 MB` live stream caps).
  - Token-bucket rate limits per IP (with `--trust-proxy` behind Caddy/Nginx), `413 Payload Too Large` on oversized JSON bodies (`128 KB` social/co-watch, `500 KB` API), Social SQLite quotas (`500` posts/key, `50,000` total posts, `400` vouches/key), and Co-Watch URL sanitization + peer caps.
- **GDPR-Minimal Logging:** By default, client IPs and query strings are never written to logs. Pass `--no-access-log` (or `FEED_NO_ACCESS_LOG=1`) to silence access logging completely.

---

## 2. Recommended Public Server Command

Always bind `feed_server.py` strictly to `127.0.0.1` behind a TLS-terminating reverse proxy (Caddy or Nginx):

```bash
python3 /opt/substrate-feed/feed_server.py \
  --host 127.0.0.1 \
  --port 8092 \
  --public-relay \
  --trust-proxy \
  --no-access-log \
  --social-db /var/lib/substrate-feed/social.sqlite3
```

Optional outbound proxy for server-side fetches (e.g. local Privoxy / HTTP egress proxy):

```bash
FEED_PROXY=http://127.0.0.1:8118 python3 /opt/substrate-feed/feed_server.py --public-relay --trust-proxy
```

---

## 3. Hardened `systemd` Service (`/etc/systemd/system/substrate-feed.service`)

```ini
[Unit]
Description=Feed Public Relay & PWA Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=feed
Group=feed
WorkingDirectory=/opt/substrate-feed
StateDirectory=substrate-feed
ExecStart=/usr/bin/python3 /opt/substrate-feed/feed_server.py \
  --host 127.0.0.1 \
  --port 8092 \
  --public-relay \
  --trust-proxy \
  --no-access-log \
  --social-db /var/lib/substrate-feed/social.sqlite3
Restart=on-failure
RestartSec=3

# OS-level sandboxing (defense in depth)
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/substrate-feed
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6
RestrictNamespaces=true
LockPersonality=true
MemoryMax=512M

[Install]
WantedBy=multi-user.target
```

---

## 4. Reverse Proxy with Automatic HTTPS (`Caddyfile`)

```caddyfile
feed.aethelburg.network {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        -Server
    }
    reverse_proxy 127.0.0.1:8092 {
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }
}
```

---

## 5. Operator Moderation & Daily SQLite Backup

Delete a single reported/illegal post locally on the server (never exposed over HTTP):

```bash
sudo -u feed python3 /opt/substrate-feed/feed_server.py \
  --social-db /var/lib/substrate-feed/social.sqlite3 \
  --admin-delete-post <POST_ID>
```

Purge all posts, vouches, and profile of an abusive `pubId`:

```bash
sudo -u feed python3 /opt/substrate-feed/feed_server.py \
  --social-db /var/lib/substrate-feed/social.sqlite3 \
  --admin-purge-pub <PUB_ID>
```

Safe online daily SQLite backup (cron / systemd timer):

```bash
sqlite3 /var/lib/substrate-feed/social.sqlite3 ".backup '/var/backups/substrate-feed/social-$(date +%F).sqlite3'"
```
