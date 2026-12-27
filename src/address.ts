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

// What toncenter calls a wallet. Only the form is taken from it, the address itself is ours.
// true: a wallet. Kept in the browser, so a reloaded page shows the right form at once.
const FORMS = 'multisig.forms';
const forms = new Map<string, boolean>();
try {
  for (const [raw, wallet] of JSON.parse(localStorage.getItem(FORMS) ?? '[]')) forms.set(raw, wallet === true);
} catch { /* Storage is off or damaged */ }
const seen = new Set<string>(forms.keys());
export type Book = Record<string, {user_friendly?: string | null; domain?: string | null; interfaces?: string[] | null}>;
export function learnForms(book: Book | undefined) {
  let news = false;
  for (const [key, x] of Object.entries(book ?? {})) {
    const raw = key.toLowerCase(), wallet = !!x?.user_friendly?.startsWith('UQ');
    seen.add(raw);
    // An empty address has no kind yet: nothing to learn.
    if ((!wallet && !x?.interfaces?.length) || forms.get(raw) === wallet) continue;
    forms.set(raw, wallet);
    news = true;
  }
  if (news) try { localStorage.setItem(FORMS, JSON.stringify([...forms].slice(-500))); } catch { /* Storage is off */ }
}
export const formKnown = (address: Address) => seen.has(address.toRawString());

/** wallet: UQ form, used for people. Contracts get the EQ form. */
export function friendly(address: Address, wallet: boolean): string {
  return typed.get(address.toRawString()) ?? address.toString({bounceable: !(forms.get(address.toRawString()) ?? wallet)});
}

export const short = (text: string) => text.slice(0, 6) + '…' + text.slice(-6);
export const same = (a: Address | null | undefined, b: Address | null | undefined) => !!a && !!b && a.equals(b);
