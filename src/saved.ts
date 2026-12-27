// The person's own list of multisigs: opened, created here, or found by the connected wallet and then hidden.
import {Address} from '@ton/core';
import {parseAddress} from './address';
import {forget} from './store';

/** `ok`: the person approved it, so it belongs on the first page. */
export interface Saved {address: string; made?: boolean; ok?: boolean}
const LIST = 'multisig.list', HIDDEN = 'multisig.removed', OLD = 'multisig.recent';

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

// Before, one list served all wallets, so it cannot be told whose it was. Records in the network remain.
try { localStorage.removeItem('multisig.hidden'); } catch { /* Storage is off */ }

const raw = (text: string) => { try { return Address.parse(text).toRawString(); } catch { return ''; } };
export function savedList(): Saved[] {
  const list = read<Saved[]>(LIST, []);
  const old = read<string[]>(OLD, []).map(address => ({address}));
  return [...Array.isArray(list) ? list : [], ...old].filter((x, i, all) =>
    typeof x?.address === 'string' && parseAddress(x.address) && all.findIndex(y => raw(y.address) === raw(x.address)) === i);
}
/** Each wallet has its own: what one wallet removed must stay in the list of another. */
const hiddenAll = () => {
  const all = read<unknown>(HIDDEN, {});
  return all && typeof all === 'object' && !Array.isArray(all) ? all as Record<string, string[]> : {};
};
export function hiddenList(wallet: Address): Set<string> {
  const list = hiddenAll()[wallet.toRawString()];
  return new Set(Array.isArray(list) ? list : []);
}

/** Puts a multisig first in the list. */
export function remember(address: string, made = false, ok = false) {
  const key = raw(address), list = savedList(), old = list.find(x => raw(x.address) === key);
  write(LIST, [{address, made: made || old?.made, ok: ok || old?.ok}, ...list.filter(x => x !== old)].slice(0, 100));
  try { localStorage.removeItem(OLD); } catch { /* Storage is off */ }
}
export function approve(address: string, wallet: Address) {
  remember(address, false, true);
  restore(Address.parse(address), wallet);
}
/** Anybody can list any wallet as a signer, so only the person decides which multisigs are theirs.
 *  The record in the network wins over the one in this browser. */
export const isApproved = (address: Address, network: Record<string, boolean>) => network[address.toRawString()] ?? savedList().some(x => (x.ok || x.made) && raw(x.address) === address.toRawString());
/** Removed by this wallet: here, or for all browsers by a record in the network. */
export const isRemoved = (address: Address, wallet: Address, network: Record<string, boolean>) =>
  network[address.toRawString()] === false || hiddenList(wallet).has(address.toRawString());

const hide = (wallet: Address, change: (list: Set<string>) => void) => {
  const list = hiddenList(wallet);
  change(list);
  write(HIDDEN, {...hiddenAll(), [wallet.toRawString()]: [...list]});
};
export function remove(address: Address, wallet: Address | null) {
  const key = address.toRawString();
  write(LIST, savedList().filter(x => raw(x.address) !== key));
  if (wallet) hide(wallet, list => void list.add(key));
  try { localStorage.removeItem(OLD); } catch { /* Storage is off */ }
  forget(address);
}
export const restore = (address: Address, wallet: Address) => hide(wallet, list => void list.delete(address.toRawString()));
