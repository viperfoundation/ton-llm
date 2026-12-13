// Measure TON costs on a local chain running the LIVE mainnet config, then extrapolate.
// usage: node scripts/costs.mjs [TON_USD]
import fs from 'node:fs';
import { Blockchain } from '@ton/sandbox';
import { Cell, toNano } from '@ton/core';
import { chunkInit, deployExternal, CHUNK_BYTES } from '../src/pack.mjs';

const TON_USD = Number(process.argv[2] || 0.778);
const chain = await Blockchain.create({ config: Cell.fromBoc(fs.readFileSync('build/mainnet-config.boc'))[0] });
const funder = await chain.treasury('funder');
const buf = (await import('node:crypto')).randomBytes(CHUNK_BYTES); // incompressible, worst case
const c = chunkInit(buf);
const fund = await funder.send({ to: c.address, value: toNano('1'), bounce: false });
const dep = await chain.sendMessage(deployExternal(c));
const deployFee = Number(dep.transactions[0].totalFees.coins) / 1e9;
// one year later, poke the account with a top-up and read the storage fee actually charged
chain.now = Math.floor(Date.now() / 1000) + 365 * 86400;
const poke = await funder.send({ to: c.address, value: toNano('0.01'), bounce: false });
const pokeTx = poke.transactions.find(t => t.inMessage?.info.dest?.equals?.(c.address));
const rentYear = Number(pokeTx.description.storagePhase.storageFeesCollected) / 1e9;
const extBytes = deployExternal(c).toBoc().length;

const perMB = 1e6 / CHUNK_BYTES;
// funding message per chunk: shortcut: estimated (wallet v5 batch of 255 msgs, ~0.0004 TON per msg), not measured
const FUND_PER_CHUNK = 0.0004;
const rows = [
  ['1 MB', 1e6], ['10 MB', 1e7], ['100 MB', 1e8],
  ['stories260K demo (1.06 MB)', 1062767], ['Brok-equivalent (8.17 MB)', 8168939],
  ['gpt-oss-20b MXFP4 (13,761,300,984 B)', 13761300984],
];
const out = rows.map(([name, bytes]) => {
  const chunks = Math.ceil(bytes / CHUNK_BYTES);
  const upfront = chunks * (deployFee + FUND_PER_CHUNK);
  const rent = chunks * rentYear;
  return { name, bytes, chunks, upfront_TON: +upfront.toFixed(3), rent_per_year_TON: +rent.toFixed(3),
    msgs_only_TON: +(chunks * (deployFee + FUND_PER_CHUNK)).toFixed(3),
    upfront_USD: +(upfront * TON_USD).toFixed(2), rent_per_year_USD: +(rent * TON_USD).toFixed(2),
    perm_100y_TON: +(upfront + 100 * rent).toFixed(1), perm_100y_USD: +((upfront + 100 * rent) * TON_USD).toFixed(0) };
});
const res = { measured: { chunk_bytes: CHUNK_BYTES, ext_msg_boc_bytes: extBytes, deploy_fee_TON: deployFee, rent_per_chunk_year_TON: rentYear,
  deploy_TON_per_MB: +(deployFee * perMB).toFixed(4), rent_TON_per_MB_year: +(rentYear * perMB).toFixed(4) }, TON_USD, rows: out };
fs.writeFileSync('build/costs.json', JSON.stringify(res, null, 1));
console.log(JSON.stringify(res.measured), 'TON_USD', TON_USD);
console.table(out);
