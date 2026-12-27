// Public data of the TON network from toncenter.com. Contract data is parsed and checked locally in multisig.ts.
import {Address, beginCell, Cell} from '@ton/core';
import {readApprovals, type Approvals} from './approvals';
import {load, save} from './store';
import {OP, orderCode, orderData, parseMultisig, parseOrder, type MultisigState, type OrderState} from './multisig';

const BASE = 'https://toncenter.com/api/v3/';
// Without a key toncenter allows one request per second.
const SPACING = 1100;
let queue: Promise<unknown> = Promise.resolve();
let last = 0;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function request(path: string, init?: RequestInit): Promise<any> {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      await sleep(Math.max(0, last + SPACING - Date.now()));
      last = Date.now();
      const response = await fetch(BASE + path, {...init, signal: AbortSignal.timeout(20_000), referrerPolicy: 'no-referrer'})
        .catch(() => null);
      if (response?.ok) return response.json();
      const retry = !response || response.status === 429 || response.status >= 500;
      if (!retry || attempt >= 4) throw Error('network');
      await sleep(400 * (attempt + 1));
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

const query = (path: string, params: Record<string, string | number | boolean | string[]>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) for (const x of [value].flat()) search.append(key, String(x));
  return request(path + '?' + search);
};

export interface Account {active: boolean; balance: bigint; code: Cell | null; data: Cell | null}

export async function getAccounts(addresses: Address[]): Promise<Map<string, Account>> {
  const {accounts} = await query('accountStates', {address: addresses.map(x => x.toRawString()), include_boc: true});
  const result = new Map<string, Account>();
  for (const a of accounts ?? []) {
    result.set(Address.parse(a.address).toRawString(), {
      active: a.status === 'active',
      balance: BigInt(a.balance ?? 0),
      code: a.code_boc ? Cell.fromBase64(a.code_boc) : null,
      data: a.data_boc ? Cell.fromBase64(a.data_boc) : null,
    });
  }
  return result;
}

export interface Multisig extends MultisigState {address: Address; balance: bigint}

export async function getMultisig(address: Address): Promise<Multisig> {
  const account = (await getAccounts([address])).get(address.toRawString());
  if (!account?.active || !account.code || !account.data) throw Error('notActive');
  const result = {...parseMultisig(account.code, account.data), address, balance: account.balance};
  save('state', address, result);
  return result;
}
export const savedMultisig = (address: Address) => load<Multisig>('state', address)?.data ?? null;

export interface Order extends OrderState {balance: bigint}

/** null while the order is not in the network yet. */
export async function getOrder(multisig: Address, address: Address): Promise<Order | null> {
  const account = (await getAccounts([address])).get(address.toRawString());
  if (!account?.active || !account.code || !account.data) return null;
  return {...parseOrder(multisig, address, account.code, account.data), balance: account.balance};
}

const newestFirst = (a: Order, b: Order) => a.seqno < b.seqno ? 1 : -1;

function readSavedOrders(multisig: Address): Map<string, Order> {
  const result = new Map<string, Order>();
  for (const x of load<{address: Address; balance: bigint; data: string}[]>('orders', multisig)?.data ?? []) {
    try {
      result.set(x.address.toRawString(), {...parseOrder(multisig, x.address, orderCode, Cell.fromBase64(x.data)), balance: x.balance});
    } catch { /* Damaged: it will be read again */ }
  }
  return result;
}

export interface OrderList {list: Order[]; results: Map<string, boolean>}

const savedResults = (multisig: Address) => new Map(load<[string, boolean][]>('results', multisig)?.data ?? []);

export function savedOrders(multisig: Address): OrderList | null {
  const list = [...readSavedOrders(multisig).values()].sort(newestFirst);
  return list.length ? {list, results: savedResults(multisig)} : null;
}

const triedResults = new Map<string, number>();

