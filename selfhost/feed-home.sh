#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Substrate Feed — Freundlicher 1-Befehl-Starter fürs eigene Heim-Regal (0 pip, 0 Docker, 0 Root)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/substrate-feed"
DB_PATH="$DATA_DIR/feed_social.sqlite3"
PORT="${FEED_PORT:-8092}"
HOST="${FEED_HOST:-0.0.0.0}"
HTTPS_PORT="${FEED_HTTPS_PORT:-8093}"
ENABLE_TAILSCALE=0
PUBLIC_RELAY=0
PEERS="${FEED_PEERS:-}"

usage() {
  cat <<'EOF'
Substrate Feed — Dein eigenes Heim-Regal starten (ohne Vorkenntnisse)

Verwendung:
  ./selfhost/feed-home.sh [Optionen]

Optionen:
  --port PORT         Lokaler Port (Standard: 8092)
  --tailscale         Aktiviert automatisch Tailscale-HTTPS (Port 8093) für Handy/Tablet-Sync
  --peers URL[,URL]   Nachbar-Relays für signiertes Peering (z. B. https://feed.aethelburg.network)
  --public            Startet im öffentlichen Relay-Modus (--public-relay --no-access-log)
  -h, --help          Diese Hilfe anzeigen
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="${2:?Port fehlt}"; shift 2 ;;
    --tailscale) ENABLE_TAILSCALE=1; shift ;;
    --peers) PEERS="${2:?Peer-URL fehlt}"; shift 2 ;;
    --public) PUBLIC_RELAY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unbekannte Option: $1"; usage; exit 1 ;;
  esac
done

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 wurde nicht gefunden. Bitte installiere Python 3.10+ (z. B. über deinen App-Store oder python.org)."
  exit 1
fi

python3 -c 'import sys; assert sys.version_info >= (3, 10)' 2>/dev/null || {
  echo "Bitte nutze Python 3.10 oder neuer (gefunden: $(python3 --version))."
  exit 1
}

mkdir -p "$DATA_DIR"

LAN_IP=""
if command -v hostname >/dev/null 2>&1; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi

TS_DNS=""
if command -v tailscale >/dev/null 2>&1; then
  TS_DNS="$(tailscale status --json 2>/dev/null | python3 -c 'import sys,json; d=json.load(sys.stdin); print((d.get("Self",{}).get("DNSName") or "").rstrip("."))' 2>/dev/null || true)"
  if [[ "$ENABLE_TAILSCALE" -eq 1 && -n "$TS_DNS" ]]; then
    tailscale serve --bg --https="$HTTPS_PORT" "http://127.0.0.1:$PORT" >/dev/null 2>&1 || true
  fi
fi

echo ""
echo "============================================================"
echo "  SUBSTRATE FEED · DEIN EIGENES HEIM-REGAL"
echo "============================================================"
echo "  1. Auf diesem Rechner öffnen:  http://127.0.0.1:$PORT/"
if [[ -n "$TS_DNS" ]]; then
  if [[ "$ENABLE_TAILSCALE" -eq 1 ]]; then
    echo "  2. Handy / Tablet (HTTPS):     https://$TS_DNS:$HTTPS_PORT/"
  else
    echo "  2. Handy / Tablet per HTTPS:   ./selfhost/feed-home.sh --tailscale"
    echo "     (macht https://$TS_DNS:$HTTPS_PORT/ nur für deine Geräte auf)"
  fi
elif [[ -n "$LAN_IP" ]]; then
  echo "  2. Im WLAN erreichbar unter:   http://$LAN_IP:$PORT/"
  echo "     (Tipp: für Handy-Sync mit WebCrypto braucht der Browser HTTPS, z. B. via Tailscale)"
fi
echo "  3. Deine Datenbank liegt hier: $DB_PATH"
if [[ -n "$PEERS" ]]; then
  echo "  4. Nachbar-Relays (Peering):   $PEERS"
fi
echo ""
echo "  Im Browser: oben rechts auf 'Kreis' klicken -> 'Gerät koppeln (QR)'."
echo "  Beenden mit Strg+C."
echo "============================================================"
echo ""

ARGS=(--host "$HOST" --port "$PORT" --social-db "$DB_PATH" --trust-proxy)
if [[ "$PUBLIC_RELAY" -eq 1 ]]; then
  ARGS+=(--public-relay --no-access-log)
fi
if [[ -n "$PEERS" ]]; then
  ARGS+=(--peers "$PEERS")
fi

exec python3 "$REPO_DIR/feed_server.py" "${ARGS[@]}"
