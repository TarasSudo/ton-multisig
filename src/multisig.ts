// Everything that is read from or written to the multisig v2 contracts. No network and no page here,
// so the same code runs in the site and in the emulator tests.
// Contract: https://github.com/ton-blockchain/multisig-contract-v2
import {
  Address, beginCell, Cell, contractAddress, Dictionary, internal, loadMessageRelaxed, storeMessageRelaxed, toNano,
} from '@ton/core';
import {MULTISIG_CODE, ORDER_CODE} from './code';

export const multisigCode = Cell.fromBase64(MULTISIG_CODE);
export const orderCode = Cell.fromBase64(ORDER_CODE);

export const OP = {
  newOrder: 0xf718510f,
  /** From the multisig to a new order. */
  init: 0x9c73fba2,
  execute: 0x75097f5d,
  approve: 0xa762230f,
  sendMessage: 0xf1381e5b,
  updateParams: 0x1d0cfbd3,
  jettonTransfer: 0x0f8a7ea5,
  nftTransfer: 0x5fcc3d14,
};

/** Sent with a new order. What is left after the order runs goes to the multisig. */
export const ORDER_VALUE = toNano('0.2');
/** Sent with a new multisig. What is left after deployment stays on it for storage. */
export const CREATE_VALUE = toNano('0.1');
/**
 * The creation carries it itself. Orders and signatures with any extra data are refused by the contract,
 * so with them it goes to the multisig as a separate message of NOTE_VALUE.
 */
export const SITE_COMMENT = 'Powered by tarassudo.github.io/ton-multisig';
export const NOTE_VALUE = toNano('0.001');
export const siteBody = () => comment(SITE_COMMENT);
/** Sent with an approval. The change returns to the signer. */
export const APPROVE_VALUE = toNano('0.1');
/** Sent by the multisig with every token or NFT transfer. The change comes back. */
export const JETTON_GAS = toNano('0.1');
export const NFT_GAS = toNano('0.05');
/** Network fees the multisig pays itself, rounded up: per message and once per order. */
const MESSAGE_FEE = toNano('0.002');
const RUN_FEE = toNano('0.005');
/** Keeps the request small enough for wallets and the TON Connect bridge. */
export const MAX_ACTIONS = 40;
export const ORDER_LIFETIME = 30 * 24 * 60 * 60;

const addressDict = () => Dictionary.empty(Dictionary.Keys.Uint(8), Dictionary.Values.Address());
const toDict = (list: Address[]) => {
  const dict = addressDict();
  list.forEach((address, i) => dict.set(i, address));
  return dict;
};
const fromDict = (cell: Cell | null): Address[] => {
  if (!cell) return [];
  const dict = Dictionary.loadDirect(Dictionary.Keys.Uint(8), Dictionary.Values.Address(), cell);
  const keys = dict.keys().sort((a, b) => a - b);
  // The contract refuses gaps too. An index is part of an approval, so it must match the position.
  if (keys.some((key, i) => key !== i)) throw Error('Invalid signer list');
  return keys.map(key => dict.get(key)!);
};

export interface MultisigState {
  /** Number the contract expects for the next order. null: any unused number is accepted. */
  nextSeqno: bigint | null;
  threshold: number;
  signers: Address[];
  proposers: Address[];
}

export function multisigData(state: MultisigState): Cell {
  return beginCell()
    .storeUint(state.nextSeqno ?? 0n, 256)
    .storeUint(state.threshold, 8)
    .storeRef(beginCell().storeDictDirect(toDict(state.signers)))
    .storeUint(state.signers.length, 8)
    .storeDict(toDict(state.proposers))
    .storeBit(state.nextSeqno === null)
    .endCell();
}

export function parseMultisig(code: Cell, data: Cell): MultisigState {
  if (!code.equals(multisigCode)) throw Error('notMultisig');
  const s = data.beginParse();
  const seqno = s.loadUintBig(256);
  const threshold = s.loadUint(8);
  const signers = fromDict(s.loadRef());
  const count = s.loadUint(8);
  const proposers = fromDict(s.loadMaybeRef());
  const anySeqno = s.loadBit();
  s.endParse();
  if (count !== signers.length || threshold < 1 || threshold > count) throw Error('Invalid multisig data');
  return {nextSeqno: anySeqno ? null : seqno, threshold, signers, proposers};
}

export function orderAddress(multisig: Address, seqno: bigint): Address {
  const data = beginCell().storeAddress(multisig).storeUint(seqno, 256).endCell();
  return contractAddress(0, {code: orderCode, data});
}

export interface OrderState {
  address: Address;
  seqno: bigint;
  threshold: number;
  /** Sent to the multisig for execution. Says nothing about the result there. */
  sent: boolean;
  signers: Address[];
  approvals: boolean[];
  approvalsNum: number;
  expiresAt: number;
  body: Cell;
}