export async function getOrderList(multisig: Address): Promise<OrderList> {
  const list = await getOrders(multisig);
  const results = savedResults(multisig);
  // Ask again only if some order has no result yet. Very old ones may never get it, so not more than a few times.
  const missing = list.filter(x => x.sent && !results.has(x.address.toRawString())).map(x => x.address.toRawString());
  const news = missing.filter(x => (triedResults.get(x) ?? 0) < 3);
  if (!news.length) return {list, results};
  for (const x of news) triedResults.set(x, (triedResults.get(x) ?? 0) + 1);
  return {list, results: await getResults(multisig)};
}

export async function getOrders(multisig: Address): Promise<Order[]> {
  const {orders} = await query('multisig/orders', {
    multisig_address: multisig.toRawString(), limit: 50, sort: 'desc', parse_actions: false,
  });
  const addresses = (orders ?? []).map((x: any) => Address.parse(x.address)) as Address[];
  // An order that was sent for execution never changes again, so only new and waiting ones are read.
  const known = readSavedOrders(multisig);
  const fresh = addresses.filter(x => !known.get(x.toRawString())?.sent);
  const accounts = fresh.length ? await getAccounts(fresh) : new Map<string, Account>();
  const list = addresses.flatMap(address => {
    const old = known.get(address.toRawString());
    if (old?.sent) return [old];
    const a = accounts.get(address.toRawString());
    try {
      return a?.code && a.data ? [{...parseOrder(multisig, address, a.code, a.data), balance: a.balance}] : [];
    } catch {
      return []; // Not initialised, or not an order of this multisig
    }
  });
  save('orders', multisig, list.map(x => ({address: x.address, balance: x.balance, data: orderData(multisig, x).toBoc().toString('base64')})));
  return list.sort(newestFirst);
}

/** Whether each recent order really ran: the multisig can still refuse it or run out of TON. */
export async function getResults(multisig: Address): Promise<Map<string, boolean>> {
  const {transactions} = await query('transactions', {account: multisig.toRawString(), limit: 100, sort: 'desc'});
  const result = savedResults(multisig);
  for (const tx of transactions ?? []) {
    if (Number(tx.in_msg?.opcode) !== OP.execute || !tx.in_msg.source) continue;
    const {compute_ph: compute, action} = tx.description ?? {};
    result.set(Address.parse(tx.in_msg.source).toRawString(), !!compute?.success && !!action?.success);
  }
  save('results', multisig, [...result]);
  return result;
}

export interface Membership {address: Address; threshold: number; signers: number; signer: boolean; proposer: boolean}
const PAGE = 100;

/** Every multisig v2 that lists this wallet as a signer or a proposer. */
export async function findMultisigs(wallet: Address): Promise<Membership[]> {
  const has = (list: string[] | null) => (list ?? []).some(x => Address.parse(x).equals(wallet));
  const all = new Map<string, Membership>();
  for (let offset = 0; offset < 10 * PAGE; offset += PAGE) {
    const {multisigs} = await query('multisig/wallets', {wallet_address: wallet.toRawString(), limit: PAGE, offset, include_orders: false});
    for (const x of multisigs ?? []) {
      all.set(x.address, {address: Address.parse(x.address), threshold: x.threshold, signers: x.signers.length, signer: has(x.signers), proposer: has(x.proposers)});
    }
    if ((multisigs?.length ?? 0) < PAGE) break;
  }
  return [...all.values()];
}

export async function getApprovals(wallet: Address): Promise<Approvals> {
  const raw = wallet.toRawString(), all: any[] = [];
  for (let offset = 0; offset < 5000; offset += 500) {
    const {messages} = await query('messages', {source: raw, destination: raw, opcode: '0x00000000', limit: 500, offset, sort: 'desc'});
    all.push(...messages ?? []);
    if ((messages?.length ?? 0) < 500) break;
  }
  const result = readApprovals(wallet, all);
  save('approvals', wallet, result);
  return result;
}
export const savedApprovals = (wallet: Address) => load<Approvals>('approvals', wallet)?.data ?? {};

export async function getBalances(addresses: Address[]): Promise<Map<string, bigint>> {
  const result = new Map<string, bigint>();
  for (let i = 0; i < addresses.length; i += 50) {
    for (const [key, x] of await getAccounts(addresses.slice(i, i + 50))) result.set(key, x.balance);
  }
  return result;
}

// ---------- Tokens and NFTs ----------

