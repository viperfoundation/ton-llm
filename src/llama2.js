// llama2.c (Karpathy, MIT) forward pass + BPE tokenizer + sampler, ported to plain JS, fp32.
// Reads the llama2.c checkpoint format (7 int32 header, then weights) and tokenizer.bin.

export function loadModel(u8) {
  const h = new Int32Array(u8.buffer, u8.byteOffset, 7);
  let [dim, hidden, nLayers, nHeads, nKv, vocab, seqLen] = h;
  const shared = vocab > 0; vocab = Math.abs(vocab);
  const f = new Float32Array(u8.slice(28).buffer); // copy: aligns to 4 bytes
  const hs = dim / nHeads; let o = 0;
  const take = n => { const a = f.subarray(o, o + n); o += n; return a; };
  const w = { tok: take(vocab * dim), attNorm: take(nLayers * dim),
    wq: take(nLayers * dim * nHeads * hs), wk: take(nLayers * dim * nKv * hs), wv: take(nLayers * dim * nKv * hs),
    wo: take(nLayers * nHeads * hs * dim), ffnNorm: take(nLayers * dim),
    w1: take(nLayers * dim * hidden), w2: take(nLayers * hidden * dim), w3: take(nLayers * dim * hidden),
    finalNorm: take(dim) };
  o += seqLen * hs; // skip legacy freq_cis_real/imag
  w.cls = shared ? w.tok : take(vocab * dim);
  const p = { dim, hidden, nLayers, nHeads, nKv, vocab, seqLen, hs };
  const kvDim = nKv * hs;
  const s = { x: new Float32Array(dim), xb: new Float32Array(dim), xb2: new Float32Array(dim),
    hb: new Float32Array(hidden), hb2: new Float32Array(hidden), q: new Float32Array(dim),
    att: new Float32Array(seqLen), logits: new Float32Array(vocab),
    kc: new Float32Array(nLayers * seqLen * kvDim), vc: new Float32Array(nLayers * seqLen * kvDim) };
  return { p, w, s };
}

function rmsnorm(o, x, w) { let ss = 0; for (const v of x) ss += v * v; ss = 1 / Math.sqrt(ss / x.length + 1e-5); for (let i = 0; i < x.length; i++) o[i] = w[i] * ss * x[i]; }
function matmul(o, x, w, n, d) { for (let i = 0; i < d; i++) { let v = 0; const r = i * n; for (let j = 0; j < n; j++) v += w[r + j] * x[j]; o[i] = v; } }
function softmax(x, n) { let m = -Infinity; for (let i = 0; i < n; i++) m = Math.max(m, x[i]); let s = 0; for (let i = 0; i < n; i++) { x[i] = Math.exp(x[i] - m); s += x[i]; } for (let i = 0; i < n; i++) x[i] /= s; }

