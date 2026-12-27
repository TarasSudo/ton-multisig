// What was already loaded stays in this browser (localStorage), so a page opens at once and only news is requested.
// It is used for showing, never for signing: the review and order pages read the network again.
import {Address} from '@ton/core';

const PREFIX = 'multisig.data.1.';

const pack = (_: string, value: unknown) => typeof value === 'bigint' ? {$n: value.toString()} : value;
const unpack = (_: string, value: any) => {
  if (value && typeof value === 'object') {
    if (typeof value.$n === 'string') return BigInt(value.$n);
    if (typeof value.$a === 'string') return Address.parseRaw(value.$a);
  }
  return value;
};
/** Address turns itself into text inside JSON, so it is replaced before that. */
const mark = (value: any): any => {
  if (Address.isAddress(value)) return {$a: value.toRawString()};
  if (Array.isArray(value)) return value.map(mark);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, mark(x)]));
  return value;
};

export function load<T>(kind: string, address: Address): {time: number; data: T} | null {
  try {
    const text = localStorage.getItem(PREFIX + kind + '.' + address.toRawString());
    return text ? JSON.parse(text, unpack) : null;
  } catch {
    return null;
  }
}

export function save(kind: string, address: Address, data: unknown): void {
  const key = PREFIX + kind + '.' + address.toRawString();
  const text = JSON.stringify({time: Date.now(), data: mark(data)}, pack);
  try {
    localStorage.setItem(key, text);
  } catch {
    // Full: start over with the newest data only.
    try {
      Object.keys(localStorage).filter(x => x.startsWith(PREFIX)).forEach(x => localStorage.removeItem(x));
      localStorage.setItem(key, text);
    } catch { /* Storage is off */ }
  }
}

export function forget(address: Address): void {
  try {
    Object.keys(localStorage).filter(x => x.startsWith(PREFIX) && x.endsWith('.' + address.toRawString()))
      .forEach(x => localStorage.removeItem(x));
  } catch { /* Storage is off */ }
}
