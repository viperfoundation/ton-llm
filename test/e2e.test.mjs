// chunk -> deploy on a local chain (sandbox with LIVE mainnet config) -> read back -> sha256 -> inference
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Blockchain } from '@ton/sandbox';
import { Cell, toNano, beginCell } from '@ton/core';
import { buildRelease, deployExternal, bytesToTree, CHUNK_BYTES } from '../src/pack.mjs';
import { readRelease, snapshotSource } from '../src/reader.js';
import { treeToBytes, parseBoc } from '../src/boc-lite.js';
import { loadModel, loadTokenizer, generate } from '../src/llama2.js';

const files = [
  { name: 'stories260K.bin', buf: fs.readFileSync('model/stories260K.bin') },
  { name: 'tok512.bin', buf: fs.readFileSync('model/tok512.bin') },
];

test('tree pack/unpack round trip, edge sizes', () => {
  for (const n of [0, 1, 126, 127, 128, 127 * 5 + 3, CHUNK_BYTES]) {
    const buf = Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255));
    const back = treeToBytes(parseBoc(bytesToTree(buf).toBoc())[0]);
    assert.deepEqual(Buffer.from(back), buf, `n=${n}`);
  }
});

test('deploy to local chain with live config, read back byte-identical, run inference', async () => {
  const chain = await Blockchain.create({ config: Cell.fromBoc(fs.readFileSync('build/mainnet-config.boc'))[0] });
  const funder = await chain.treasury('funder');
  const rel = buildRelease({ name: 'stories260K on TON', format: 'llama2.c fp32' }, files);
  const RENT_PREPAY = toNano('0.05'); // demo only; see costs.mjs for real years-of-rent math
  let fees = 0n, maxBoc = 0, cells = 0;
  for (const c of rel.chunks) {
    // 1) pre-fund the not-yet-deployed address (bounce=false)
    await funder.send({ to: c.address, value: RENT_PREPAY, bounce: false });
    // 2) one external message carries the StateInit with the bytes
    const ext = deployExternal(c);
    maxBoc = Math.max(maxBoc, ext.toBoc().length);
    const r = await chain.sendMessage(ext);
    const tx = r.transactions[0];
    assert.equal(tx.description.type, 'generic');
    assert.equal(tx.description.aborted, false, 'deploy tx aborted');
    fees += tx.totalFees.coins;
    // 3) a second external is rejected (nobody can drain the rent)
    await assert.rejects(chain.sendMessage(ext));
  }
  assert.ok(maxBoc <= 65535, 'external message over 64 KiB: ' + maxBoc);
  // snapshot = what a liteserver/toncenter would return for each account's data
  const snap = {};
  for (const c of rel.chunks) {
    const acc = await chain.getContract(c.address);
    assert.equal(acc.accountState.type, 'active');
    snap[c.address.toString({ urlSafe: true, bounceable: true })] = acc.accountState.state.data.toBoc().toString('base64');
  }
  const manifestAddr = rel.manifest.address.toString({ urlSafe: true, bounceable: true });
  const { files: out } = await readRelease(snapshotSource(snap), manifestAddr);
  for (const f of files) assert.deepEqual(Buffer.from(out[f.name]), f.buf, f.name);
  const bytes = files.reduce((s, f) => s + f.buf.length, 0);
  console.log(`chunks=${rel.chunks.length} bytes=${bytes} maxExtBoc=${maxBoc} deployFees=${Number(fees) / 1e9} TON (${(Number(fees) / 1e9 / bytes * 1e6).toFixed(4)} TON/MB)`);
  fs.mkdirSync('web/chain', { recursive: true });
  fs.writeFileSync('web/chain/sandbox-snapshot.js', `window.TON_LLM_SNAPSHOT = ${JSON.stringify({ manifest: manifestAddr, accounts: snap })};\n`);
  fs.writeFileSync('build/release.json', JSON.stringify({ manifest: manifestAddr, ...rel.json }, null, 1));

  const m = loadModel(out['stories260K.bin']);
  const t = loadTokenizer(out['tok512.bin'], m.p.vocab);
  let text = ''; for (const s of generate(m, t, 'Once upon a time', { temperature: 0, steps: 40 })) text += s;
  console.log('inference:', JSON.stringify(text));
  assert.match(text, /^Once upon a time, there was a little girl named Lily/);
});
