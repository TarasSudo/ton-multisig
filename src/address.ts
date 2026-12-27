import {Address} from '@ton/core';

// The last letters of an address depend on its form (EQ or UQ). Showing the form the person typed
// lets them compare the whole address letter by letter.
const typed = new Map<string, string>();

/** Accepts EQ, UQ and raw 0:… addresses of mainnet. Returns null for anything else. */
export function parseAddress(text: string): Address | null {
  const value = text.trim();
  try {
    if (/^(0|-1):[0-9a-f]{64}$/i.test(value)) return Address.parseRaw(value);
    if (!/^[A-Za-z0-9+/_-]{48}$/.test(value)) return null;
    const {address, isTestOnly} = Address.parseFriendly(value);
    if (isTestOnly) return null;
    typed.set(address.toRawString(), value.replace(/\+/g, '-').replace(/\//g, '_'));
    return address;
  } catch {
    return null;
  }
}

/** wallet: UQ form, used for people. Contracts get the EQ form. */
export function friendly(address: Address, wallet: boolean): string {
  return typed.get(address.toRawString()) ?? address.toString({bounceable: !wallet});
}

export const short = (text: string) => text.slice(0, 6) + '…' + text.slice(-6);
export const same = (a: Address | null | undefined, b: Address | null | undefined) => !!a && !!b && a.equals(b);