/** The contract data of an order, the reverse of parseOrder. */
export function orderData(multisig: Address, o: OrderState): Cell {
  const mask = o.approvals.reduce((sum, yes, i) => yes ? sum | (1n << BigInt(i)) : sum, 0n);
  return beginCell()
    .storeAddress(multisig).storeUint(o.seqno, 256)
    .storeUint(o.threshold, 8).storeBit(o.sent).storeRef(beginCell().storeDictDirect(toDict(o.signers)))
    .storeUint(mask, 256).storeUint(o.approvalsNum, 8).storeUint(o.expiresAt, 48).storeRef(o.body)
    .endCell();
}

/** Also proves that the order belongs to this multisig: its address is derived from both. */
export function parseOrder(multisig: Address, address: Address, code: Cell, data: Cell): OrderState {
  if (!code.equals(orderCode)) throw Error('Not a multisig order');
  const s = data.beginParse();
  const owner = s.loadAddress();
  const seqno = s.loadUintBig(256);
  if (!owner.equals(multisig) || !orderAddress(multisig, seqno).equals(address)) throw Error('Order of another multisig');
  const threshold = s.loadUint(8);
  const sent = s.loadBit();
  const signers = fromDict(s.loadRef());
  const mask = s.loadUintBig(256);
  const approvalsNum = s.loadUint(8);
  const expiresAt = s.loadUint(48);
  const body = s.loadRef();
  s.endParse();
  return {
    address, seqno, threshold, sent, signers, approvalsNum, expiresAt, body,
    approvals: signers.map((_, i) => ((mask >> BigInt(i)) & 1n) === 1n),
  };
}

// ---------- Building ----------

function comment(text: string): Cell {
  return beginCell().storeUint(0, 32).storeStringTail(text).endCell();
}

function message(to: Address, value: bigint, bounce: boolean, body: Cell | undefined, mode: number): Cell {
  const cell = beginCell().store(storeMessageRelaxed(internal({to, value, bounce, body}))).endCell();
  return beginCell().storeUint(OP.sendMessage, 32).storeUint(mode, 8).storeRef(cell).endCell();
}

/** amount null sends the whole balance at the moment the order runs. It has to be the last action. */
export function tonAction(to: Address, amount: bigint | null, bounce: boolean, text = ''): Cell {
  return message(to, amount ?? 0n, bounce, text ? comment(text) : undefined, amount === null ? 128 : 1);
}

// The receiver is notified with 1 nanoton, as usual for wallets.
const NOTIFY = 1n;

export function jettonAction(wallet: Address, amount: bigint, to: Address, change: Address, text = ''): Cell {
  const body = beginCell()
    .storeUint(OP.jettonTransfer, 32).storeUint(0, 64)
    .storeCoins(amount).storeAddress(to).storeAddress(change)
    .storeMaybeRef(null).storeCoins(NOTIFY)
    .storeMaybeRef(text ? comment(text) : null)
    .endCell();
  return message(wallet, JETTON_GAS, true, body, 1);
}

export function nftAction(item: Address, to: Address, change: Address, text = ''): Cell {
  const body = beginCell()
    .storeUint(OP.nftTransfer, 32).storeUint(0, 64)
    .storeAddress(to).storeAddress(change)
    .storeMaybeRef(null).storeCoins(NOTIFY)
    .storeMaybeRef(text ? comment(text) : null)
    .endCell();
  return message(item, NFT_GAS, true, body, 1);
}

export function paramsAction(threshold: number, signers: Address[], proposers: Address[]): Cell {
  if (!signers.length || signers.length > 255 || threshold < 1 || threshold > signers.length) throw Error('Invalid parameters');
  if (new Set(signers.map(String)).size !== signers.length) throw Error('Repeated signer');
  return beginCell()
    .storeUint(OP.updateParams, 32).storeUint(threshold, 8)
    .storeRef(beginCell().storeDictDirect(toDict(signers)))
    .storeDict(toDict(proposers))
    .endCell();
}

export function packOrder(actions: Cell[]): Cell {
  if (!actions.length || actions.length > MAX_ACTIONS) throw Error('Invalid number of actions');
  const dict = Dictionary.empty(Dictionary.Keys.Uint(8), Dictionary.Values.Cell());
  actions.forEach((action, i) => dict.set(i, action));
  return beginCell().storeDictDirect(dict).endCell();
}

export function roleOf(state: MultisigState, who: Address): {signer: boolean; index: number} | null {
  const i = state.signers.findIndex(x => x.equals(who));
  if (i >= 0) return {signer: true, index: i};
  const j = state.proposers.findIndex(x => x.equals(who));
  return j >= 0 ? {signer: false, index: j} : null;
}

export function newOrderBody(order: Cell, seqno: bigint, role: {signer: boolean; index: number}, expiresAt: number): Cell {
  return beginCell()
    .storeUint(OP.newOrder, 32).storeUint(0, 64)
    .storeUint(seqno, 256).storeBit(role.signer).storeUint(role.index, 8)
    .storeUint(expiresAt, 48).storeRef(order)
    .endCell();
}

export function approveBody(index: number): Cell {
  return beginCell().storeUint(OP.approve, 32).storeUint(0, 64).storeUint(index, 8).endCell();
}

