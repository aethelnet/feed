"""End-to-end tests for Signed Relay-to-Relay Peering (--peers) and 1-Click Self-Hosting Kit."""
from __future__ import annotations

import base64
import hashlib
import http.client
import json
import os
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path

import feed_server as fs

ROOT = Path(__file__).resolve().parent.parent


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _make_kp(priv: int) -> tuple[int, str, str]:
    pt = fs._p256_mul(priv, (fs.P256_GX, fs.P256_GY))
    assert pt is not None
    pub = _b64u(b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big"))
    return priv, pub, fs.p256_pub_id(pub)


def _sign_p256(priv: int, msg: bytes, nonce: int) -> str:
    z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    pt = fs._p256_mul(nonce, (fs.P256_GX, fs.P256_GY))
    assert pt is not None
    r = pt[0] % fs.P256_N
    s = (pow(nonce, -1, fs.P256_N) * (z + r * priv)) % fs.P256_N
    return _b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))


def _make_v3_post(
    kp: tuple[int, str, str],
    *,
    title: str,
    body_text: str,
    body_html: str = "",
    author_name: str = "Alice",
    content_vis: str = "all",
    name_vis: str = "all",
    media_vis: str = "all",
    created_at: int | None = None,
    nonce: int = 0x5101,
) -> dict:
    priv, pub_key, _pub_id = kp
    ts = int(time.time()) if created_at is None else int(created_at)
    salt = "salt12345678"
    name_hash = fs.compute_social_name_hash(author_name, salt)
    html_text = "" if media_vis != "all" else body_html
    h_full = fs.compute_social_html_hash(body_html)
    h_text = fs.compute_social_html_hash(html_text)
    target = "https://example.org/fed-test"
    msg = fs.build_social_sign_payload_v3(
        kind="sheet",
        target_url=target,
        name_hash=name_hash,
        burner=False,
        name_visibility=name_vis,
        content_visibility=content_vis,
        media_visibility=media_vis,
        title=title,
        body_text=body_text,
        html_full_hash=h_full,
        html_text_hash=h_text,
        created_at=ts,
        pub_key=pub_key,
    )
    sig = _sign_p256(priv, msg, nonce)
    return {
        "kind": "sheet",
        "targetUrl": target,
        "authorName": author_name,
        "burner": False,
        "title": title,
        "bodyText": body_text,
        "bodyHtml": body_html,
        "bodyHtmlText": html_text,
        "tags": ["federation", "localfirst"],
        "createdAt": ts,
        "pubKey": pub_key,
        "sig": sig,
        "sigVersion": 3,
        "nameSalt": salt,
        "nameHash": name_hash,
        "nameVisibility": name_vis,
        "contentVisibility": content_vis,
        "mediaVisibility": media_vis,
        "htmlFullHash": h_full,
        "htmlTextHash": h_text,
    }


def _make_profile(kp: tuple[int, str, str], display_name: str, bio: str, nonce: int = 0x5201) -> dict:
    priv, pub_key, _ = kp
    ts = int(time.time())
    cb = fs.sanitize_card_back({})
    msg = fs.build_social_profile_payload(
        display_name=display_name,
        bio=bio,
        card_back=cb,
        grid_lock=True,
        show_locked_backs=True,
        layout={},
        updated_at=ts,
        pub_key=pub_key,
        enc_pub_key=pub_key,
    )
    sig = _sign_p256(priv, msg, nonce)
    return {
        "pubKey": pub_key,
        "encPubKey": pub_key,
        "displayName": display_name,
        "bio": bio,
        "cardBack": cb,
        "gridLock": True,
        "showLockedBacks": True,
        "layout": {},
        "updatedAt": ts,
        "sig": sig,
    }