const USDT = Address.parse('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs').toRawString();

export interface Jetton {
  wallet: Address; owner: Address; master: Address; balance: bigint;
  symbol: string; name: string; decimals: number; image: string | null; scam: boolean;
}
export interface Nft {
  address: Address; owner: Address | null; name: string; collection: string; collectionAddress: Address | null;
  image: string | null; scam: boolean;
}

const cache = {jettons: new Map<string, Jetton>(), nfts: new Map<string, Nft>()};
const text = (value: unknown) => typeof value === 'string' ? value.replace(/[\p{C}]/gu, '').trim().slice(0, 80) : '';
const picture = (info: any): string | null => {
  const url = info?.extra?._image_small;
  return typeof url === 'string' && url.startsWith('https://proxy.toncenter.com/') ? url : null;
};
const infoOf = (data: any, address: string | null) =>
  address ? data.metadata?.[address]?.token_info?.find((x: any) => x.valid !== false && x.type !== 'jetton_wallets') : undefined;

/** Tokens and NFTs come from strangers: a broken entry is skipped and the rest is still shown. */
const each = <T,>(list: any[] | null | undefined, read: (x: any) => T): T[] => (list ?? []).flatMap(x => {
  try { return [read(x)]; } catch { return []; }
});

function readJettons(data: any): Jetton[] {
  return each(data.jetton_wallets, x => {
    const info = infoOf(data, x.jetton);
    const master = Address.parse(x.jetton);
    const symbol = text(info?.symbol) || '?';
    const decimals = Number(info?.extra?.decimals ?? 9);
    const jetton: Jetton = {
      wallet: Address.parse(x.address), owner: Address.parse(x.owner), master, balance: BigInt(x.balance),
      symbol, name: text(info?.name), image: picture(info),
      decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 60 ? decimals : 9,
      // Copies of USDT and names that advertise a site are the most common tricks.
      scam: !!info?.is_scam || (/^usd[t₮т]$/i.test(symbol) && master.toRawString() !== USDT)
        || /https?:|t\.me|\.(org|com|net|io|app|xyz|site|top|vip|pro)\b/i.test(symbol + ' ' + text(info?.name)),
    };
    cache.jettons.set(jetton.wallet.toRawString(), jetton);
    return jetton;
  });
}

function readNfts(data: any): Nft[] {
  return each((data.nft_items ?? []).filter((x: any) => x?.init), x => {
    const info = infoOf(data, x.address), collection = infoOf(data, x.collection_address);
    const nft: Nft = {
      address: Address.parse(x.address), owner: x.owner_address ? Address.parse(x.owner_address) : null,
      name: text(info?.name) || text(x.content?.domain) || text(x.content?.name) || 'NFT',
      collection: text(collection?.name) || text(x.collection?.collection_content?.name),
      collectionAddress: x.collection_address ? Address.parse(x.collection_address) : null,
      image: picture(info), scam: !!info?.is_scam || !!collection?.is_scam,
    };
    cache.nfts.set(nft.address.toRawString(), nft);
    return nft;
  });
}

const byScam = (a: {scam: boolean}, b: {scam: boolean}) => Number(a.scam) - Number(b.scam);

/** A list younger than this is shown without asking the network again. */
const FRESH = 60_000;
const changedAt = new Map<string, number>();
/** Called after an order: the next look at the assets asks the network. */
export const assetsChanged = (owner: Address) => void changedAt.set(owner.toRawString(), Date.now());

const savedAssets = <T,>(kind: string) => (owner: Address): T[] | null => load<T[]>(kind, owner)?.data ?? null;
export const savedJettons = savedAssets<Jetton>('jettons');
export const savedNfts = savedAssets<Nft>('nfts');

