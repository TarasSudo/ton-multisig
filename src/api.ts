// Public data of the TON network from toncenter.com. Contract data is parsed and checked locally in multisig.ts.
import {Address, beginCell, Cell} from '@ton/core';
import {formKnown, learnForms} from './address';
import {readApprovals, type Approvals} from './approvals';
import {load, save} from './store';
import {OP, orderCode, orderData, parseMultisig, parseOrder, type MultisigState, type OrderState} from './multisig';

const BASE = 'https://toncenter.com/api/v3/';
// Without a key toncenter allows one request per second.
const SPACING = 1100;
let last = 0;
let busy = false;
const jobs: {run: () => Promise<void>; later: boolean}[] = [];
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function work() {
  if (busy) return;
  busy = true;
  while (jobs.length) {
    await sleep(Math.max(0, last + SPACING - Date.now()));
    // Chosen only now: what the screen waits for goes before background news.
    const next = jobs.findIndex(x => !x.later);
    await jobs.splice(Math.max(0, next), 1)[0].run();
  }
  busy = false;
}

/** path can be a function: it is called when the turn comes. later: nobody waits for this answer. */
function request(path: string | (() => string), init?: RequestInit, later = false): Promise<any> {
  return new Promise((resolve, reject) => {
    const run = async () => {
      const url = BASE + (typeof path === 'string' ? path : path());
      for (let attempt = 0; ; attempt++) {
        await sleep(Math.max(0, last + SPACING - Date.now()));
        last = Date.now();
        const response = await fetch(url, {...init, signal: AbortSignal.timeout(20_000), referrerPolicy: 'no-referrer'})
          .catch(() => null);
        if (response?.ok) {
          const data = await response.json();
          learnForms(data?.address_book);
          return data;
        }
        const retry = !response || response.status === 429 || response.status >= 500;
        if (!retry || attempt >= 4) throw Error('network');
        await sleep(400 * (attempt + 1));
      }
    };
    jobs.push({run: () => run().then(resolve, reject), later});
    void work();
  });
}

type Params = Record<string, string | number | boolean | string[]>;
const link = (path: string, params: Params) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) for (const x of [value].flat()) search.append(key, String(x));
  return path + '?' + search;
};
const query = (path: string, params: Params, later = false) => request(link(path, params), undefined, later);

export interface Account {active: boolean; balance: bigint; code: Cell | null; data: Cell | null}

// Accounts asked for while the queue is waiting share one request.
let batch: {list: Set<string>; answer: Promise<any>} | null = null;
const BATCH = 50;