def _make_vouch(kp: tuple[int, str, str], target_pub_id: str, weight: int = 2, nonce: int = 0x5301) -> dict:
    priv, pub_key, _ = kp
    ts = int(time.time())
    msg = fs.build_social_vouch_payload(
        target_pub_id=target_pub_id,
        weight=weight,
        target_name="Bob",
        created_at=ts,
        pub_key=pub_key,
    )
    sig = _sign_p256(priv, msg, nonce)
    return {
        "targetPubId": target_pub_id,
        "weight": weight,
        "targetName": "Bob",
        "createdAt": ts,
        "pubKey": pub_key,
        "sig": sig,
    }


def _http_json(port: int, method: str, path: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, dict]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    hdrs = {"Accept": "application/json"}
    raw = None
    if body is not None:
        raw = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    if headers:
        hdrs.update(headers)
    conn.request(method, path, body=raw, headers=hdrs)
    resp = conn.getresponse()
    data = resp.read().decode("utf-8", errors="replace")
    status = resp.status
    conn.close()
    try:
        parsed = json.loads(data) if data else {}
    except Exception:
        parsed = {"raw": data}
    return status, parsed


class _RelayHarness:
    def __init__(self, tmpdir: Path, name: str, *, public_relay: bool = True, peers: list[str] | None = None):
        self.store = fs.SocialStore(tmpdir / f"{name}.sqlite3")
        self.fed = fs.FederationManager(
            self.store,
            peers=peers or [],
            public_relay=public_relay,
            allow_local_test=True,
            sync_interval_sec=60.0,
        )
        handler_cls = type(
            f"TestFedHandler_{name}",
            (fs.FeedRequestHandler,),
            {
                "allow_local_test": True,
                "public_relay": public_relay,
                "no_access_log": True,
                "social_store": self.store,
                "federation_manager": self.fed,
            },
        )
        self.srv = fs.HardenedFeedHTTPServer(("127.0.0.1", 0), handler_cls)
        self.port = self.srv.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self._thread.start()

    def set_peers(self, peers: list[str]) -> None:
        self.fed.peers = fs.normalize_federation_peers(peers, allow_local_test=True)

    def close(self) -> None:
        self.fed.stop()
        self.srv.shutdown()
        self.srv.server_close()


