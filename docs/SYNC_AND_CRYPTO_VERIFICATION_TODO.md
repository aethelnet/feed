# Feed — Online/Offline Sync & Crypto Red-Team Audit Report (`v245`)

Durchgeführt & verifiziert: **27.12.2026** (rein isoliert gegen temporäre `feed_server.py`-Instanzen & Temp-SQLite, echte WebCrypto-Primitives in Node-Sandboxes + dauerhafte Regressionstests in `tests/test_signed_profile_redteam_v245.py`).

## Ergebnis-Übersicht (12/12 PASS nach `v245`-Härtung)

| # | Status | Bereich | Ergebnis (`v245`) |
|---|---|---|---|
| 1 | **PASS** | SQLite & Wire E2EE v3 Forensik | `0` Klartext-Lecks (Titel, Text, Tags, Geo) in SQLite/WAL; `v=3` (ECDH P-384 + HKDF-SHA-384 + AES-256-GCM), 4+ Chaff-gepaddete Sealed Slots, `0` `pubId`s im Envelope |
| 2 | **PASS** | Block-Padding (Längenverschleierung) | 10-Byte- & 1200-Byte-Nachricht liefern exakt gleiche Ciphertext-Länge (`2752` Base64-Zeichen) |
| 3 | **PASS** | AES-GCM & AAD Bit-Flip-Angriffe | Alle 5 Manipulationen (`ct`, `iv`, `slot.w`, `slot.wiv`, `slot.t` AAD) sauber abgewiesen |
| 4 | **PASS** | Freund-Entschlüsselung & Ex-Freund-Ausschluss | Freund entschlüsselt, Fremder geblockt, Ex-Freund nach Entfreunden sofort ausgeschlossen |
| 5 | **PASS** | Geräte-Vault Forensik, Auth & Tampering | `0` Klartext-Lecks, Unauth `401`, `X-Feed-Auth` streng auf Signierer begrenzt (fremder Account bekommt nie fremden Vault), Bit-Flip abgewiesen |
| 6 | **PASS** | Live-Raum (`#room=`) Forensik, Auth & AAD | `0` Klartext-Lecks, Unauth `403`, falscher Key / fremde `roomId` (`feed-room-v1:<roomId>` AAD) abgewiesen |
| 7 | **PASS** | Offline-Paket (`.feed.json`) & Blind-Kurier (`A → C → B`) | `deg1`-Klartext wird nicht exportiert; blinder Kurier kann E2EE nicht lesen; Freund B entschlüsselt nach Übergabe; manipulierte Signatur abgewiesen |
| **8** | **PASS (gefixt in `v245`)** | **Signed-Profile-Prüfung gegen Key-Substitution (Offline-Paket / P2P)** | `verifyProfileSignature(prof)` (`social.js`) prüft `sha256(pubKey)[:12] === pubId` + strikte ECDSA-P-256-Signatur (`v3`/`v2`/`v1` ohne Fall-Through) + Anti-Rollback; gefälschte Profile & aufgepfropfte `encPubKey384` werden hart abgelehnt |
| **9** | **PASS (gefixt in `v245`)** | **P2P Blind-Sync & Offline-Bundle `mediaVisibility`/`nameVisibility` Gate** | `p2p.js` (`isAllowedForBlindSync`) und `social.js` (`isAllowedForOfflineBundle`) blocken konsequent `mediaVisibility: "mutual"` und `nameVisibility: "mutual"` bei Klartext-Posts |
| 10 | **PASS*** | Sperrcode (`PBKDF2 210k`) & Notfall-Löschung (1 Sek.) | `0` Klartext-Lecks für Schlüssel, Kontakte, Spitznamen & P2P-Posts im `localStorage`; falscher Code abgewiesen; Panic Wipe hinterlässt `0` Social-Keys. *(\*Ehrlicher Hinweis: Sperrcode verschlüsselt Schlüssel/Kontakte/E2EE-Posts, aber nicht lokale Blatt-Entwürfe in `feed_sheets_v1`/IndexedDB — dafür ist 1-Sek.-Notfall-Löschung da.)* |
| 11 | **PASS** | Server-Signaturprüfung | Gefälschte Post-Signaturen mit `HTTP 400` abgelehnt |
| **12** | **PASS (gefixt in `v245`)** | **Beschlagnahmtes Relay: WoT-Key-Substitution (Live-MITM)** | `/api/social/wot` liefert `signedProfiles` mit ECDSA-Signatur; `fetchWotGraph()` akzeptiert `encPubKey`/`encPubKey384` ausschließlich nach lokaler ECDSA-Prüfung und verwirft manipulierte `signedProfiles` ebenso wie unsignierte `encKeys384`-Antworten |

## Geprüfte Download-Pakete (beide Formate)
- **Offline-Paket (`.feed.json`, `social.js` `exportOfflineBundle`):** Exportiert nur strikt öffentliche (`all/all/all`) oder clientseitig `FEED_E2EE_V1:`-verschlüsselte Posts; Peer-Profile werden beim Import ab `v245` streng per ECDSA verifiziert.
- **Raum-Paket (`.feed-space.json`, `app.js` `exportSpaceBundleJson`):** Überspringt standardmäßig private (`visibility === "local"`) und Grad-beschränkte Karten; `Freunde`-Karten werden per `encryptObjectForMutuals` (ECDH P-384 Sealed Recipients mit ECDSA-verifizierten Peer-Keys, fail-closed ohne Klartext-Fallback) gekapselt; `blobs`, `curatedCardIds`, `pinnedCardIds` und `placements` enthalten ausschließlich öffentliche `shareableIds`.

## Dauerhafte Absicherung (`v245`)
- [x] **Fix #8 (HIGH):** `verifyProfileSignature(prof)` + `async ingestP2PProfile()` + Anti-Rollback in `social.js` & `p2p.js`.
- [x] **Fix #12 (MEDIUM):** `signedProfiles` in `feed_server.py` `/api/social/wot` + strikte Client-Signaturprüfung in `fetchWotGraph()`.
- [x] **Fix #9 (MEDIUM):** Einheitliches `cVis === "all" && mVis ∈ {all,none} && nVis ∈ {all,none}` Gate in `p2p.js` und `social.js`.
- [x] **12/12 Red-Team PASS** + dauerhafter Regressionstest in `tests/test_signed_profile_redteam_v245.py` + `tests/test_sync_e2e_v197.py` grün.
