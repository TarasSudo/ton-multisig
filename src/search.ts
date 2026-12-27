// Finds a multisig address with a chosen ending. Only the number of the first order changes, so the signers and
// the threshold stay exactly as entered. Same method as in https://github.com/TarasSudo/ton-vanity-address
import {beginCell, contractAddress, type Address, type Cell} from '@ton/core';
import {multisigCode, multisigData, type MultisigState} from './multisig';

export const MAX_ENDING = 6;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** What the address has to end with. */
export interface Wish {ending: string; /** - or _ right before the ending */ separator: boolean; ignoreCase: boolean}
/** `want` holds two allowed codes for every character, starting from the last one. */
export interface Job {inner: Uint8Array; outer: Uint8Array; want: [number, number][]}

export const newState = (signers: Address[], threshold: number, seqno: number): MultisigState =>
  ({signers, threshold, nextSeqno: BigInt(seqno), proposers: []});
export const initOf = (state: MultisigState) => ({code: multisigCode, data: multisigData(state)});
export const addressOf = (state: MultisigState) => contractAddress(0, initOf(state));
const wanted = ({ending, separator, ignoreCase}: Wish): [number, number][] => {
  const code = (x: string) => ALPHABET.indexOf(x);
  const list = [...ending].reverse().map((x): [number, number] =>
    ignoreCase ? [code(x.toUpperCase()), code(x.toLowerCase())] : [code(x), code(x)]);
  return separator && ending ? [...list, [62, 63]] : list;
};
export const matches = (address: string, wish: Wish) =>
  wanted(wish).every((x, i) => x.includes(ALPHABET.indexOf(address[address.length - 1 - i])));
/** How many addresses have to be tried on average. */
export const difficulty = (wish: Wish) => wanted(wish).reduce((n, [a, b]) => n * (a === b ? 64 : 32), 1);

/** The bytes whose SHA-256 is the hash of the cell. */
function hashed(cell: Cell): Uint8Array {
  const bits = cell.bits.length, data = beginCell().storeBits(cell.bits);
  if (bits % 8) {
    data.storeBit(1);
    while (data.bits % 8) data.storeBit(0);
  }
  const bytes = data.endCell().beginParse().loadBuffer(Math.ceil(bits / 8));
  return Uint8Array.from([cell.refs.length, Math.floor(bits / 8) + Math.ceil(bits / 8), ...bytes,
    ...cell.refs.flatMap(x => [x.depth() >> 8, x.depth() & 255]), ...cell.refs.flatMap(x => [...x.hash()])]);
}

export function prepare(state: MultisigState, wish: Wish): Job {
  const {code, data} = initOf(state);
  // StateInit without split depth, special and libraries.
  const init = beginCell().storeUint(0b00110, 5).storeRef(code).storeRef(data).endCell();
  return {inner: hashed(data), outer: hashed(init), want: wanted(wish)};
}

export const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export const IV = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const w = new Int32Array(64);
/** Returns the message schedule, which is overwritten by the next call. */
export function compress(state: Int32Array, view: DataView, offset: number): Int32Array {
  for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + 4 * i);
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15], y = w[i - 2];
    w[i] = ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + w[i - 7] + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10) + w[i - 16] | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const t = h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (g ^ e & (f ^ g)) + K[i] + w[i] | 0;
    const u = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b | c & (a | b)) | 0;
    h = g; g = f; f = e; e = d + t | 0; d = c; c = b; b = a; a = t + u | 0;
  }
  state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e; state[5] += f; state[6] += g; state[7] += h;
  return w;
}
// Both cells are 71 bytes long, so each takes two padded SHA-256 blocks.
export function block(input: Uint8Array): DataView {
  if (input.length !== 71) throw Error('Unexpected cell size');
  const bytes = new Uint8Array(128);
  bytes.set(input);
  bytes[71] = 128;
  const view = new DataView(bytes.buffer);
  view.setUint32(124, 71 * 8);
  return view;
}
const crcTable = Uint16Array.from({length: 256}, (_, n) => {
  let crc = n << 8;
  for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 32768 ? 0x1021 : 0)) & 65535;
  return crc;
});

/** Tries order numbers from..from+count-1 and returns the first one whose EQ address has the ending, or -1. */
export function find(job: Job, from: number, count: number): number {
  const inner = block(job.inner), outer = block(job.outer), state = new Int32Array(8);
  const raw = new Uint8Array(36), view = new DataView(raw.buffer);
  raw[0] = 0x11; // EQ
  const upper = job.want.map(x => x[0]), lower = job.want.map(x => x[1]), length = job.want.length;
  for (let seqno = from; seqno < from + count; seqno++) {
    // The number fills bytes 2–33 of the data cell. Safe integers only reach the last eight.
    inner.setUint32(26, seqno / 4294967296);
    inner.setUint32(30, seqno);
    state.set(IV);
    compress(state, inner, 0);
    compress(state, inner, 64);
    for (let i = 0; i < 8; i++) outer.setInt32(39 + 4 * i, state[i]);
    state.set(IV);
    compress(state, outer, 0);
    compress(state, outer, 64);
    for (let i = 0; i < 8; i++) view.setInt32(2 + 4 * i, state[i]);
    let crc = 0;
    for (let i = 0; i < 34; i++) crc = (crc << 8) & 65535 ^ crcTable[crc >> 8 ^ raw[i]];
    // Four characters in each half.
    const tail = raw[33] << 16 | crc, head = raw[30] << 16 | raw[31] << 8 | raw[32];
    let i = 0;
    while (i < length) {
      const code = (i < 4 ? tail >> 6 * i : head >> 6 * (i - 4)) & 63;
      if (code !== upper[i] && code !== lower[i]) break;
      i++;
    }
    if (i === length) return seqno;
  }
  return -1;
}
