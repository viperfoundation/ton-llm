// Deploy the demo release to TON.
// usage: [NETWORK=mainnet] [YEARS=10] node scripts/deploy.mjs <secret-dir>
//   <secret-dir> holds wallet.mnemonic (created on first run, chmod 600, never printed).
// Steps: 1) prints the wallet address  2) you fund it (testnet faucet / Tonkeeper on mainnet)
//        3) rerun: funds each chunk address with deploy fee + YEARS of rent, sends one external deploy per chunk, verifies.
import fs from 'node:fs';
import path from 'node:path';
import { TonClient, WalletContractV5R1, internal } from '@ton/ton';
import { mnemonicNew, mnemonicToPrivateKey } from '@ton/crypto';
import { toNano, SendMode, fromNano } from '@ton/core';
import { buildRelease, deployExternal } from '../src/pack.mjs';
import { readRelease, toncenterSource } from '../src/reader.js';
import { ATTRIBUTION } from '../src/attribution.mjs';

const MAIN = process.env.NETWORK === 'mainnet';
const ENDPOINT = MAIN ? 'https://toncenter.com/api/v2' : 'https://testnet.toncenter.com/api/v2';
const YEARS = Number(process.env.YEARS ?? (MAIN ? 10 : 0));
if (!(YEARS >= 0 && YEARS <= 200)) throw new Error('YEARS must be 0..200');
// measured on the live mainnet config (build/costs.json): deploy 0.0367, rent 0.0322 per chunk-year; +0.01 margin
const PER_CHUNK = toNano((0.0367 + 0.0322 * YEARS + 0.01).toFixed(4));
const dir = process.argv[2]; if (!dir) throw new Error('usage: deploy.mjs <secret-dir>');
const mfile = path.join(dir, 'wallet.mnemonic');
if (!fs.existsSync(mfile)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(mfile, (await mnemonicNew()).join(' '), { mode: 0o600 }); }
const key = await mnemonicToPrivateKey(fs.readFileSync(mfile, 'utf8').trim().split(' '));
const wallet = WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey, walletId: { networkGlobalId: MAIN ? -239 : -3 } });
const client = new TonClient({ endpoint: ENDPOINT + '/jsonRPC', apiKey: process.env.TONCENTER_API_KEY });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const retry = async f => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i > 8) throw e; await sleep(1500); } } };

const rel = buildRelease({ name: 'stories260K on TON', format: 'llama2.c fp32', ...ATTRIBUTION },
  ['stories260K.bin', 'tok512.bin'].map(n => ({ name: n, buf: fs.readFileSync('model/' + n) })));
const need = PER_CHUNK * BigInt(rel.chunks.length) + toNano('0.1');
const addr = wallet.address.toString({ testOnly: !MAIN, bounceable: false });
const bal = await retry(() => client.getBalance(wallet.address));
console.log(`${MAIN ? 'MAINNET' : 'testnet'} wallet ${addr}\nbalance ${fromNano(bal)} TON, need ~${fromNano(need)} TON for ${rel.chunks.length} chunks (${YEARS} years of rent)`);
fs.writeFileSync(path.join(dir, 'address.txt'), `${addr}\n${fromNano(need)}\n`);
if (bal < need) { console.log(MAIN ? 'Fund it from Tonkeeper, then rerun.' : 'Fund it from the testnet faucet (Telegram @testgiver_ton_bot), then rerun.'); process.exit(2); }

const w = client.open(wallet);
const state = async a => (await retry(() => client.getContractState(a)));
const todo = [];
for (const c of rel.chunks) { const s = await state(c.address); if (s.state !== 'active') todo.push({ c, s }); await sleep(1100); }
const unfunded = todo.filter(x => BigInt(x.s.balance) < PER_CHUNK / 2n).map(x => x.c);
for (let i = 0; i < unfunded.length; i += 200) { // wallet v5: up to 255 messages per transfer
  const seqno = await retry(() => w.getSeqno());
  await retry(() => w.sendTransfer({ seqno, secretKey: key.secretKey, sendMode: SendMode.PAY_GAS_SEPARATELY,
    messages: unfunded.slice(i, i + 200).map(c => internal({ to: c.address, value: PER_CHUNK, bounce: false })) }));
  console.log(`funding tx sent (${Math.min(200, unfunded.length - i)} chunks), waiting...`);
  for (let t = 0; t < 60 && (await retry(() => w.getSeqno())) === seqno; t++) await sleep(2000);
}
for (const { c } of todo) {
  for (let t = 0; t < 30 && BigInt((await state(c.address)).balance) === 0n; t++) await sleep(2000);
  await retry(() => client.sendFile(deployExternal(c).toBoc()));
  await sleep(1100);
}
const manifest = rel.manifest.address.toString({ urlSafe: true, bounceable: true });
console.log('deploys sent; verifying from chain...');
await sleep(15000);
const { files } = await readRelease(toncenterSource(ENDPOINT), manifest, (i, n) => process.stdout.write(`\r${i}/${n}`));
console.log(`\nverified ${Object.keys(files).join(', ')}\nmanifest ${manifest}\nopen web/index.html?chain=${encodeURIComponent(ENDPOINT)}&manifest=${manifest}`);
fs.writeFileSync(`build/${MAIN ? 'mainnet' : 'testnet'}.json`, JSON.stringify({ manifest, chunks: rel.chunks.length }, null, 1));