export function forward(m, token, pos) {
  const { p, w, s } = m, { dim, hidden, nHeads, nKv, hs, seqLen } = p, kvDim = nKv * hs, kvMul = nHeads / nKv;
  s.x.set(w.tok.subarray(token * dim, (token + 1) * dim));
  for (let l = 0; l < p.nLayers; l++) {
    rmsnorm(s.xb, s.x, w.attNorm.subarray(l * dim, (l + 1) * dim));
    const lo = l * seqLen * kvDim, k = s.kc.subarray(lo + pos * kvDim, lo + (pos + 1) * kvDim), v = s.vc.subarray(lo + pos * kvDim, lo + (pos + 1) * kvDim);
    matmul(s.q, s.xb, w.wq.subarray(l * dim * dim), dim, dim);
    matmul(k, s.xb, w.wk.subarray(l * dim * kvDim), dim, kvDim);
    matmul(v, s.xb, w.wv.subarray(l * dim * kvDim), dim, kvDim);
    for (let i = 0; i < dim; i += 2) { // RoPE
      const fr = 1 / Math.pow(10000, (i % hs) / hs), a = pos * fr, c = Math.cos(a), sn = Math.sin(a);
      for (const vec of i < kvDim ? [s.q, k] : [s.q]) { const v0 = vec[i], v1 = vec[i + 1]; vec[i] = v0 * c - v1 * sn; vec[i + 1] = v0 * sn + v1 * c; }
    }
    for (let h = 0; h < nHeads; h++) {
      const q = s.q.subarray(h * hs, (h + 1) * hs), ko = Math.floor(h / kvMul) * hs;
      for (let t = 0; t <= pos; t++) { let sc = 0; const kk = lo + t * kvDim + ko; for (let i = 0; i < hs; i++) sc += q[i] * s.kc[kk + i]; s.att[t] = sc / Math.sqrt(hs); }
      softmax(s.att, pos + 1);
      const xb = s.xb.subarray(h * hs, (h + 1) * hs); xb.fill(0);
      for (let t = 0; t <= pos; t++) { const a = s.att[t], vv = lo + t * kvDim + ko; for (let i = 0; i < hs; i++) xb[i] += a * s.vc[vv + i]; }
    }
    matmul(s.xb2, s.xb, w.wo.subarray(l * dim * dim), dim, dim);
    for (let i = 0; i < dim; i++) s.x[i] += s.xb2[i];
    rmsnorm(s.xb, s.x, w.ffnNorm.subarray(l * dim, (l + 1) * dim));
    matmul(s.hb, s.xb, w.w1.subarray(l * dim * hidden), dim, hidden);
    matmul(s.hb2, s.xb, w.w3.subarray(l * dim * hidden), dim, hidden);
    for (let i = 0; i < hidden; i++) { const x = s.hb[i]; s.hb[i] = x / (1 + Math.exp(-x)) * s.hb2[i]; }
    matmul(s.xb, s.hb, w.w2.subarray(l * dim * hidden), hidden, dim);
    for (let i = 0; i < dim; i++) s.x[i] += s.xb[i];
  }
  rmsnorm(s.x, s.x, w.finalNorm);
  matmul(s.logits, s.x, w.cls, dim, p.vocab);
  return s.logits;
}

export function loadTokenizer(u8, vocab) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), td = new TextDecoder();
  let o = 4; const words = [], scores = [];
  for (let i = 0; i < vocab; i++) { scores.push(dv.getFloat32(o, true)); const n = dv.getInt32(o + 4, true); words.push(td.decode(u8.subarray(o + 8, o + 8 + n))); o += 8 + n; }
  return { words, scores, index: new Map(words.map((w, i) => [w, i])) };
}

export function encode(t, text) { // BOS + dummy prefix space, then greedy best-score merges (llama2.c)
  const ids = [];
  for (const ch of ' ' + text) { const id = t.index.get(ch); if (id !== undefined) ids.push(id); else for (const b of new TextEncoder().encode(ch)) ids.push(b + 3); }
  for (;;) {
    let best = -1e10, bi = -1, bid = -1;
    for (let i = 0; i < ids.length - 1; i++) { const id = t.index.get(t.words[ids[i]] + t.words[ids[i + 1]]); if (id !== undefined && t.scores[id] > best) { best = t.scores[id]; bi = i; bid = id; } }
    if (bi < 0) break; ids.splice(bi, 2, bid);
  }
  return [1, ...ids];
}

export function decodePiece(t, prev, id) {
  let s = t.words[id]; if (prev === 1 && s[0] === ' ') s = s.slice(1);
  const m = /^<0x([0-9A-F]{2})>$/.exec(s); return m ? String.fromCharCode(parseInt(m[1], 16)) : s;
}

// xorshift RNG as in llama2.c; temperature 0 = greedy
export function* generate(m, t, prompt, { steps = 256, temperature = 0.8, seed = 42 } = {}) {
  let st = BigInt(seed) || 1n; const M64 = (1n << 64n) - 1n;
  const rnd = () => { st ^= st >> 12n; st ^= (st << 25n) & M64; st ^= st >> 27n; return (Number(((st * 0x2545F4914F6CDD1Dn) & M64) >> 32n) >>> 8) / 16777216; };
  const ids = encode(t, prompt); let tok = ids[0];
  for (let pos = 0; pos < Math.min(steps, m.p.seqLen); pos++) {
    const logits = forward(m, tok, pos);
    let next;
    if (pos < ids.length - 1) next = ids[pos + 1];
    else if (temperature === 0) next = logits.indexOf(Math.max(...logits));
    else { for (let i = 0; i < logits.length; i++) logits[i] /= temperature; softmax(logits, logits.length); const r = rnd(); let c = 0; next = logits.length - 1; for (let i = 0; i < logits.length; i++) { c += logits[i]; if (r < c) { next = i; break; } } }
    if (next === 1) return;
    yield decodePiece(t, tok, next);
    tok = next;
  }
}
