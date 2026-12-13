// The page's classic-script bundle loads the model from the sandbox snapshot and generates text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('web bundle: snapshot -> verified files -> text', async () => {
  const window = {};
  const ctx = vm.createContext({ window, crypto, atob, TextDecoder, TextEncoder, fetch, setTimeout, Uint8Array });
  vm.runInContext(fs.readFileSync('web/chain/sandbox-snapshot.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync('web/ton-llm.js', 'utf8'), ctx);
  const { TonLLM, TON_LLM_SNAPSHOT: snap } = window;
  const { files } = await TonLLM.readRelease(TonLLM.snapshotSource(snap.accounts), snap.manifest);
  const m = TonLLM.loadModel(files['stories260K.bin']), t = TonLLM.loadTokenizer(files['tok512.bin'], m.p.vocab);
  let s = ''; for (const p of TonLLM.generate(m, t, 'Once upon a time', { temperature: 0.8, seed: 7, steps: 60 })) s += p;
  assert.ok(s.length > 40, s);
});
