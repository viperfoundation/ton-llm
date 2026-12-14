#!/usr/bin/env node
// tonnet-ai-bot: spawns the tonnet-messenger core (`run --stdio`, newline JSON-RPC 2.0) and answers
// DMs and room mentions with a local stories260K model. Zero core changes.
// Usage: node bot.mjs --state DIR [--join ROOM]... [-- extra core flags, e.g. --direct ADDR --direct-key KEY]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { markerFor, dmPrompt, roomPrompt, limiter, fit } from './policy.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2), dash = argv.indexOf('--');
const own = dash < 0 ? argv : argv.slice(0, dash), coreExtra = dash < 0 ? [] : argv.slice(dash + 1);
const opt = (name, all = false) => { const v = own.flatMap((a, i) => a === name ? [own[i + 1]] : []); return all ? v : v[0]; };
const state = opt('--state'); if (!state) { console.error('--state DIR is required'); process.exit(2); }
const env = process.env;
const LLM = env.TON_LLM_DIR || path.join(here, '..'); // llama2.js + chain reader live in this repo's src/
const CORE = env.TONNET_CORE || path.join(here, 'bin/tonnet-messenger');
const MAX_TOKENS = +(env.BOT_MAX_TOKENS || 64);
const perSender = limiter(+(env.BOT_SENDER_MAX || 1), +(env.BOT_SENDER_WINDOW_MS || 20000));
const perRoom = limiter(+(env.BOT_ROOM_MAX || 30), 3600000);
const log = (...a) => console.error(new Date().toISOString(), ...a);

// --- model: bytes from disk or from the chain reader; refused unless sha256 matches the release manifest
const { loadModel, loadTokenizer, encode, generate } = await import(pathToFileURL(path.join(LLM, 'src/llama2.js')));
const { sha256hex, readRelease, snapshotSource, toncenterSource } = await import(pathToFileURL(path.join(LLM, 'src/reader.js')));
const release = JSON.parse(fs.readFileSync(path.join(LLM, 'build/release.json'), 'utf8'));
const pinned = Object.fromEntries(release.files.map(f => [f.name, f.sha256]));
if (env.BOT_MODEL_SHA256) pinned['stories260K.bin'] = env.BOT_MODEL_SHA256;
let files;
const source = env.BOT_MODEL_SOURCE || 'mainnet';
if (source === 'mainnet') { // default: the model bytes come straight from the TON chunk contracts
  const manifest = env.BOT_MANIFEST || 'EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus';
  ({ files } = await readRelease(toncenterSource(env.BOT_TONCENTER || 'https://toncenter.com/api/v2'), manifest));
} else if (source === 'snapshot') { // chain-reader path: account data exported from the sandbox chain
  const snap = JSON.parse(fs.readFileSync(path.join(LLM, 'web/chain/sandbox-snapshot.js'), 'utf8').replace(/^[^{]*/, '').replace(/;\s*$/, ''));
  ({ files } = await readRelease(snapshotSource(snap.accounts), snap.manifest));
} else {
  files = Object.fromEntries(Object.keys(pinned).map(n => [n, new Uint8Array(fs.readFileSync(path.join(LLM, 'model', n)))]));
}
for (const [name, want] of Object.entries(pinned)) {
  const got = await sha256hex(files[name]);
  if (got !== want) { log(`refusing ${name}: sha256 ${got} != ${want}`); process.exit(3); }
}
const model = loadModel(files['stories260K.bin']), tok = loadTokenizer(files['tok512.bin'], model.p.vocab);
const MARKER = markerFor('stories260K', pinned['stories260K.bin']);
log(`model ok: ${MARKER} (source ${source})`);

function reply(prompt) {
  const steps = Math.min(encode(tok, prompt).length + MAX_TOKENS, model.p.seqLen);
  let out = ''; for (const s of generate(model, tok, prompt, { steps, temperature: +(env.BOT_TEMP || 0.8), seed: Date.now() % 1e9 })) out += s;
  return fit(`${MARKER}\n${out.trim()}`);
}

// --- core over stdio
const core = spawn(CORE, [...coreExtra, '--state', state, 'run', '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
core.on('exit', code => { log('core exited', code); process.exit(code ?? 1); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => core.kill('SIGTERM'));
let nextId = 1; const waiting = new Map();
const call = (method, params = {}) => new Promise((ok, fail) => {
  const id = nextId++; waiting.set(id, { ok, fail });
  core.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
let self = null; const queue = [];
readline.createInterface({ input: core.stdout }).on('line', line => {
  let m; try { m = JSON.parse(line); } catch { return log('bad line from core', line.slice(0, 200)); }
  if (m.id !== undefined && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); return m.error ? w.fail(Object.assign(new Error(m.error.message), m.error)) : w.ok(m.result); }
  if (m.method) self ? handle(m) : queue.push(m);
});

async function handle({ method, params: p }) {
  try {
    if (method === 'dm.message') {
      const prompt = dmPrompt(p, self); if (!prompt) return;
      if (!perSender(p.peer_key)) return log('rate-limited dm from', p.peer_key);
      const text = reply(prompt);
      const r = await call('dm.send', { recipient: p.peer_key, text });
      log('dm reply', p.peer_key, r.status, JSON.stringify(text));
    } else if (method === 'room.event') {
      const prompt = roomPrompt(p, self); if (!prompt) return;
      if (!perSender(p.actor.key) || !perRoom(p.room)) return log('rate-limited room', p.room, p.actor.key);
      const text = reply(prompt);
      await call('room.sendMessage', { room: p.room, text });
      log('room reply', p.room, JSON.stringify(text));
    }
  } catch (e) { log(method, 'failed:', e.message, JSON.stringify(e.data || {})); }
}

self = await call('identity.get');
if (env.BOT_NAME && self.name !== env.BOT_NAME) self = await call('identity.setName', { name: env.BOT_NAME });
log(`bot identity ${self.key}${self.domain ? ' (' + self.domain + ')' : ''}`);
for (const ref of opt('--join', true)) await call('room.join', { reference: ref }).then(r => log('joined', ref, JSON.stringify(r)), e => log('join failed', ref, e.message));
for (const ref of opt('--greet', true)) { // opens a DM so the person finds the bot under Messages
  try {
    const { key } = ref.endsWith('.ton') ? await call('identity.resolve', { reference: ref }) : { key: ref };
    await call('dm.send', { recipient: key, text: `${MARKER}\nHi! I am an on-device AI bot. Send me the start of a story in English and I will continue it.` });
    log('greeted', ref, key);
  } catch (e) { log('greet failed', ref, e.message); }
}
console.log(JSON.stringify({ ready: true, key: self.key, marker: MARKER })); // machine-readable for harnesses
queue.splice(0).forEach(handle);
