// Dependency-free BOC reader + chunk-tree decoder. Runs in the browser and in Node.
// Only what the reader needs: parse cells, walk the payload tree, return bytes.

export function parseBoc(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const magic = (b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]) >>> 0;
  if (magic !== 0xb5ee9c72) throw new Error('not a BOC (generic magic only)');
  const flags = b[4], hasIdx = flags & 0x80, sz = flags & 7, off = b[5];
  let p = 6;
  const rd = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p++]; return v; };
  const nCells = rd(sz), nRoots = rd(sz); rd(sz); rd(off);
  const roots = []; for (let i = 0; i < nRoots; i++) roots.push(rd(sz));
  if (hasIdx) p += nCells * off;
  const cells = [];
  for (let i = 0; i < nCells; i++) {
    const d1 = b[p++], d2 = b[p++];
    if (d1 & 8) throw new Error('exotic cell in payload');
    const nRefs = d1 & 7, len = Math.ceil(d2 / 2);
    const data = b.slice(p, p + len); p += len;
    let bits = len * 8;
    if (d2 & 1) { // completion tag: strip trailing 1 and zeros
      const last = data[len - 1]; let t = 0; while (!((last >> t) & 1)) t++;
      bits = len * 8 - t - 1;
    }
    const refs = []; for (let r = 0; r < nRefs; r++) refs.push(rd(sz));
    cells.push({ data, bits, refs });
  }
  for (const c of cells) c.refs = c.refs.map(i => cells[i]);
  return roots.map(i => cells[i]);
}

// Payload tree: heap order, node i has children 4i+1..4i+4, each node holds whole bytes.
export function treeToBytes(root) {
  const out = [], q = [root];
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (c.bits % 8) throw new Error('payload cell not byte aligned');
    out.push(c.data.subarray(0, c.bits / 8));
    q.push(...c.refs);
  }
  const n = out.reduce((s, x) => s + x.length, 0), r = new Uint8Array(n);
  let o = 0; for (const x of out) { r.set(x, o); o += x.length; }
  return r;
}

// Account data cell of a chunk contract: [sealed:1][ref payload]
export function accountDataToBytes(dataBoc) {
  const [root] = parseBoc(dataBoc);
  return treeToBytes(root.refs[0]);
}