class TestRelayFederationV219(unittest.TestCase):
    def test_three_relay_triangle_mesh_push_forward_dedup_and_delete(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            ra = _RelayHarness(tmp, "a", public_relay=True)
            rb = _RelayHarness(tmp, "b", public_relay=True)
            rc = _RelayHarness(tmp, "c", public_relay=True)
            try:
                # Cycle topology A -> B -> C -> A tests 2-hop forwarding AND loop termination!
                ra.set_peers([rb.base_url])
                rb.set_peers([rc.base_url])
                rc.set_peers([ra.base_url])

                alice = _make_kp(0xA11CE219000100020003000400050006)
                bob = _make_kp(0xB0B00219000100020003000400050006)

                post = _make_v3_post(
                    alice,
                    title="Hallo Föderiertes Netz",
                    body_text="Signierter Beitrag über 3 Relays.",
                    body_html="<p>Signierter Beitrag über 3 Relays.</p>",
                    nonce=0x6101,
                )
                prof = _make_profile(alice, "Alice Mesh", "Self-Hosted Node", nonce=0x6102)
                vouch = _make_vouch(alice, bob[2], weight=2, nonce=0x6103)

                st_p, res_p = _http_json(ra.port, "POST", "/api/social/post", post)
                self.assertEqual(st_p, 201, msg=res_p)
                post_id = res_p["post"]["id"]

                st_pr, _ = _http_json(ra.port, "POST", "/api/social/profile", prof)
                self.assertEqual(st_pr, 201)
                st_v, _ = _http_json(ra.port, "POST", "/api/social/vouch", vouch)
                self.assertEqual(st_v, 201)

                # Wait briefly for async pushes (post, profile & vouch) A -> B -> C (loop closes cleanly at C -> A via dedup!)
                deadline = time.time() + 4.0
                while time.time() < deadline:
                    _, fb = _http_json(rb.port, "GET", "/api/social/feed")
                    _, fc = _http_json(rc.port, "GET", "/api/social/feed")
                    wb = rb.store.compute_wot(alice[2])
                    wc = rc.store.compute_wot(alice[2])
                    if (
                        len(fb.get("posts", [])) == 1
                        and len(fc.get("posts", [])) == 1
                        and any(v["pubId"] == bob[2] for v in wb["myVouches"])
                        and any(v["pubId"] == bob[2] for v in wc["myVouches"])
                    ):
                        break
                    time.sleep(0.05)

                for relay in (ra, rb, rc):
                    _, feed = _http_json(relay.port, "GET", "/api/social/feed")
                    self.assertEqual(len(feed["posts"]), 1)
                    self.assertEqual(feed["posts"][0]["id"], post_id)
                    self.assertEqual(feed["posts"][0]["title"], "Hallo Föderiertes Netz")

                    space = relay.store.get_user_space(alice[2])
                    self.assertEqual(space["profile"]["displayName"], "Alice Mesh")
                    wot = relay.store.compute_wot(alice[2])
                    self.assertTrue(any(v["pubId"] == bob[2] for v in wot["myVouches"]))

                # Signed delete on A propagates across B and C!
                del_ts = int(time.time())
                del_msg = fs.build_social_delete_payload(post_id=post_id, created_at=del_ts, pub_key=alice[1])
                del_payload = {
                    "postId": post_id,
                    "createdAt": del_ts,
                    "pubKey": alice[1],
                    "sig": _sign_p256(alice[0], del_msg, 0x6109),
                }
                st_d, res_d = _http_json(ra.port, "POST", "/api/social/delete", del_payload)
                self.assertEqual(st_d, 200)
                self.assertTrue(res_d["deleted"])

                deadline = time.time() + 4.0
                while time.time() < deadline:
                    _, fb = _http_json(rb.port, "GET", "/api/social/feed")
                    _, fc = _http_json(rc.port, "GET", "/api/social/feed")
                    if len(fb.get("posts", [])) == 0 and len(fc.get("posts", [])) == 0:
                        break
                    time.sleep(0.08)

                for relay in (ra, rb, rc):
                    _, feed = _http_json(relay.port, "GET", "/api/social/feed")
                    self.assertEqual(len(feed["posts"]), 0)
            finally:
                ra.close()
                rb.close()
                rc.close()

    def test_offline_catchup_pull_and_strict_privacy_firewall(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            ra = _RelayHarness(tmp, "origin", public_relay=True)
            rb = _RelayHarness(tmp, "latecomer", public_relay=False)
            try:
                alice = _make_kp(0xA11CE219111122223333444455556666)
                now = int(time.time())

                # 1. Public post -> MUST federate
                p_pub = _make_v3_post(alice, title="Public Note", body_text="Open web note", nonce=0x6201)
                # 2. Pure client-side E2EE envelope -> MUST federate
                p_e2ee = _make_v3_post(
                    alice,
                    title="Encrypted Envelope",
                    body_text="FEED_E2EE_V1:iv123:ciphertext456",
                    body_html="",
                    content_vis="mutual",
                    name_vis="all",
                    media_vis="all",
                    nonce=0x6202,
                )
                # 3. Gated real-name post -> MUST NEVER federate!
                p_gated = _make_v3_post(
                    alice,
                    title="Gated Name Secret",
                    body_text="Real name hidden for friends",
                    content_vis="all",
                    name_vis="mutual",
                    media_vis="all",
                    nonce=0x6203,
                )
                for payload in (p_pub, p_e2ee, p_gated):
                    st, res = _http_json(ra.port, "POST", "/api/social/post", payload)
                    self.assertEqual(st, 201, msg=res)

                # 4. Private Device Vault on Relay A -> MUST NEVER federate!
                ct = "FEED_VAULT_V1:secretIv:secretSheetsCiphertext"
                ct_h = hashlib.sha256(ct.encode("utf-8")).hexdigest()
                v_msg = fs.build_social_vault_payload(rev=1, ciphertext_hash=ct_h, updated_at=now, pub_key=alice[1])
                ra.store.upsert_vault({
                    "rev": 1,
                    "ciphertext": ct,
                    "updatedAt": now,
                    "pubKey": alice[1],
                    "sig": _sign_p256(alice[0], v_msg, 0x6204),
                })

                # Now Relay B peers with Relay A and runs historical catch-up pull
                rb.set_peers([ra.base_url])
                results = rb.fed.pull_all_peers_once()
                self.assertEqual(len(results), 1)
                self.assertTrue(results[0]["ok"], msg=results[0])
                self.assertEqual(results[0]["acceptedPosts"], 2)

                # Verify ONLY public + E2EE landed on B; gated name & private vault NEVER leaked!
                _, feed_b = _http_json(rb.port, "GET", "/api/social/feed")
                titles_b = {p["title"] for p in feed_b["posts"]}
                self.assertIn("Public Note", titles_b)
                self.assertNotIn("Gated Name Secret", titles_b)
                self.assertIsNone(rb.store.get_vault(alice[2]))

                # Verify status endpoint reports healthy peer stats
                st_s, status_b = _http_json(rb.port, "GET", "/api/social/federation/status")
                self.assertEqual(st_s, 200)
                self.assertTrue(status_b["enabled"])
                self.assertEqual(status_b["peerCount"], 1)
                self.assertEqual(status_b["peers"][0]["ingestedPosts"], 2)
                self.assertEqual(status_b["peers"][0]["lastError"], "")
            finally:
                ra.close()
                rb.close()

    def test_forged_signature_rejected_and_private_home_node_guards(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            pub_relay = _RelayHarness(tmp, "pub", public_relay=True)
            priv_home = _RelayHarness(tmp, "home", public_relay=False, peers=[])
            try:
                alice = _make_kp(0xA11CE219AAAA0000BBBB0000CCCC0000)
                forged = _make_v3_post(alice, title="Legit", body_text="Legit body", nonce=0x6301)
                forged["bodyText"] = "TAMPERED BY EVIL RELAY"

                st, res = _http_json(pub_relay.port, "POST", "/api/social/federation/inbox", {"posts": [forged]})
                self.assertEqual(st, 200)
                self.assertEqual(res["accepted"], 0)
                self.assertEqual(res["rejected"], 1)
                _, feed = _http_json(pub_relay.port, "GET", "/api/social/feed")
                self.assertEqual(len(feed["posts"]), 0)

                # Pure private home node with 0 peers MUST refuse federation endpoints (403)
                st_since, _ = _http_json(priv_home.port, "GET", "/api/social/federation/since")
                st_inbox, _ = _http_json(priv_home.port, "POST", "/api/social/federation/inbox", {"posts": []})
                st_stat, stat = _http_json(priv_home.port, "GET", "/api/social/federation/status")
                self.assertEqual(st_since, 403)
                self.assertEqual(st_inbox, 403)
                self.assertEqual(st_stat, 200)
                self.assertFalse(stat["accepting"])

                # SSRF guard blocks loopback & cloud metadata in --peers when allow_local_test=False
                blocked = fs.normalize_federation_peers(
                    ["http://127.0.0.1:8092", "http://169.254.169.254/latest", "http://[::1]:8092"],
                    allow_local_test=False,
                )
                self.assertEqual(blocked, [])
            finally:
                pub_relay.close()
                priv_home.close()

    def test_selfhost_kit_artifacts_valid(self):
        for rel in (
            "Dockerfile",
            "docker-compose.yml",
            "selfhost/casaos-app.yml",
            "selfhost/feed-home.sh",
            "docs/SELF_HOSTING.md",
        ):
            p = ROOT / rel
            self.assertTrue(p.is_file(), msg=f"Missing selfhost artifact: {rel}")

        sh_path = ROOT / "selfhost/feed-home.sh"
        self.assertTrue(os.access(sh_path, os.X_OK), msg="feed-home.sh must be executable")
        res = subprocess.run(["bash", "-n", str(sh_path)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, msg=res.stderr)


if __name__ == "__main__":
    unittest.main()
