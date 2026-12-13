// Node side: bytes -> chunk contracts (StateInit, address). Uses @ton/core.
import { beginCell, Cell, contractAddress, storeStateInit } from '@ton/core';
import fs from 'node:fs';
import crypto from 'node:crypto';

export const CELL_BYTES = 127;            // whole bytes per cell (bit price is 0 now; cells are what costs)
export const CHUNK_BYTES = 490 * CELL_BYTES; // 62,230 B: external message must stay under 65,535 B BOC
export const code = Cell.fromBoc(fs.readFileSync(new URL('../build/chunk.code.boc', import.meta.url)))[0];
export const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

export function bytesToTree(buf) {
  const n = Math.max(1, Math.ceil(buf.length / CELL_BYTES));
  const cells = new Array(n);
  for (let i = n - 1; i >= 0; i--) { // children first (heap order)
    const b = beginCell().storeBuffer(buf.subarray(i * CELL_BYTES, (i + 1) * CELL_BYTES));
    for (let k = 1; k <= 4 && 4 * i + k < n; k++) b.storeRef(cells[4 * i + k]);
    cells[i] = b.endCell();
  }
  return cells[0];
}

export function chunkInit(bytes) {
  const data = beginCell().storeBit(0).storeRef(bytesToTree(bytes)).endCell();
  const init = { code, data };
  return { init, address: contractAddress(0, init), bytes: bytes.length, sha256: sha256(bytes) };
}

// The external message that deploys a chunk (body empty). Its BOC must be <= 65,535 B.
export function deployExternal(c) {
  return beginCell().storeUint(0b10, 2).storeUint(0, 2).storeAddress(c.address).storeCoins(0)
    .storeBit(1).storeBit(1).storeRef(beginCell().store(storeStateInit(c.init)))
    .storeBit(0).endCell();
}

export function splitFile(name, buf) {
  const chunks = [];
  for (let o = 0; o < buf.length; o += CHUNK_BYTES) chunks.push(chunkInit(buf.subarray(o, o + CHUNK_BYTES)));
  return { name, bytes: buf.length, sha256: sha256(buf), chunks };
}

// files: [{name, buf}] -> { manifest chunk, all chunks, manifest json }
export function buildRelease(meta, files) {
  const split = files.map(f => splitFile(f.name, f.buf));
  const json = { ...meta, chunk_contract_code_hash: code.hash().toString('hex'),
    files: split.map(f => ({ name: f.name, bytes: f.bytes, sha256: f.sha256,
      chunks: f.chunks.map(c => ({ address: c.address.toString({ urlSafe: true, bounceable: true }), bytes: c.bytes, sha256: c.sha256 })) })) };
  const mbuf = Buffer.from(JSON.stringify(json));
  // shortcut: manifest must fit one chunk (~56 KB, ~800 chunk entries ≈ 45 MB of data); a bigger release needs a chunked manifest
  if (mbuf.length > CHUNK_BYTES) throw new Error('manifest too big for one chunk: ' + mbuf.length);
  const manifest = chunkInit(mbuf);
  return { manifest, json, chunks: [manifest, ...split.flatMap(f => f.chunks)] };
}