export async function getAccounts(addresses: Address[]): Promise<Map<string, Account>> {
  const wanted = addresses.map(x => x.toRawString());
  if (!batch || new Set([...batch.list, ...wanted]).size > BATCH) {
    const list = new Set<string>();
    const mine = {list, answer: request(() => {
      if (batch === mine) batch = null;
      return link('accountStates', {address: [...list], include_boc: true});
    })};
    batch = mine;
  }
  for (const x of wanted) batch.list.add(x);
  const {accounts} = await batch.answer;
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

/** Learns which of the addresses are wallets, to show them in the UQ form. */
export async function askForms(addresses: Address[]): Promise<void> {
  const list = addresses.filter(x => !formKnown(x)).slice(0, BATCH);
  if (list.length) await getAccounts(list).catch(() => {});
}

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

/** Unix time when the order was created and when the multisig ran it. */
export interface Times {made?: number; ran?: number}
export interface OrderList {list: Order[]; results: Map<string, boolean>; times: Map<string, Times>}

const savedTimes = (multisig: Address) => new Map(load<[string, Times][]>('times', multisig)?.data ?? []);

const savedResults = (multisig: Address) => new Map(load<[string, boolean][]>('results', multisig)?.data ?? []);

export function savedOrders(multisig: Address): OrderList | null {
  const list = [...readSavedOrders(multisig).values()].sort(newestFirst);
  return list.length ? {list, results: savedResults(multisig), times: savedTimes(multisig)} : null;
}

const triedResults = new Map<string, number>();

export async function getOrderList(multisig: Address): Promise<OrderList> {
  const list = await getOrders(multisig);
  const results = savedResults(multisig), times = savedTimes(multisig);
  // Ask again only if some order has no result or date yet. Very old ones may never get it, so not more than a few times.
  const missing = list.filter(x => {
    const key = x.address.toRawString(), time = times.get(key);
    return x.sent ? !results.has(key) || !time?.ran : !time?.made;
  }).map(x => x.address.toRawString() + x.sent);
  const news = missing.filter(x => (triedResults.get(x) ?? 0) < 3);
  if (!news.length) return {list, results, times};
  for (const x of news) triedResults.set(x, (triedResults.get(x) ?? 0) + 1);
  const found = await getResults(multisig);
  return {list, results: found, times: savedTimes(multisig)};
}

export async function getOrders(multisig: Address): Promise<Order[]> {
  const {orders} = await query('multisig/orders', {
    multisig_address: multisig.toRawString(), limit: 50, sort: 'desc', parse_actions: false,
  }, true);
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
  const result = savedResults(multisig), times = savedTimes(multisig);
  const note = (order: string, time: Times) => { const key = Address.parse(order).toRawString(); times.set(key, {...times.get(key), ...time}); };
  for (const tx of transactions ?? []) {
    for (const m of tx.out_msgs ?? []) if (Number(m.opcode) === OP.init && m.destination && Number(tx.in_msg?.opcode) === OP.newOrder) note(m.destination, {made: tx.now});
    if (Number(tx.in_msg?.opcode) !== OP.execute || !tx.in_msg.source) continue;
    note(tx.in_msg.source, {ran: tx.now});
    const {compute_ph: compute, action} = tx.description ?? {};
    result.set(Address.parse(tx.in_msg.source).toRawString(), !!compute?.success && !!action?.success);
  }
  save('results', multisig, [...result]);
  save('times', multisig, [...times]);
  return result;
}

export interface Membership {address: Address; threshold: number; signers: number; signer: boolean; proposer: boolean}
const PAGE = 100;

/** Every multisig v2 that lists this wallet as a signer or a proposer. */
/** Lists that change rarely are not asked again on every page. */
export const RECENT = 10 * 60_000;
const recent = <T,>(kind: string, address: Address, age: number): T | null => {
  const saved = age ? load<T>(kind, address) : null;
  return saved && Date.now() - saved.time < age ? saved.data : null;
};

/** age: how old a saved answer may be. */
export async function findMultisigs(wallet: Address, age = 0): Promise<Membership[]> {
  const saved = recent<Membership[]>('found', wallet, age);
  if (saved) return saved;
  const has = (list: string[] | null) => (list ?? []).some(x => Address.parse(x).equals(wallet));
  const all = new Map<string, Membership>();
  for (let offset = 0; offset < 10 * PAGE; offset += PAGE) {
    const {multisigs} = await query('multisig/wallets', {wallet_address: wallet.toRawString(), limit: PAGE, offset, include_orders: false});
    for (const x of multisigs ?? []) {
      all.set(x.address, {address: Address.parse(x.address), threshold: x.threshold, signers: x.signers.length, signer: has(x.signers), proposer: has(x.proposers)});
    }
    if ((multisigs?.length ?? 0) < PAGE) break;
  }
  save('found', wallet, [...all.values()]);
  return [...all.values()];
}
export const savedFound = (wallet: Address) => load<Membership[]>('found', wallet)?.data ?? null;

export async function getApprovals(wallet: Address, age = 0): Promise<Approvals> {
  const saved = recent<Approvals>('approvals', wallet, age);
  if (saved) return saved;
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

/** Who created a multisig never changes, so the network is asked once. */
export const savedCreated = (wallet: Address) => load<Record<string, boolean>>('created', wallet)?.data ?? {};

/** The wallet whose message put the contract into the network. A plain top-up before that does not count. */
export function creatorOf(transactions: any[]): Address | null {
  const first = transactions.find(x => x?.end_status === 'active');
  return first && first.orig_status !== 'active' && first.in_msg?.source ? Address.parse(first.in_msg.source) : null;
}

export async function findCreated(wallet: Address, multisigs: Address[], onNews: () => void = () => {}): Promise<void> {
  for (const at of multisigs.filter(x => !(x.toRawString() in savedCreated(wallet))).slice(0, 20)) {
    const key = at.toRawString();
    try {
      const {transactions} = await query('transactions', {account: key, limit: 5, sort: 'asc'});
      save('created', wallet, {...savedCreated(wallet), [key]: !!creatorOf(transactions ?? [])?.equals(wallet)});
      onNews();
    } catch { /* Asked again next time */ }
  }
}

/** Creating a multisig is an approval too, until a later record takes it back. */
export function savedApprovals(wallet: Address): Approvals {
  const created = Object.entries(savedCreated(wallet)).filter(x => x[1]);
  return {...Object.fromEntries(created), ...load<Approvals>('approvals', wallet)?.data};
}
/** False while the answer about this multisig is still on its way. */
export const approvalKnown = (wallet: Address, multisig: Address) =>
  multisig.toRawString() in savedApprovals(wallet) || (!!load('approvals', wallet) && multisig.toRawString() in savedCreated(wallet));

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
  /** A Telegram gift. Only chooses the word on the screen: anyone can point to the same picture. */ gift?: boolean;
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

function aboutJetton(data: any, address: string) {
  const info = infoOf(data, address), master = Address.parse(address);
  const symbol = text(info?.symbol) || '?';
  const decimals = Number(info?.extra?.decimals ?? 9);
  return {
    master, symbol, name: text(info?.name), image: picture(info),
    decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 60 ? decimals : 9,
    // Copies of USDT and names that advertise a site are the most common tricks.
    scam: !!info?.is_scam || (/^usd[t₮т]$/i.test(symbol) && master.toRawString() !== USDT)
      || /https?:|t\.me|\.(org|com|net|io|app|xyz|site|top|vip|pro)\b/i.test(symbol + ' ' + text(info?.name)),
  };
}

function readJettons(data: any): Jetton[] {
  return each(data.jetton_wallets, x => {
    const jetton: Jetton = {
      wallet: Address.parse(x.address), owner: Address.parse(x.owner), balance: BigInt(x.balance), ...aboutJetton(data, x.jetton),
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
      gift: typeof x.content?.uri === 'string' && x.content.uri.startsWith('https://nft.fragment.com/gift/'),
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
  const w = raw(wallets, cache.jettons);
  // Saved by an older version of the site: without the mark of a gift.
  const n = items.map(x => x.toRawString()).filter(x => fresh || cache.nfts.get(x)?.gift === undefined);
  if (w.length) readJettons(await query('jetton/wallets', {address: w, limit: w.length}));
  if (n.length) readNfts(await query('nft/items', {address: n, limit: n.length}));
  return cache;
}
export type Names = typeof cache;

/** Names of one order, so that it opens with them after a reload. */
export function saveNames(order: Address, wallets: Address[], items: Address[]) {
  const pick = <T,>(list: Address[], from: Map<string, T>) => list.flatMap(x => from.get(x.toRawString()) ?? []);
  if (wallets.length + items.length) save('names', order, {jettons: pick(wallets, cache.jettons), nfts: pick(items, cache.nfts)});
}
export function savedNames(order: Address): Names {
  const saved = load<{jettons: Jetton[]; nfts: Nft[]}>('names', order)?.data;
  for (const x of saved?.jettons ?? []) if (!cache.jettons.has(x.wallet.toRawString())) cache.jettons.set(x.wallet.toRawString(), x);
  for (const x of saved?.nfts ?? []) if (!cache.nfts.has(x.address.toRawString())) cache.nfts.set(x.address.toRawString(), x);
  return cache;
}

/** kind: what the network says about the account now. domain: its .ton or t.me name. */
export interface About {kind: Kind | null; domain: string}
export type Kind = 'v5' | 'v4' | 'v3' | 'wallet' | 'telegram' | 'unknown' | 'multisig' | 'getgems' | 'sale';
export interface Move {time: number; from: Address; to: Address; comment: string}

function kindOf(interfaces: unknown): Kind | null {
  const x = Array.isArray(interfaces) ? interfaces.join(' ') : '';
  const version = /\bwallet_v([345])/.exec(x);
  // "Highload" is given to many different contracts that only look alike, so it says nothing certain.
  return version ? 'v' + version[1] as Kind : /\btg_wallet\b/.test(x) ? 'telegram' : /wallet_highload/.test(x) ? 'unknown' : /multisig/.test(x) ? 'multisig'
    : /getgems/.test(x) ? 'getgems' : /nft_(sale|auction)/.test(x) ? 'sale' : /\bwallet_/.test(x) ? 'wallet' : null;
}

/** Name of a t.me domain, for a link. */
export const telegramName = (domain: string) => /^([a-z0-9_]{4,32})\.t\.me$/i.exec(domain)?.[1] ?? '';

const telegramNames = new Map<string, Promise<string>>();
/** The Telegram name that a wallet owns and points to itself. Anyone can point a name of their own to a stranger, those are skipped. */
export function getTelegramName(wallet: Address): Promise<string> {
  const raw = wallet.toRawString();
  let answer = telegramNames.get(raw);
  if (!answer) {
    answer = query('dns/records', {wallet: raw, limit: 50}, true).then(({records}) => {
      const own = (x: string | null) => !!x && Address.parse(x).equals(wallet);
      return each(records, x => own(x.nft_item_owner) && own(x.dns_wallet) ? telegramName(x.domain) : '').find(Boolean) ?? '';
    }).catch(() => { telegramNames.delete(raw); return ''; });
    telegramNames.set(raw, answer);
  }
  return answer;
}

/** The last transfers of one NFT, newest first. Aborted ones did not move it. */
export async function getNftHistory(item: Address): Promise<{moves: Move[]; about: Map<string, About>}> {
  const data = await query('nft/transfers', {item_address: item.toRawString(), limit: 50, sort: 'desc'});
  const about = new Map(Object.entries<any>(data.address_book ?? {}).map(([raw, x]) =>
    [raw.toLowerCase(), {kind: kindOf(x?.interfaces), domain: text(x?.domain)}] as const));
  return {about, moves: each((data.nft_transfers ?? []).filter((x: any) => !x?.transaction_aborted), x => ({
    time: Number(x.transaction_now), from: Address.parse(x.old_owner), to: Address.parse(x.new_owner),
    // A stranger wrote it: direction marks and control characters are removed.
    comment: text(x.decoded_forward_payload?.comment),
  }))};
}

/** One line of the history: what came to the multisig or left it. */
export interface Happened {
  id: string; time: number; ok: boolean; out: boolean;
  /** order: it ran without sending anything. other: named by the network only. */
  kind: 'ton' | 'jetton' | 'nft' | 'order' | 'other';
  amount: bigint; decimals: number; name: string; image: string | null;
  nft: Address | null; other: Address | null; comment: string;
  /** The order that did it. */ order: bigint | null;
  /** Hash of the transaction for the explorer. */ tx: string;
  /** Dust and fakes, mostly advertising. */ small: boolean;
}

export const DUST = 10_000_000n;
export const HISTORY_PAGE = 20;
const HISTORY_KEEP = 300;
/** Newest first and without gaps. more: the network has older ones. */
export interface Actions {actions: any[]; metadata: Record<string, any>; more: boolean}

const DETAILS = ['source', 'destination', 'value', 'comment', 'encrypted', 'is_encrypted_comment', 'order_seqno', 'asset', 'sender', 'receiver', 'amount',
  'old_owner', 'new_owner', 'nft_item', 'nft_collection'];
/** Only what the history shows, so that much of it fits into the browser. */
export function slimActions(data: any): Actions {
  const actions = (data.actions ?? []).filter((x: any) => x?.action_id).map((x: any) => ({
    action_id: x.action_id, trace_id: x.trace_id, type: x.type, success: x.success, end_utime: x.end_utime, transactions: x.transactions?.slice(0, 1),
    ...x.finality && x.finality !== 'finalized' && {early: true},
    details: Object.fromEntries(DETAILS.filter(k => x.details?.[k] != null).map(k => [k, x.details[k]])),
  }));
  const metadata: Actions['metadata'] = {};
  for (const {details: d} of actions) for (const key of [d.asset, d.nft_item, d.nft_collection]) {
    const info = infoOf(data, key ?? null);
    if (info) metadata[key] = {token_info: [{type: info.type, symbol: info.symbol, name: info.name, is_scam: info.is_scam,
      extra: {decimals: info.extra?.decimals, _image_small: info.extra?._image_small}}]};
  }
  return {actions, metadata, more: (data.actions ?? []).length >= HISTORY_PAGE};
}

export function joinActions(newer: Actions, older: Actions): Actions {
  const seen = new Set(newer.actions.map(x => x.action_id));
  return {actions: [...newer.actions, ...older.actions.filter(x => !seen.has(x.action_id))], metadata: {...older.metadata, ...newer.metadata}, more: older.more};
}

const readActions = async (owner: Address, offset: number) =>
  slimActions(await query('actions', {account: owner.toRawString(), limit: HISTORY_PAGE, offset, sort: 'desc'}));

function keepActions(owner: Address, all: Actions) {
  // One that is not final yet may still change, so it is asked again.
  const last = all.actions.map(x => !!x.early).lastIndexOf(true);
  const actions = all.actions.slice(last + 1), kept = actions.slice(0, HISTORY_KEEP);
  save('history', owner, {actions: kept, metadata: all.metadata, more: all.more || kept.length < actions.length});
  return all;
}
export const savedActions = (owner: Address) => load<Actions>('history', owner)?.data ?? null;

/** Reads only what happened after the saved part. */
export async function newActions(owner: Address, page: (offset: number) => Promise<Actions> = offset => readActions(owner, offset)): Promise<Actions> {
  const old = savedActions(owner), known = new Set(old?.actions.map(x => x.action_id));
  let fresh = await page(0);
  if (!old) return keepActions(owner, fresh);
  for (let i = 1; fresh.more && !fresh.actions.some(x => known.has(x.action_id)); i++) {
    // Too much is new: the old part would leave a gap, so it is dropped.
    if (i === 5) return keepActions(owner, fresh);
    fresh = joinActions(fresh, await page(i * HISTORY_PAGE));
  }
  return keepActions(owner, joinActions(fresh, old));
}

export async function olderActions(owner: Address, all: Actions): Promise<Actions> {
  return keepActions(owner, joinActions(all, await readActions(owner, all.actions.length)));
}

export function readHistory(owner: Address, data: {actions?: any[]; metadata?: any}): Happened[] {
  const at = (x: unknown) => typeof x === 'string' ? Address.parse(x) : null;
  const actions = data.actions ?? [], runs = new Map<string, bigint>();
  for (const x of actions) if (x?.type === 'multisig_execute' && at(x.details?.destination)?.equals(owner)) runs.set(x.trace_id, BigInt(x.details.order_seqno));
  const list = each(actions, (x): Happened | null => {
    const d = x.details ?? {}, type = String(x.type);
    const line = (kind: Happened['kind'], from: Address | null, to: Address | null, more: Partial<Happened>): Happened | null => {
      const out = !!from?.equals(owner);
      if (!out && !to?.equals(owner)) return null;
      return {
        id: String(x.action_id), time: Number(x.end_utime), ok: x.success !== false, out, kind, amount: 0n, decimals: 9, name: '', image: null, nft: null,
        other: out ? to : from, comment: d.encrypted || d.is_encrypted_comment ? '' : text(d.comment), order: out ? runs.get(x.trace_id) ?? null : null,
        tx: hex(x.transactions?.[0]), small: false, ...more,
      };
    };
    if (type === 'multisig_execute') return line('order', at(d.source), at(d.destination), {order: BigInt(d.order_seqno), other: null});
    // Orders have a list of their own, and a new contract is not a payment.
    if (type.startsWith('multisig_') || type === 'contract_deploy') return null;
    if (type === 'jetton_transfer') {
      const {symbol, decimals, image, scam} = aboutJetton(data, d.asset), from = at(d.sender);
      return line('jetton', from, at(d.receiver), {amount: BigInt(d.amount), name: symbol, decimals, image, small: scam && !from?.equals(owner)});
    }
    if (type === 'nft_transfer') {
      const info = infoOf(data, d.nft_item), from = at(d.old_owner);
      const scam = !!info?.is_scam || !!infoOf(data, d.nft_collection)?.is_scam;
      return line('nft', from, at(d.new_owner), {name: text(info?.name) || 'NFT', image: picture(info), nft: at(d.nft_item), small: scam && !from?.equals(owner)});
    }
    if (d.source && d.destination && /^\d+$/.test(String(d.value))) {
      const from = at(d.source), amount = BigInt(d.value);
      return line('ton', from, at(d.destination), {amount, name: 'TON', small: amount < DUST && !from?.equals(owner)});
    }
    return {...line('other', owner, null, {})!, name: type.replace(/_/g, ' ')};
  }).filter(x => x !== null);
  // The line of an order is needed only when nothing else tells about it, or when it failed.
  const told = new Set(list.filter(x => x.kind !== 'order' && x.order !== null).map(x => x.order));
  return list.filter(x => x.kind !== 'order' || !x.ok || !told.has(x.order)).sort((a, b) => b.time - a.time);
}

export interface Known {address: Address; /** Orders that paid this address */ count: number; time: number; /** Of the last transfer */ comment: string}
/** Whom the multisig itself has paid successfully: the most frequent first, the latest one always among them.
 *  Senders never get here, so nobody can slip in a lookalike address by sending dust. */
export function paidBefore(list: Happened[], max = 5): Known[] {
  const known = new Map<string, Known & {orders: Set<string>}>();
  for (const x of [...list].sort((a, b) => b.time - a.time)) {
    if (!x.out || !x.ok || !x.other || (x.kind !== 'ton' && x.kind !== 'jetton' && x.kind !== 'nft')) continue;
    const key = x.other.toRawString();
    if (!known.has(key)) known.set(key, {address: x.other, count: 0, time: x.time, comment: x.comment, orders: new Set()});
    // Five NFTs of one order are one time.
    known.get(key)!.orders.add(x.order === null ? x.id : 'order' + x.order);
  }
  const all = [...known.values()].map(({orders, ...x}) => ({...x, count: orders.size})), last = all[0];
  const top = all.sort((a, b) => b.count - a.count || b.time - a.time).slice(0, max);
  return last && !top.includes(last) ? [...top.slice(0, max - 1), last] : top;
}

const hex = (base64: unknown) => {
  try { return typeof base64 === 'string' ? [...atob(base64)].map(x => x.charCodeAt(0).toString(16).padStart(2, '0')).join('') : ''; } catch { return ''; }
};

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