// ---------- Reading an order back ----------
// The review screen is drawn from the finished cell, not from the form, so it shows what will be signed.

// comment null: the receiver gets data that is not a text. optional: if the action fails, the others still run.

export type Action = {optional?: boolean} & (
  | {kind: 'ton'; to: Address; bounce: boolean; amount: bigint | null; comment: string}
  | {kind: 'jetton'; wallet: Address; amount: bigint; to: Address; change: Address | null; gas: bigint; forward: bigint; comment: string | null}
  | {kind: 'nft'; item: Address; to: Address; change: Address | null; gas: bigint; forward: bigint; comment: string | null}
  | {kind: 'params'; threshold: number; signers: Address[]; proposers: Address[]}
  | {kind: 'unknown'; to: Address | null; amount: bigint | null; raw: string}
);

/** Text comment, '' for an empty body, null for anything else. */
function readComment(cell: Cell): string | null {
  const s = cell.beginParse();
  if (!s.remainingBits && !s.remainingRefs) return '';
  if (s.remainingBits < 32 || s.loadUint(32) !== 0) return null;
  try {
    return s.loadStringTail();
  } catch {
    return null;
  }
}

function readTransfer(body: Cell) {
  const s = body.beginParse();
  if (s.remainingBits < 96) return null;
  const op = s.loadUint(32);
  if (op !== OP.jettonTransfer && op !== OP.nftTransfer) return null;
  s.loadUintBig(64);
  const amount = op === OP.jettonTransfer ? s.loadCoins() : 0n;
  const to = s.loadAddress();
  const change = s.loadMaybeAddress();
  if (s.loadMaybeRef()) return null; // Custom payload
  const forward = s.loadCoins();
  const inRef = s.loadBit();
  const text = readComment(inRef ? s.loadRef() : s.asCell());
  if (inRef) s.endParse();
  return {jetton: op === OP.jettonTransfer, amount, to, change, forward, comment: text};
}

function readAction(cell: Cell): Action {
  const raw = cell.toBoc().toString('base64');
  let to: Address | null = null, amount: bigint | null = null;
  try {
    const s = cell.beginParse();
    const op = s.loadUint(32);
    if (op === OP.updateParams) {
      const threshold = s.loadUint(8);
      const signers = fromDict(s.loadRef());
      const proposers = fromDict(s.loadMaybeRef());
      s.endParse();
      if (threshold < 1 || threshold > signers.length) throw Error();
      return {kind: 'params', threshold, signers, proposers};
    }
    if (op !== OP.sendMessage) throw Error();
    const mode = s.loadUint(8);
    const {info, init, body} = loadMessageRelaxed(s.loadRef().beginParse());
    s.endParse();
    if (info.type !== 'internal') throw Error();
    to = info.dest;
    amount = mode & 128 ? null : info.value.coins;
    // 1: fees are paid separately, 2: errors are ignored, 128: whole balance. 32 would destroy the multisig.
    if (mode & ~(1 | 2 | 128) || init || info.value.other?.size) throw Error();
    const optional = !!(mode & 2);
    const text = readComment(body);
    if (text !== null) return {kind: 'ton', optional, to, bounce: info.bounce, amount, comment: text};
    const transfer = readTransfer(body);
    if (!transfer || amount === null) throw Error();
    const {jetton, amount: units, ...rest} = transfer;
    return jetton
      ? {kind: 'jetton', optional, wallet: to, amount: units, gas: amount, ...rest}
      : {kind: 'nft', optional, item: to, gas: amount, ...rest};
  } catch {
    return {kind: 'unknown', to, amount, raw};
  }
}

export function readOrder(order: Cell): Action[] {
  const dict = Dictionary.loadDirect(Dictionary.Keys.Uint(8), Dictionary.Values.Cell(), order);
  return dict.keys().sort((a, b) => a - b).map(key => readAction(dict.get(key)!));
}

/** What "all TON" will really send, for showing. Closer to the truth than tonNeeded, which keeps a reserve. */
export function tonLeft(have: bigint, actions: Action[]): bigint {
  const spent = actions.reduce((sum, a) => a.kind === 'params' ? sum
    : sum + 700_000n + (a.kind === 'jetton' || a.kind === 'nft' ? a.gas : a.amount ?? 0n), 600_000n);
  return have > spent ? have - spent : 0n;
}
/** The part of ORDER_VALUE that comes to the multisig together with the command to run, so "all TON" takes it too. */
export const orderChange = (actions: number) => ORDER_VALUE - 2_000_000n - 900_000n * BigInt(actions);

/** TON the multisig must hold when the order runs, with fees. If it has less, the whole order fails. */
export function tonNeeded(actions: Action[]): bigint {
  return actions.reduce((sum, a) => {
    if (a.kind === 'params' || a.optional) return sum;
    const value = a.kind === 'jetton' || a.kind === 'nft' ? a.gas : a.amount ?? 0n;
    return sum + value + MESSAGE_FEE;
  }, RUN_FEE);
}
