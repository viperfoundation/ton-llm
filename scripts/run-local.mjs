import fs from 'node:fs';
import { loadModel, loadTokenizer, generate } from '../src/llama2.js';
const m = loadModel(new Uint8Array(fs.readFileSync('model/stories260K.bin')));
const t = loadTokenizer(new Uint8Array(fs.readFileSync('model/tok512.bin')), m.p.vocab);
let out = ''; for (const s of generate(m, t, process.argv[2] || 'Once upon a time', { temperature: 0 , steps: 200})) out += s;
console.log(m.p, '\n' + out);
