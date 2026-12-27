// The person's own list of multisigs: opened, created here, or found by the connected wallet and then hidden.
import {Address} from '@ton/core';
import {parseAddress} from './address';
import {forget} from './store';

/** `ok`: the person approved it, so it belongs on the first page. */
export interface Saved {address: string; made?: boolean; ok?: boolean}
const LIST = 'multisig.list', HIDDEN = 'multisig.hidden', OLD = 'multisig.recent';

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
export function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* Storage is off */ }
}
export {read};

const raw = (text: string) => { try { return Address.parse(text).toRawString(); } catch { return ''; } };
export function savedList(): Saved[] {
  const list = read<Saved[]>(LIST, []);
  const old = read<string[]>(OLD, []).map(address => ({address}));
  return [...Array.isArray(list) ? list : [], ...old].filter((x, i, all) =>
    typeof x?.address === 'string' && parseAddress(x.address) && all.findIndex(y => raw(y.address) === raw(x.address)) === i);
}
export const hiddenList = () => new Set(read<string[]>(HIDDEN, []));

/** Puts a multisig first in the list and brings it back if it was removed. */
export function remember(address: string, made = false, ok = false) {
  const key = raw(address), list = savedList(), old = list.find(x => raw(x.address) === key);
  write(LIST, [{address, made: made || old?.made, ok: ok || old?.ok}, ...list.filter(x => x !== old)].slice(0, 100));
  write(HIDDEN, [...hiddenList()].filter(x => x !== key));
  try { localStorage.removeItem(OLD); } catch { /* Storage is off */ }
}
export const approve = (address: string) => remember(address, false, true);
/** Anybody can list any wallet as a signer, so only the person decides which multisigs are theirs.
 *  The record in the network wins over the one in this browser. */
export const isApproved = (address: Address, network: Record<string, boolean>) => network[address.toRawString()] ?? savedList().some(x => (x.ok || x.made) && raw(x.address) === address.toRawString());
export function remove(address: Address) {
  const key = address.toRawString();
  write(LIST, savedList().filter(x => raw(x.address) !== key));
  write(HIDDEN, [...hiddenList().add(key)]);
  try { localStorage.removeItem(OLD); } catch { /* Storage is off */ }
  forget(address);
}
export const restore = (address: Address) => write(HIDDEN, [...hiddenList()].filter(x => x !== address.toRawString()));
