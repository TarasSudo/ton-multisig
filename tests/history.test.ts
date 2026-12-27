import {Address} from '@ton/core';
import {expect, test, vi} from 'vitest';
import {creatorOf, newActions, paidBefore, readHistory, slimActions} from '../src/api';

const at = (n: number) => new Address(0, Buffer.alloc(32, n));
const me = at(1), friend = at(2), raw = (x: Address) => x.toRawString().toUpperCase();
let id = 0;
const act = (type: string, details: object, trace = 'a', success = true) =>
  ({action_id: String(++id), trace_id: trace, type, success, end_utime: 1000 + id, transactions: [Buffer.alloc(32, 7).toString('base64')], details});
const ton = (from: Address, to: Address, value: string, trace = 'a', comment: string | null = null) =>
  act('ton_transfer', {source: raw(from), destination: raw(to), value, comment}, trace);
const run = (seqno: string, trace: string, ok = true) => act('multisig_execute', {source: raw(at(9)), destination: raw(me), order_seqno: seqno}, trace, ok);

test('direction, sum and the order behind a transfer', () => {
  const [sent, got, ...rest] = readHistory(me, {actions: [ton(friend, me, '5000000000', 'x', 'hi'), run('77', 'y'), ton(me, friend, '300000000', 'y')]});
  expect(rest).toEqual([]);
  expect([got.out, got.amount, got.order, got.comment]).toEqual([false, 5000000000n, null, 'hi']);
  expect([sent.out, sent.amount, sent.order, sent.tx]).toEqual([true, 300000000n, 77n, '07'.repeat(32)]);
});

test('an incoming transfer in the trace of an order is not its work', () => {
  expect(readHistory(me, {actions: [run('5', 'z'), ton(friend, me, '1000000000', 'z')]}).map(x => [x.kind, x.order])).toEqual([['ton', null], ['order', 5n]]);
});

test('advertising is marked, small payments of the multisig itself are not', () => {
  const list = readHistory(me, {actions: [ton(friend, me, '100', 'x', 'casino'), ton(me, friend, '100', 'x')]});
  expect(list.map(x => [x.out, x.small])).toEqual([[true, false], [false, true]]);
});

test('a failed order is shown, broken and foreign actions are skipped', () => {
  const list = readHistory(me, {actions: [run('8', 'f', false), ton(friend, at(3), '5000000000'), act('ton_transfer', {source: 'bad', destination: raw(me), value: '1'}),
    act('multisig_create_order', {source: raw(friend), destination: raw(me)}), act('nft_transfer', {nft_item: raw(at(4)), old_owner: null, new_owner: raw(me)})]});
  expect(list.map(x => [x.kind, x.ok, x.other])).toEqual([['nft', true, null], ['order', false, null]]);
});

test('the creator is who deployed the contract, not who topped it up', () => {
  const tx = (from: Address, before: string, after: string) => ({orig_status: before, end_status: after, in_msg: {source: raw(from)}});
  expect(creatorOf([tx(friend, 'nonexist', 'uninit'), tx(me, 'uninit', 'active'), tx(friend, 'active', 'active')])?.equals(me)).toBe(true);
  // The beginning is missing: nothing certain can be said.
  expect(creatorOf([tx(me, 'active', 'active')])).toBe(null);
  expect(creatorOf([])).toBe(null);
});

test('only the news is read, in pages of 20', async () => {
  const keep = new Map<string, string>();
  vi.stubGlobal('localStorage', {getItem: (k: string) => keep.get(k) ?? null, setItem: (k: string, v: string) => void keep.set(k, v), removeItem: (k: string) => void keep.delete(k)});
  let chain = Array.from({length: 45}, (_, i) => ({...ton(friend, me, '1000000000'), action_id: 'n' + i})).reverse();
  const asked: number[] = [];
  const page = async (offset: number) => { asked.push(offset); return slimActions({actions: chain.slice(offset, offset + 20)}); };
  const ids = (x: {actions: any[]}) => x.actions.map(y => y.action_id);
  const grow = (n: number) => { chain = [...Array.from({length: n}, (_, i) => ({...chain[0], action_id: `m${chain.length + i}`})).reverse(), ...chain]; };

  expect(ids(await newActions(me, page))).toEqual(ids({actions: chain.slice(0, 20)}));
  expect((await newActions(me, page)).actions.length).toBe(20);
  expect(asked).toEqual([0, 0]);
  grow(3);
  expect(ids(await newActions(me, page))).toEqual(ids({actions: chain.slice(0, 23)}));
  grow(30); asked.length = 0;
  // More than one page of news: read until the saved part is met, without gaps.
  expect(ids(await newActions(me, page))).toEqual(ids({actions: chain.slice(0, 53)}));
  expect(asked).toEqual([0, 20]);
  grow(200);
  const far = await newActions(me, page);
  expect(ids(far)).toEqual(ids({actions: chain.slice(0, 100)}));
  expect(far.more).toBe(true);
  vi.unstubAllGlobals();
});

test('recipients to offer: only paid by the multisig itself, frequent first, the latest always there', () => {
  const act2 = (list: any[]) => paidBefore(readHistory(me, {actions: list}), 2).map(x => [x.address.toRawString().slice(-2), x.count, x.comment]);
  const twice = [ton(me, at(3), '1', 'p', 'memo'), ton(me, at(3), '1', 'q', 'new memo')], many = [run('5', 'm'), ton(me, at(4), '1', 'm'), ton(me, at(4), '2', 'm')];
  // An incoming transfer, a failed one and a failed order give nobody.
  expect(act2([ton(friend, me, '9000000000'), act('ton_transfer', {source: raw(me), destination: raw(friend), value: '5'}, 'z', false), run('8', 'f', false)])).toEqual([]);
  expect(act2([...twice, ...many])).toEqual([['03', 2, 'new memo'], ['04', 1, '']]);
  const more = [ton(me, at(4), '1', 'r'), ton(me, at(5), '1', 's')];
  expect(act2([...twice, ...many, ...more]).map(x => x[0])).toEqual(['04', '05']);
});
