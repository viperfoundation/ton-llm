import { runTolkCompiler } from '@ton/tolk-js';
import fs from 'node:fs';
const r = await runTolkCompiler({ entrypointFileName: 'contracts/chunk.tolk', fsReadCallback: p => fs.readFileSync(p, 'utf8') });
if (r.status !== 'ok') { console.error(r.message); process.exit(1); }
fs.writeFileSync('build/chunk.code.boc', Buffer.from(r.codeBoc64, 'base64'));
console.log('chunk code hash', r.codeHashHex, 'tolk', r.tolkVersion);
