import base64
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import feed_server


ROOT = Path(__file__).resolve().parent.parent


class TestP384SealedE2eeV233(unittest.TestCase):
    def test_v3_pure_p384_mixed_fallback_pairing_lock_and_reseal(self):
        script = r"""
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

function makePeer() {
  const store = new Map();
  const win = {
    crypto: crypto.webcrypto,
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
      clear: () => store.clear(),
    },
    sessionStorage: { getItem: () => null, setItem(){}, removeItem(){}, clear(){} },
    location: { protocol: 'https:', origin: 'https://feed.aethelburg.network', hostname: 'feed.aethelburg.network', pathname: '/' },
    TextEncoder, TextDecoder, atob, btoa, Uint8Array, Uint32Array, ArrayBuffer,
    URL, URLSearchParams, console, setTimeout, clearTimeout,
    addEventListener(){}, removeEventListener(){},
  };
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);
  vm.runInContext(fs.readFileSync('social.js', 'utf8'), ctx, { filename: 'social.js' });
  return { S: win.FEED_SOCIAL, store };
}

(async () => {
  const alice = makePeer();
  const bob = makePeer();
  const daveLegacy = makePeer();
  const charlie = makePeer();
  const phone2 = makePeer();

  const idA = await alice.S.ensureIdentity();
  const idB = await bob.S.ensureIdentity();
  const idD = await daveLegacy.S.ensureIdentity();
  await charlie.S.ensureIdentity();

  assert.ok(idA.encPubKey384 && idA.encPubKey384.length >= 120, 'Alice has P-384 ECDH key');
  assert.ok(idB.encPubKey384 && idB.encPubKey384.length >= 120, 'Bob has P-384 ECDH key');

  // Register Bob's P-384 key on Alice (simulating WoT / profile-v3 / P2P friend handshake)
  alice.S.registerPeerEncKey(idB.pubId, idB.encPubKey);
  assert.strictEqual(alice.S.registerPeerEncKey384(idB.pubId, idB.encPubKey384), true);

  // 1) Pure v3 P-384 envelope (Alice + Bob both have P-384 -> ZERO P-256 ephem on wire!)
  const pureEnv = await alice.S.encryptEnvelopeV1(
    { title: 'Festung P-384', bodyText: 'Kein P-256 auf dem Draht', tags: ['p384'] },
    { [idA.pubId]: idA.encPubKey, [idB.pubId]: idB.encPubKey }
  );
  const pureEnv2 = await alice.S.encryptEnvelopeV1(
    { title: 'Festung P-384 #2', bodyText: 'Zweite Nachricht', tags: ['p384'] },
    { [idA.pubId]: idA.encPubKey, [idB.pubId]: idB.encPubKey }
  );
  assert.ok(!pureEnv.includes(idA.pubId) && !pureEnv.includes(idB.pubId), 'zero pubIds in v3');
  assert.ok(!pureEnv.includes('Festung'), 'zero plaintext in v3');

  const p1 = JSON.parse(pureEnv.slice('FEED_E2EE_V1:'.length));
  const p2 = JSON.parse(pureEnv2.slice('FEED_E2EE_V1:'.length));
  assert.strictEqual(p1.v, 3);
  assert.ok(p1.ephem384 && p1.ephem384.length >= 120, 'v3 carries 97-byte P-384 ephemeral key');
  assert.strictEqual(p1.ephem, undefined, 'pure P-384 envelope must NOT include P-256 ephem');
  assert.strictEqual(p1.keys, undefined);
  assert.strictEqual(p1.slots.length, 4);
  for (const sl of p1.slots) {
    assert.strictEqual(sl.t.length, 11);
    assert.strictEqual(sl.wiv.length, 16);
    assert.strictEqual(sl.w.length, 64);
  }
  const tags1 = new Set(p1.slots.map(s => s.t));
  assert.strictEqual(p2.slots.filter(s => tags1.has(s.t)).length, 0, 'unlinkable per-message tags');

  assert.strictEqual((await alice.S.decryptEnvelopeV1(pureEnv)).payload.title, 'Festung P-384');
  assert.strictEqual((await bob.S.decryptEnvelopeV1(pureEnv)).payload.bodyText, 'Kein P-256 auf dem Draht');
  const decC = await charlie.S.decryptEnvelopeV1(pureEnv);
  assert.strictEqual(decC.ok, false);
  assert.strictEqual(decC.locked, true);

  // Tampered slot fails P-384 AAD tag binding
  const tampered = JSON.parse(JSON.stringify(p1));
  tampered.slots = tampered.slots.map((s, idx) => ({ ...s, w: p1.slots[(idx + 1) % 4].w }));
  assert.strictEqual((await bob.S.decryptEnvelopeV1('FEED_E2EE_V1:' + JSON.stringify(tampered))).ok, false);

  // 2) Mixed v3 envelope: Bob (P-384) + Dave (legacy P-256 only, no P-384 registered on Alice)
  alice.S.registerPeerEncKey(idD.pubId, idD.encPubKey);
  const mixedEnv = await alice.S.encryptEnvelopeV1(
    { title: 'Gemischte Gruppe', bodyText: 'P-384 + P-256 Fallback' },
    { [idA.pubId]: idA.encPubKey, [idB.pubId]: idB.encPubKey, [idD.pubId]: idD.encPubKey }
  );
  const pm = JSON.parse(mixedEnv.slice('FEED_E2EE_V1:'.length));
  assert.strictEqual(pm.v, 3);
  assert.ok(pm.ephem384 && pm.ephem, 'mixed v3 includes both ephem384 and legacy P-256 ephem');
  assert.strictEqual(pm.slots.length, 4);
  assert.strictEqual((await bob.S.decryptEnvelopeV1(mixedEnv)).payload.title, 'Gemischte Gruppe');
  assert.strictEqual((await daveLegacy.S.decryptEnvelopeV1(mixedEnv)).payload.bodyText, 'P-384 + P-256 Fallback');
  assert.strictEqual((await charlie.S.decryptEnvelopeV1(mixedEnv)).ok, false);

  // 3) Device Pairing transfers P-384 private key -> phone2 decrypts pure v3 P-384 envelope!
  const pair = await alice.S.buildDevicePairLink();
  await phone2.S.applyDevicePairInput(pair.url);
  const idPhone2 = await phone2.S.ensureIdentity();
  assert.strictEqual(idPhone2.pubId, idA.pubId);
  assert.strictEqual(idPhone2.encPubKey384, idA.encPubKey384);
  assert.strictEqual((await phone2.S.decryptEnvelopeV1(pureEnv)).payload.title, 'Festung P-384');

  // 4) Device Passphrase Lock purges plaintext P-384 peer keys & restores them on unlock
  await alice.S.enableDevicePassphraseLock('sicheres-passwort-2026');
  assert.strictEqual(alice.store.get('feed_e2ee_peer_keys384_v1'), undefined);
  assert.strictEqual(alice.store.get('feed_e2ee_own_recips_v1'), undefined);
  alice.S.lockDeviceNow();
  assert.strictEqual(alice.S.getPeerEncKey384(idB.pubId), '');
  await alice.S.unlockDeviceWithPassphrase('sicheres-passwort-2026');
  assert.strictEqual(alice.S.getPeerEncKey384(idB.pubId), idB.encPubKey384);

  // 5) Build signed profile v3 & legacy v2 for server verification
  const profV3 = await alice.S.buildSignedLocalProfile({ displayName: 'Alice P384' });
  const profV2 = await alice.S.buildSignedLocalProfile({ displayName: 'Alice Legacy', legacyV2: true });
  console.log(JSON.stringify({ profV3, profV2, idA: { pubId: idA.pubId, encPubKey384: idA.encPubKey384 } }));
})();
"""
        r = subprocess.run(["node", "-e", script], cwd=str(ROOT), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, f"STDERR:\n{r.stderr}\nSTDOUT:\n{r.stdout}")
        data = json.loads(r.stdout.strip().splitlines()[-1])

        with tempfile.TemporaryDirectory() as td:
            store = feed_server.SocialStore(Path(td) / "social.sqlite3")
            # 1) Profile v3 with valid on-curve P-384 encPubKey384 succeeds
            saved_v3 = store.upsert_profile(data["profV3"])
            self.assertEqual(saved_v3["encPubKey384"], data["idA"]["encPubKey384"])
            space = store.get_user_space(data["idA"]["pubId"])
            self.assertEqual(space["profile"]["encPubKey384"], data["idA"]["encPubKey384"])
            wot = store.compute_wot(data["idA"]["pubId"])
            self.assertEqual(wot["encKeys384"].get(data["idA"]["pubId"]), data["idA"]["encPubKey384"])

            # 2) Corrupted / off-curve P-384 encPubKey384 is rejected
            bad = dict(data["profV3"])
            raw = bytearray(base64.urlsafe_b64decode(bad["encPubKey384"] + "==="))
            raw[-1] ^= 0x01
            bad["encPubKey384"] = base64.urlsafe_b64encode(bytes(raw)).decode("ascii").rstrip("=")
            with self.assertRaises(ValueError):
                store.upsert_profile(bad)

            # 3) Legacy profile v2 without encPubKey384 STILL works and preserves stored encPubKey384
            saved_v2 = store.upsert_profile(data["profV2"])
            self.assertEqual(saved_v2["displayName"], "Alice Legacy")
            space2 = store.get_user_space(data["idA"]["pubId"])
            self.assertEqual(space2["profile"]["encPubKey384"], data["idA"]["encPubKey384"])


if __name__ == "__main__":
    unittest.main()
