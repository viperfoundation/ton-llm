// Reassemble files from chunk contracts and verify SHA-256. Browser + Node, no deps.
import { accountDataToBytes } from './boc-lite.js';

const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
export const sha256hex = async u8 => hex(await crypto.subtle.digest('SHA-256', u8));

// Source: toncenter v2 HTTP API (no key needed at low rate). Returns the account data BOC.
export function toncenterSource(endpoint) {
  return async address => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(`${endpoint}/getAddressInformation?address=${encodeURIComponent(address)}`);
      const j = await r.json().catch(() => ({ ok: false, code: r.status }));
      // toncenter without a key allows ~1 request/s; it signals the limit by HTTP status or by code in the body
      if ((r.status === 429 || j.code === 429) && attempt < 20) { await new Promise(s => setTimeout(s, 1500)); continue; }
      if (!j.ok) throw new Error(`${address}: ${j.error || j.result || 'HTTP ' + r.status}`);
      if (j.result.state !== 'active') throw new Error(`${address}: account is ${j.result.state}`);
      return b64(j.result.data);
    }
  };
}

// Source: a snapshot {address: base64 data BOC} (exported from the local sandbox chain).
export const snapshotSource = snap => async address => {
  if (!snap[address]) throw new Error(`${address}: not in snapshot`);
  return b64(snap[address]);
};

export async function readChunk(getData, address, wantSha) {
  const bytes = accountDataToBytes(await getData(address));
  const got = await sha256hex(bytes);
  if (wantSha && got !== wantSha) throw new Error(`${address}: sha256 ${got} != ${wantSha}`);
  return bytes;
}

export async function readRelease(getData, manifestAddress, onProgress = () => {}) {
  const manifest = JSON.parse(new TextDecoder().decode(await readChunk(getData, manifestAddress)));
  const total = manifest.files.reduce((s, f) => s + f.chunks.length, 0);
  let done = 0; const files = {};
  for (const f of manifest.files) {
    const buf = new Uint8Array(f.bytes); let o = 0;
    for (const c of f.chunks) {
      const part = await readChunk(getData, c.address, c.sha256);
      buf.set(part, o); o += part.length;
      onProgress(++done, total, f.name);
    }
    const got = await sha256hex(buf);
    if (o !== f.bytes || got !== f.sha256) throw new Error(`${f.name}: sha256 ${got} != ${f.sha256}`);
    files[f.name] = buf;
  }
  return { manifest, files };
}
