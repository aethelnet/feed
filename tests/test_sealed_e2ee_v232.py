import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent


class TestSealedE2eeV232(unittest.TestCase):
    def test_v2_sealed_recipients_chaff_unlinkability_aad_and_v1_compat(self):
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
  return win.FEED_SOCIAL;
}

(async () => {
  const alice = makePeer();
  const bob = makePeer();
  const charlie = makePeer();
  const idA = await alice.ensureIdentity();
  const idB = await bob.ensureIdentity();
  await charlie.ensureIdentity();

  const recips = { [idA.pubId]: idA.encPubKey, [idB.pubId]: idB.encPubKey };
  const env1 = await alice.encryptEnvelopeV1({ title: 'Geheim 1', bodyText: 'Treffpunkt', tags: ['privat'] }, recips, { preferP384: false });
  const env2 = await alice.encryptEnvelopeV1({ title: 'Geheim 2', bodyText: 'Zweiter', tags: ['privat'] }, recips, { preferP384: false });

  assert.ok(!env1.includes(idA.pubId), 'Alice pubId leaked');
  assert.ok(!env1.includes(idB.pubId), 'Bob pubId leaked');
  assert.ok(!env1.includes('Geheim'), 'Title leaked');
  assert.ok(!env1.includes('privat'), 'Tag leaked');

  const p1 = JSON.parse(env1.slice('FEED_E2EE_V1:'.length));
  const p2 = JSON.parse(env2.slice('FEED_E2EE_V1:'.length));
  assert.strictEqual(p1.v, 2);
  assert.strictEqual(p1.keys, undefined);
  assert.strictEqual(p1.slots.length, 4);
  for (const sl of p1.slots) {
    assert.strictEqual(sl.t.length, 11);
    assert.strictEqual(sl.wiv.length, 16);
    assert.strictEqual(sl.w.length, 64);
  }
  const tags1 = new Set(p1.slots.map(s => s.t));
  assert.strictEqual(p2.slots.filter(s => tags1.has(s.t)).length, 0);

  assert.strictEqual((await alice.decryptEnvelopeV1(env1)).payload.title, 'Geheim 1');
  assert.strictEqual((await bob.decryptEnvelopeV1(env1)).payload.bodyText, 'Treffpunkt');
  const decC = await charlie.decryptEnvelopeV1(env1);
  assert.strictEqual(decC.ok, false);
  assert.strictEqual(decC.locked, true);

  // Swapped slot ciphertext fails AAD tag binding
  const tampered = JSON.parse(JSON.stringify(p1));
  tampered.slots = tampered.slots.map((s, idx) => ({ ...s, w: p1.slots[(idx + 1) % 4].w }));
  assert.strictEqual((await bob.decryptEnvelopeV1('FEED_E2EE_V1:' + JSON.stringify(tampered))).ok, false);

  // Legacy v1 compatibility
  const cekRaw = crypto.webcrypto.getRandomValues(new Uint8Array(32));
  const cekKey = await crypto.webcrypto.subtle.importKey('raw', cekRaw, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.webcrypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, cekKey, new TextEncoder().encode(JSON.stringify({ title: 'Legacy V1' })));
  const ephem = await crypto.webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const b64u = u8 => Buffer.from(u8).toString('base64url');
  const peerPub = await crypto.webcrypto.subtle.importKey('raw', Buffer.from(idB.encPubKey, 'base64url'), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.webcrypto.subtle.deriveBits({ name: 'ECDH', public: peerPub }, ephem.privateKey, 256);
  const hkdf = await crypto.webcrypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const wk = await crypto.webcrypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: iv, info: new TextEncoder().encode(`feed-e2ee-v1:${idB.pubId}`) }, hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const wiv = crypto.webcrypto.getRandomValues(new Uint8Array(12));
  const w = await crypto.webcrypto.subtle.encrypt({ name: 'AES-GCM', iv: wiv }, wk, cekRaw);
  const legEnv = 'FEED_E2EE_V1:' + JSON.stringify({
    v: 1, ephem: b64u(new Uint8Array(await crypto.webcrypto.subtle.exportKey('raw', ephem.publicKey))),
    iv: b64u(iv), ct: b64u(new Uint8Array(ct)), keys: { [idB.pubId]: { wiv: b64u(wiv), w: b64u(new Uint8Array(w)) } }
  });
  assert.strictEqual((await bob.decryptEnvelopeV1(legEnv)).payload.title, 'Legacy V1');
})();
"""
        r = subprocess.run(["node", "-e", script], cwd=str(ROOT), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, f"STDERR:\n{r.stderr}\nSTDOUT:\n{r.stdout}")


if __name__ == "__main__":
    unittest.main()
