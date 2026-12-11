# Dein eigenes Feed in 3 Minuten — ganz ohne Vorkenntnisse

> **Du brauchst kein Informatik-Studium und keinen 10-Jahre-Linux-Vorsprung.**
> Feed ist absichtlich so gebaut, dass es **null externe Abhängigkeiten** braucht und sich mit drei ganz normalen Alltagsbildern bedienen lässt:

- **Heim-Regal (Vault):** Dein eigener Server zuhause. Dort liegen deine privaten Blätter, Fächer und Lesezeichen — Ende-zu-Ende verschlüsselt (`AES-256-GCM`).
- **Schlüsselkarte (QR-Code):** Ersetzt Passwort und Konto. Einmal scannen koppelt PC, Handy und Tablet direkt miteinander.
- **Briefkasten nach draußen (Social-Relay):** Komplett optional. Nur wenn du Beiträge mit Freunden außerhalb deines Heimnetzes teilen willst, trägst du unter **Kreis → Erweitert → Briefkasten nach draußen** ein öffentliches Relay ein (z. B. `https://feed.aethelburg.network`). Deine privaten Blätter bleiben trotzdem **immer** auf deinem eigenen Heim-Regal!

---

## Weg 1: Der einfachste Start auf deinem eigenen Rechner (0 Docker, 0 Installation)

Wenn Python 3.10+ schon auf deinem Rechner ist (auf Linux & macOS fast immer dabei):

```bash
./selfhost/feed-home.sh
```

Fertig! Öffne **`http://127.0.0.1:8092/`** im Browser.

### Handy & Tablet direkt mitverschlüsselt koppeln (per Tailscale HTTPS)
Browser erlauben Verschlüsselung (WebCrypto) und Offline-Modus auf fremden Geräten nur über `https://`. Wenn du die kostenlose [Tailscale](https://tailscale.com)-App auf PC und Handy installiert hast, reicht ein einziger Zusatzschalter:

```bash
./selfhost/feed-home.sh --tailscale
```

Das Script gibt dir sofort deine private `https://…ts.net:8093/`-Adresse aus (nur für deine eigenen Geräte erreichbar). Im Browser dann:
1. Oben rechts auf **`Kreis`** klicken → **`Gerät koppeln (QR)`**.
2. QR-Code mit Handy/Tablet scannen → alle Blätter, Fächer und Pins syncen live über dein eigenes Heimnetz.

---

## Weg 2: 1-Klick auf dem Mini-PC / Raspberry Pi (CasaOS / Docker)

### Mit Docker (1 Befehl)
```bash
docker compose up -d
```
Feed läuft sofort unter **`http://localhost:8092/`** und speichert deine Daten dauerhaft im Docker-Volume `feed_data`.

### Mit CasaOS / ZimaOS (grafischer App-Store)
1. In CasaOS auf **App Store → Custom Install → Import** klicken.
2. Die Datei [`selfhost/casaos-app.yml`](../selfhost/casaos-app.yml) auswählen → **Installieren**.
3. Fertig — kein Terminal nötig!

---

## Weg 3: Ein eigenes Nachbarschafts- oder Kollektiv-Relay starten (`--peers`)

Wenn du ein **öffentliches Relay** für deinen Freundeskreis, dein Kollektiv oder deine Stadt betreibst, kann es sich direkt mit anderen Feed-Relays (z. B. `https://feed.aethelburg.network`) in Sync halten und Beiträge gegenseitig weiterreichen:

### Per Docker Compose
```bash
FEED_PUBLIC_RELAY=1 FEED_PEERS=https://feed.aethelburg.network docker compose up -d
```

### Oder direkt mit Python
```bash
python3 feed_server.py \
  --host 127.0.0.1 --port 8092 \
  --public-relay --trust-proxy --no-access-log \
  --peers https://feed.aethelburg.network
```

*(Dahinter einfach Caddy oder Nginx für HTTPS — siehe [`SECURITY_DEPLOY.md`](../SECURITY_DEPLOY.md).)*

### Was dabei synchronisiert wird — und was NIEMALS dein Haus verlässt
| Datenart | Wird zwischen Nachbar-Relays geteilt? | Warum? |
|---|---|---|
| Öffentliche Beiträge & Profile | **Ja** (mit ECDSA-P256-Signaturprüfung) | Damit Freunde & Kollektive über verschiedene Relays hinweg sichtbar bleiben. |
| Reine Freunde-Umschläge (`FEED_E2EE_V1:`) | **Ja** (komplett verschlüsselter Chiffretext) | Damit gegenseitige Freunde sich über verschiedene Relays erreichen. |
| Gegenseitige Bürgschaften (Vouches) | **Ja** (signiert) | Damit der Vertrauens-Grad über Relays hinweg funktioniert. |
| **Privater Geräte-Vault (Blätter, Fächer, Notizen)** | **NIEMALS (0 %)** | Dein Heim-Regal gehört dir allein — es wird nie föderiert. |
| **Gesperrte Realnamen / private Fotos** | **NIEMALS (0 %)** | Beiträge mit Namens- oder Foto-Gate bleiben auf dem eigenen Relay. |
| **Private Live-Räume (`social_rooms`)** | **NIEMALS (0 %)** | Bleiben strikt auf dem Ausgangs-Relay. |

---

<details>
<summary><strong>Wie funktioniert das unter der Haube? (Optional zum Reinschauen)</strong></summary>

1. **Keine blinde Server-Vertrauenskette:** Jeder Beitrag, jedes Profil und jede Bürgschaft wird schon im Browser mit einem `ECDSA P-256`-Schlüssel signiert. Wenn Relay B einen Beitrag an Relay A weitergibt, prüft Relay A die Signatur komplett selbstständig neu — manipulierte Pakete werden sofort verworfen.
2. **Kein Endlos-Ping-Pong in Netzen (`A ↔ B ↔ C ↔ A`):** Jedes Relay vergibt eine kurze Instanz-ID (`X-Feed-Fed-Origin`), begrenzt Weiterleitungen auf maximal 2 Hops (`X-Feed-Fed-Hop`) und erkennt bereits bekannte Beiträge anhand ihrer kryptografischen ID sofort als Duplikat.
3. **Selbstheilung nach Offline-Pausen:** Neben dem sofortigen Push (`POST /api/social/federation/inbox`) holt jedes Relay im Hintergrund alle 60 Sekunden verpasste signierte Deltas per `GET /api/social/federation/since?since=…` nach.
4. **Souveräner Status-Check:** Unter `GET /api/social/federation/status` (und in `Kreis → Erweitert`) siehst du jederzeit, wie viele Nachbar-Relays verbunden sind und wann der letzte Sync geklappt hat.

</details>
