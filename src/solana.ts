// A plain transfer of SOL, built here: the whole library for it would be larger than this site.
const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function to58(bytes: Uint8Array): string {
  let x = 0n, text = '';
  for (const b of bytes) x = x << 8n | BigInt(b);
  for (; x; x /= 58n) text = ABC[Number(x % 58n)] + text;
  for (const b of bytes) { if (b) break; text = '1' + text; }
  return text;
}
/** Keys and block hashes are always 32 bytes. */
export function from58(text: string): Uint8Array {
  let x = 0n;
  for (const c of text) {
    const i = ABC.indexOf(c);
    if (i < 0) throw Error('address');
    x = x * 58n + BigInt(i);
  }
  const bytes = new Uint8Array(32);
  for (let i = 31; i >= 0; i--, x >>= 8n) bytes[i] = Number(x & 255n);
  if (x || to58(bytes) !== text) throw Error('address');
  return bytes;
}

/** One transfer with an empty place for the signature of the sender. */
export function transfer(from: string, to: string, lamports: bigint, blockhash: string): Uint8Array {
  const data = new Uint8Array(12), view = new DataView(data.buffer);
  view.setUint32(0, 2, true); // "Transfer" of the system program
  view.setBigUint64(4, lamports, true);
  return Uint8Array.from([
    1, ...new Uint8Array(64),
    1, 0, 1, // One signer, and the program is read only
    3, ...from58(from), ...from58(to), ...new Uint8Array(32),
    ...from58(blockhash),
    1, 2, 2, 0, 1, data.length, ...data,
  ]);
}

export async function lastBlock(): Promise<string> {
  const response = await fetch('https://solana-rpc.publicnode.com', {method: 'POST', headers: {'content-type': 'application/json'}, referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(12_000), body: '{"jsonrpc":"2.0","id":1,"method":"getLatestBlockhash"}'});
  const hash = (await response.json())?.result?.value?.blockhash;
  if (!hash) throw Error('network');
  return hash;
}
