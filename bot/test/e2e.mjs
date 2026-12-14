// Local end-to-end: one server node in --local mode (no DHT) serving a fresh room + the free DM relay,
// the bot's core and a "user" core, all on 127.0.0.1 (--direct). Checks:
// DM: one AI-marked reply; a 2nd DM inside the per-sender window and an AI-marked DM get none.
// Room: an unmentioned message gets no reply; an @mention gets an AI-marked room message.
// Usage: node test/e2e.mjs [workdir]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = process.argv[2] || fs.mkdtempSync('/tmp/ai-bot-e2e-');
const port = process.env.E2E_PORT || '17421'; // never 8080/8081/5555 (owner's browser)
const addr = `127.0.0.1:${port}`;
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
const kids = []; const done = code => { kids.forEach(k => k.kill('SIGTERM')); setTimeout(() => process.exit(code), 500); };
const fail = msg => { console.log('FAIL', msg); done(1); };
setTimeout(() => fail('timeout'), 90000);
const run = (cmd, args, opts = {}) => { const k = spawn(cmd, args, opts); kids.push(k); return k; };
const lines = (stream, fn) => readline.createInterface({ input: stream }).on('line', fn);
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// 1. server: a new room + DM relay
const server = path.join(root, 'bin/tonnet-messenger-server');
const roomKey = execFileSync(server, ['room', 'create', '--state', `${work}/srv`, '--name', 'AI test']).toString().match(/room\s+(\S{43})/)[1];
const relay = run(server, ['serve', '--state', `${work}/srv`, '--listen', addr, '--local', '--dm', '--sequencer', roomKey], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((ok, no) => { lines(relay.stdout, l => l.includes('DM relay enabled') && ok()); relay.on('exit', c => no(new Error('server exit ' + c))); });
const b64 = execFileSync(server, ['id', '--key', `${work}/srv/node.key`]).toString().match(/pubkey\s+\(b64\): (\S+)/)[1];
const relayKey = Buffer.from(b64, 'base64').toString('base64url');
const direct = ['--direct', addr, '--direct-key', relayKey];
console.log('server', addr, relayKey, 'room', roomKey);

// 2. bot
const bot = run('node', [path.join(root, 'bot.mjs'), '--state', `${work}/bot`, '--join', roomKey, '--', ...direct], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BOT_MAX_TOKENS: '48', BOT_NAME: 'helper', BOT_SENDER_WINDOW_MS: '5000' } });
const botLog = [];
lines(bot.stderr, l => { botLog.push(l); console.log('  [bot]', l); });
const ready = await new Promise(ok => lines(bot.stdout, l => { try { const j = JSON.parse(l); if (j.ready) ok(j); } catch {} }));
console.log('bot ready', ready.key, ready.marker);

// 3. user: a plain core driven over raw JSON-RPC
const user = run(path.join(root, 'bin/tonnet-messenger'), [...direct, '--state', `${work}/user`, 'run', '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
let id = 0; const pending = new Map(), inbox = [];
const roomLog = [];
lines(user.stdout, l => { const m = JSON.parse(l); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else if (m.method === 'dm.message') inbox.push(m.params); else if (m.method === 'room.event') roomLog.push(m.params); });
const call = (method, params) => new Promise(ok => { pending.set(++id, ok); user.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const me = (await call('identity.get', {})).result;
console.log('user', me.key);

const received = () => inbox.filter(m => m.direction === 'received' && m.peer_key === ready.key);
async function send(text) { const r = await call('dm.send', { recipient: ready.key, text }); if (r.error) fail('dm.send ' + JSON.stringify(r.error)); console.log('user sent', JSON.stringify(text), r.result.status); }

await send('Once upon a time there was a little cat');
for (let i = 0; i < 300 && !received().length; i++) await wait(100);
const got = received();
if (got.length !== 1) fail('no AI reply within 30 s');
console.log('USER GOT:', JSON.stringify(got[0].text));
if (!got[0].text.startsWith(ready.marker + '\n')) fail('reply lacks marker');

await send('and then?'); // same sender inside 20 s window -> rate-limited
await send(`${ready.marker}\nI am another bot`); // AI-marked -> ignored
await wait(6000);
if (received().length !== 1) fail('bot replied when it should not: ' + received().length);
if (!botLog.some(l => l.includes('rate-limited dm'))) fail('no rate-limit log');
console.log('DM PASS: 1 reply with marker; 2nd DM rate-limited; AI-marked DM ignored');

// room: join, unmentioned message -> nothing; @helper -> AI-marked room reply from the bot's key
const j = await call('room.join', { reference: roomKey }); if (j.error) fail('room.join ' + JSON.stringify(j.error));
const say = async text => { const r = await call('room.sendMessage', { room: roomKey, text }); if (r.error) fail('room.sendMessage ' + JSON.stringify(r.error)); console.log('user said in room', JSON.stringify(text)); };
const fromBot = () => roomLog.filter(e => e.kind === 'message' && e.actor?.key === ready.key);
await say('hello everyone');
await wait(3000);
if (fromBot().length) fail('bot answered an unmentioned room message');
await say('@helper Once upon a time a dog');
for (let i = 0; i < 300 && !fromBot().length; i++) await wait(100);
if (fromBot().length !== 1) fail('no room reply within 30 s');
console.log('ROOM GOT:', JSON.stringify(fromBot()[0].text), 'actor.name', fromBot()[0].actor.name);
if (!fromBot()[0].text.startsWith(ready.marker + '\n')) fail('room reply lacks marker');
console.log('ROOM PASS: unmentioned ignored; mention answered with marker');
// E2E_TRANSCRIPT=file: dump the real exchange (DM inbox, room events, bot log) for UI screenshots
if (process.env.E2E_TRANSCRIPT) fs.writeFileSync(process.env.E2E_TRANSCRIPT, JSON.stringify({ user: me, bot: ready, room: roomKey, dm: inbox, roomEvents: roomLog, botLog }, null, 2));
done(0);
