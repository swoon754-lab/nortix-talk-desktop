'use strict';
/** Compact pure-JS QR Code generator (Byte mode, ECC Level L, Versions 1..14, up to 458 bytes) -> SVG data URL. */

// Version 1..14 parameters for ECC Level L: [totalCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataCwGroup1, numBlocksGroup2, dataCwGroup2]
const V_PARAMS = [
  null,
  [26, 7, 1, 19, 0, 0],
  [44, 10, 1, 34, 0, 0],
  [70, 15, 1, 55, 0, 0],
  [100, 20, 1, 80, 0, 0],
  [134, 26, 1, 108, 0, 0],
  [172, 18, 2, 68, 0, 0],
  [196, 20, 2, 78, 0, 0],
  [242, 24, 2, 97, 0, 0],
  [292, 30, 2, 116, 0, 0],
  [346, 18, 2, 68, 2, 69],
  [404, 20, 4, 81, 0, 0],
  [466, 24, 2, 92, 2, 93],
  [532, 26, 4, 107, 0, 0],
  [581, 30, 3, 115, 1, 116],
];

const ALIGN_POS = [
  null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]; }

function rsGenPoly(deg) {
  let p = new Uint8Array([1]);
  for (let i = 0; i < deg; i++) {
    const next = new Uint8Array(p.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < p.length; j++) {
      next[j] ^= p[j];
      next[j + 1] ^= gfMul(p[j], root);
    }
    p = next;
  }
  return p;
}

function rsEncode(data, ecLen) {
  const gen = rsGenPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
  }
  return rem;
}

function encodeMatrix(text) {
  const utf8 = Buffer.from(String(text || ''), 'utf8');
  let ver = 1;
  while (ver <= 14) {
    const [, , b1, d1, b2, d2] = V_PARAMS[ver];
    const cap = b1 * d1 + b2 * d2;
    const hdrBytes = ver < 10 ? 2 : 3;
    if (utf8.length + hdrBytes <= cap) break;
    ver++;
  }
  if (ver > 14) ver = 14;
  const [, ecLen, b1, d1, b2, d2] = V_PARAMS[ver];
  const totalData = b1 * d1 + b2 * d2;
  const bits = [];
  const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pushBits(0b0100, 4);
  const len = Math.min(utf8.length, totalData - (ver < 10 ? 2 : 3));
  pushBits(len, ver < 10 ? 8 : 16);
  for (let i = 0; i < len; i++) pushBits(utf8[i], 8);
  for (let i = 0; i < 4 && bits.length < totalData * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCw = new Uint8Array(totalData);
  for (let i = 0; i < bits.length / 8; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    dataCw[i] = b;
  }
  let padIdx = Math.floor(bits.length / 8);
  while (padIdx < totalData) {
    dataCw[padIdx++] = 0xec;
    if (padIdx < totalData) dataCw[padIdx++] = 0x11;
  }

  const blocks = [];
  const ecBlocks = [];
  let off = 0;
  for (let i = 0; i < b1; i++) {
    const blk = dataCw.subarray(off, off + d1); off += d1;
    blocks.push(blk); ecBlocks.push(rsEncode(blk, ecLen));
  }
  for (let i = 0; i < b2; i++) {
    const blk = dataCw.subarray(off, off + d2); off += d2;
    blocks.push(blk); ecBlocks.push(rsEncode(blk, ecLen));
  }
  const finalCw = [];
  const maxD = Math.max(d1, d2);
  for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.length) finalCw.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecBlocks) finalCw.push(e[i]);

  const size = ver * 4 + 17;
  const mat = Array.from({ length: size }, () => new Int8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const setMod = (r, c, dark) => { mat[r][c] = dark ? 1 : 0; isFunc[r][c] = 1; };

  const finder = (r0, c0) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = r0 + dy, c = c0 + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dark = (dx >= 0 && dx <= 6 && (dy === 0 || dy === 6)) ||
                     (dy >= 0 && dy <= 6 && (dx === 0 || dx === 6)) ||
                     (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
        setMod(r, c, dark);
      }
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { setMod(6, i, i % 2 === 0); setMod(i, 6, i % 2 === 0); }

  const ap = ALIGN_POS[ver];
  for (let i = 0; i < ap.length; i++) {
    for (let j = 0; j < ap.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) continue;
      const r0 = ap[i], c0 = ap[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setMod(r0 + dy, c0 + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  setMod(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (i < 8) { if (!isFunc[8][i]) setMod(8, i, false); if (!isFunc[i][8]) setMod(i, 8, false); }
    else if (!isFunc[8][8]) setMod(8, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunc[8][size - 1 - i]) setMod(8, size - 1 - i, false);
    if (!isFunc[size - 1 - i][8]) setMod(size - 1 - i, 8, false);
  }
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      setMod(a, b, bit); setMod(b, a, bit);
    }
  }

  let bitIdx = 0;
  const totalBits = finalCw.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const up = ((right + 1) & 2) === 0;
        const r = up ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((finalCw[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          if ((r + c) % 2 === 0) dark = !dark; // mask 0
          mat[r][c] = dark ? 1 : 0;
        }
      }
    }
  }

  // Format bits for ECC Level L (01) and Mask 0 (000): 01000 -> BCH & XOR 0x5412 = 0x77c4
  const fmt = 0x77c4;
  for (let i = 0; i <= 5; i++) setMod(8, i, ((fmt >>> i) & 1) === 1);
  setMod(8, 7, ((fmt >>> 6) & 1) === 1);
  setMod(8, 8, ((fmt >>> 7) & 1) === 1);
  setMod(7, 8, ((fmt >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) setMod(14 - i, 8, ((fmt >>> i) & 1) === 1);
  for (let i = 0; i < 8; i++) setMod(8, size - 1 - i, ((fmt >>> i) & 1) === 1);
  for (let i = 8; i < 15; i++) setMod(size - 15 + i, 8, ((fmt >>> i) & 1) === 1);

  return mat;
}

function qrSvgDataUrl(text) {
  const mat = encodeMatrix(text);
  const n = mat.length;
  const q = 3;
  const dim = n + q * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) d += `M${c + q},${r + q}h1v1h-1z`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
}

module.exports = { encodeMatrix, qrSvgDataUrl };
