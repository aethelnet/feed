# SPDX-License-Identifier: AGPL-3.0-only
# Substrate Feed — Zero-Dependency Self-Hosting & Federated Relay Container
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    XDG_DATA_HOME=/data \
    FEED_PORT=8092

WORKDIR /app

# Copy only runtime files (zero external pip packages required!)
COPY feed_server.py seo_engine.py index.html style.css seo.css seo-bridge.js manifest.webmanifest LICENSE ./
COPY app.js card-engine.js data.js i18n.js map-lens.js p2p.js personal-os.js qr.js sheet.js social.js sw.js ./
COPY icon.svg icon-180.png icon-192.png icon-512.png icon-maskable-512.png ./
COPY scripts ./scripts

RUN useradd -m -u 1000 feed \
    && mkdir -p /data \
    && chown -R feed:feed /app /data

USER feed

EXPOSE 8092
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD python3 -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"FEED_PORT\",\"8092\")}/api/health', timeout=3)" || exit 1

CMD ["sh", "-c", "exec python3 /app/feed_server.py --host 0.0.0.0 --port ${FEED_PORT:-8092} --social-db /data/feed_social.sqlite3 --trust-proxy"]
