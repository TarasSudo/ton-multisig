// A small QR encoder: bytes, error correction M, up to 213 characters. Own code, because this picture decides where money goes.

/** Per version: correction bytes in a block, then pairs of block count and data bytes. */
const BLOCKS = [[10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27], [18, 4, 31], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = x << 1 ^ (x & 128 ? 0x11d : 0);
}
const mul = (a: number, b: number) => a && b ? EXP[LOG[a] + LOG[b]] : 0;

function correction(data: number[], size: number): number[] {
  let poly = [1];
  for (let i = 0; i < size; i++) {
    const next = [...poly, 0];
    poly.forEach((x, j) => { next[j + 1] ^= mul(x, EXP[i]); });
    poly = next;
  }
  const rest = [...data, ...Array<number>(size).fill(0)];
  data.forEach((_, i) => {
    const lead = rest[i];
    poly.forEach((x, j) => { rest[i + j] ^= mul(x, lead); });
  });
  return rest.slice(data.length);
}

function codewords(bytes: Uint8Array, version: number): number[] {
  const [ec, ...groups] = BLOCKS[version - 1];
  const sizes: number[] = [];
  for (let i = 0; i < groups.length; i += 2) sizes.push(...Array<number>(groups[i]).fill(groups[i + 1]));
  const total = sizes.reduce((a, b) => a + b);
  const bits: number[] = [];
  const put = (value: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push(value >> i & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach(x => put(x, 8));
  put(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = Array.from({length: bits.length / 8}, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
  for (let i = 0; data.length < total; i++) data.push(i % 2 ? 0x11 : 0xec);
  let at = 0;
  const blocks = sizes.map(n => data.slice(at, at += n)), checks = blocks.map(x => correction(x, ec));
  const weave = (list: number[][]) => Array.from({length: Math.max(...list.map(x => x.length))}, (_, i) => list.flatMap(x => i < x.length ? [x[i]] : [])).flat();
  return [...weave(blocks), ...weave(checks)];
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0, (r, c) => r * c % 2 + r * c % 3 === 0,
  (r, c) => (r * c % 2 + r * c % 3) % 2 === 0, (r, c) => ((r + c) % 2 + r * c % 3) % 2 === 0,
];

/** Lower is easier for a camera: long runs, blocks, false corners and too much of one color are bad. */
function penalty(m: boolean[][]): number {
  const n = m.length;
  let sum = 0, dark = 0;
  for (const get of [(a: number, b: number) => m[a][b], (a: number, b: number) => m[b][a]]) for (let a = 0; a < n; a++) {
    let line = '';
    for (let b = 0; b < n; b++) line += get(a, b) ? 1 : 0;
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) sum += run.length - 2;
    for (let b = 0; b + 11 <= n; b++) if (/^(10111010000|00001011101)/.test(line.slice(b, b + 11))) sum += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (m[r][c]) dark++;
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) sum += 3;
  }
  return sum + Math.floor(Math.abs(dark / n / n * 20 - 10)) * 10;
}

/** Rows of modules, true is dark. The white border is up to the picture. */
export function qr(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const room = (v: number) => BLOCKS[v - 1].slice(1).reduce((sum, x, i, all) => i % 2 ? sum + x * all[i - 1] : sum, 0) - (v < 10 ? 2 : 3);
  const version = BLOCKS.findIndex((_, i) => room(i + 1) >= bytes.length) + 1;
  if (!version) throw Error('Too long for a QR code');
  const n = 17 + 4 * version;
  const base: (boolean | null)[][] = Array.from({length: n}, () => Array<boolean | null>(n).fill(null));
  const set = (r: number, c: number, on: boolean) => { if (r >= 0 && c >= 0 && r < n && c < n) base[r][c] = on; };
  for (const [r, c] of [[3, 3], [3, n - 4], [n - 4, 3]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
    const d = Math.max(Math.abs(x), Math.abs(y));
    set(r + y, c + x, d !== 2 && d !== 4);
  }
  for (const r of ALIGN[version - 1]) for (const c of ALIGN[version - 1]) {
    if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(r + y, c + x, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }
  for (let i = 8; i < n - 8; i++) base[6][i] = base[i][6] = i % 2 === 0;
  const info = (m: (boolean | null)[][], mask: number) => {
    let rest = mask << 10; // Level M is 00
    for (let i = 14; i >= 10; i--) if (rest >> i & 1) rest ^= 0x537 << i - 10;
    const word = (mask << 10 | rest) ^ 0x5412, bit = (i: number) => (word >> i & 1) === 1;
    for (let i = 0; i < 15; i++) {
      m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = bit(i);
      m[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = bit(i);
    }
    m[n - 8][8] = true;
  };
  info(base, 0); // Keeps the places
  if (version > 6) {
    let rest = version << 12;
    for (let i = 17; i >= 12; i--) if (rest >> i & 1) rest ^= 0x1f25 << i - 12;
    const word = version << 12 | rest;
    for (let i = 0; i < 18; i++) base[Math.floor(i / 3)][n - 11 + i % 3] = base[n - 11 + i % 3][Math.floor(i / 3)] = (word >> i & 1) === 1;
  }
  const words = codewords(bytes, version), places: [number, number][] = [];
  for (let c = n - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c--;
    for (let i = 0; i < n; i++) for (const x of [c, c - 1]) {
      const r = up ? n - 1 - i : i;
      if (base[r][x] === null) places.push([r, x]);
    }
  }
  const all = MASKS.map((hit, mask) => {
    const m = base.map(row => [...row]);
    places.forEach(([r, c], i) => { m[r][c] = ((words[i >> 3] ?? 0) >> 7 - i % 8 & 1) === 1 !== hit(r, c); });
    info(m, mask);
    return m as boolean[][];
  });
  return all.reduce((best, m) => penalty(m) < penalty(best) ? m : best);
}