/** One request brings the current list. A list built from transactions could miss NFTs that arrived without a notice. */
async function assets<T extends {scam: boolean}>(kind: string, owner: Address, force: boolean, page: number,
  read: (offset: number) => Promise<any>, parse: (data: any) => T[]): Promise<T[]> {
  const saved = load<T[]>(kind, owner);
  if (!force && saved && Date.now() - saved.time < FRESH && saved.time > (changedAt.get(owner.toRawString()) ?? 0)) return saved.data;
  const list: T[] = [];
  for (let offset = 0, count = page; count === page; offset += page) {
    const data = await read(offset);
    count = (data[kind === 'nfts' ? 'nft_items' : 'jetton_wallets'] ?? []).length;
    list.push(...parse(data));
  }
  list.sort(byScam);
  save(kind, owner, list);
  return list;
}

export const getJettons = (owner: Address, force = false) => assets('jettons', owner, force, 200, offset =>
  query('jetton/wallets', {owner_address: owner.toRawString(), exclude_zero_balance: true, limit: 200, offset}), readJettons);

export const getNfts = (owner: Address, force = false) => assets('nfts', owner, force, 500, offset =>
  query('nft/items', {owner_address: owner.toRawString(), limit: 500, offset}),
data => readNfts(data).filter(x => x.owner?.equals(owner)));

/** Names for the addresses inside an order. A missing entry means the contract is not a token or NFT. */
export async function describe(wallets: Address[], items: Address[], fresh = false) {
  const raw = (list: Address[], known: Map<string, unknown>) => list.map(x => x.toRawString()).filter(x => fresh || !known.has(x));
  const w = raw(wallets, cache.jettons), n = raw(items, cache.nfts);
  if (w.length) readJettons(await query('jetton/wallets', {address: w, limit: w.length}));
  if (n.length) readNfts(await query('nft/items', {address: n, limit: n.length}));
  return cache;
}
export type Names = typeof cache;

// ---------- Get-methods ----------

type StackItem = {type: string; value: any};

async function runGet(address: Address, method: string, stack: StackItem[]): Promise<StackItem[]> {
  const result = await request('runGetMethod', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({address: address.toRawString(), method, stack}),
  });
  if (result.exit_code !== 0 && result.exit_code !== 1) throw Error('getMethod');
  return result.stack;
}

/** The least TON a new order has to bring, by the contract itself. */
export async function getEstimate(multisig: Address, order: Cell, expiresAt: number): Promise<bigint> {
  const stack = await runGet(multisig, 'get_order_estimate', [
    {type: 'cell', value: order.toBoc().toString('base64')}, {type: 'num', value: '0x' + expiresAt.toString(16)},
  ]);
  return BigInt(stack[0].value);
}

const TON_DOMAINS = Address.parse('EQC3dNlesgVD8YbAazcauIrXBPfiVhMMr5YYk2in0Mtsz0Bz');
// sha256("wallet"): the DNS record that holds the address for transfers.
const WALLET_RECORD = '0xe8d44050873dba865aa7c170ab4cce64d90839a34dcfd6cf71d14e0205443b1b';

export const isDomain = (value: string) => /^([a-z0-9-]{1,126}\.){1,4}ton$/i.test(value.trim());

/** Asks the domain contracts directly. null: the domain has no wallet address. */
export async function resolveDomain(domain: string): Promise<Address | null> {
  const labels = domain.trim().toLowerCase().split('.').slice(0, -1).reverse();
  let rest = Buffer.from(labels.join('\0') + '\0', 'ascii');
  let resolver = TON_DOMAINS;
  for (let i = 0; i < 6; i++) {
    const name = beginCell().storeBuffer(rest).endCell().toBoc().toString('base64');
    const stack = await runGet(resolver, 'dnsresolve', [{type: 'slice', value: name}, {type: 'num', value: WALLET_RECORD}])
      .catch(e => { if ((e as Error).message === 'getMethod') return null; throw e; });
    const bits = stack ? Number(BigInt(stack[0].value)) : 0;
    if (!stack || !bits || bits % 8 || typeof stack[1]?.value !== 'string') return null;
    const s = Cell.fromBase64(stack[1].value).beginParse();
    if (s.remainingBits < 16) return null;
    const tag = s.loadUint(16);
    if (bits === rest.length * 8) return tag === 0x9fd3 ? s.loadAddress() : null;
    if (tag !== 0xba93) return null;
    resolver = s.loadAddress();
    rest = rest.subarray(bits / 8);
  }
  return null;
}
