import {Address} from '@ton/core';
import {expect, test} from 'vitest';
import type {Names} from '../src/api';
import {groupActions, lacking, lacksAll} from '../src/items';
import type {Action} from '../src/multisig';

const at = (n: number) => new Address(0, Buffer.alloc(32, n));
const ms = at(1), to = at(2);
const nft = (item: number, more = {}): Action => ({kind: 'nft', item: at(item), to, change: ms, gas: 50_000_000n, forward: 1n, comment: '', ...more});
const known = (list: number[], more = {}) => new Map(list.map(n => [at(n).toRawString(), {address: at(n), owner: ms, name: 'n', collection: '', scam: false, ...more}]));
const names = {jettons: new Map(), nfts: known([10, 11, 12])} as unknown as Names;
const sizes = (actions: Action[], n = names) => groupActions(actions, ms, n, true).map(x => x.length);

test('transfers to one recipient share a card, no action is lost', () => {
  expect(sizes([nft(10), nft(11), nft(12)])).toEqual([3]);
  expect(sizes([nft(10), nft(11, {change: to}), {kind: 'ton', to, bounce: true, amount: null, comment: ''}])).toEqual([2, 1]);
  expect(sizes([nft(10, {change: to}), nft(11, {change: to}), {kind: 'ton', to, bounce: true, amount: null, comment: ''}])).toEqual([3]);
});
test('another recipient, comment or change is never hidden inside a group', () => {
  expect(sizes([nft(10), nft(11, {to: at(3)})])).toEqual([1, 1]);
  expect(sizes([nft(10), nft(11, {comment: 'memo'})])).toEqual([1, 1]);
  expect(sizes([nft(10), nft(11, {change: at(9)}), nft(12, {change: at(9)})])).toEqual([1, 1, 1]);
});
test('whatever needs a warning keeps its own card', () => {
  expect(sizes([nft(10), nft(99)])).toEqual([1, 1]);
  expect(sizes([nft(10), nft(11, {gas: 600_000_000n}), nft(12, {forward: 5_000_000n})])).toEqual([1, 1, 1]);
  expect(sizes([nft(10), nft(11, {comment: null})])).toEqual([1, 1]);
  expect(sizes([nft(10), nft(11)], {jettons: new Map(), nfts: known([10, 11], {scam: true})} as unknown as Names)).toEqual([1, 1]);
  expect(sizes([nft(10), nft(11)], {jettons: new Map(), nfts: known([10, 11], {owner: at(7)})} as unknown as Names)).toEqual([1, 1]);
  expect(sizes([{kind: 'params'} as Action, nft(10), {kind: 'params'} as Action])).toEqual([1, 1, 1]);
});

test('tokens and NFTs that are gone are found before signing', () => {
  const jetton = {wallet: at(20), owner: ms, master: at(21), balance: 100n, symbol: 'T', name: 'T', decimals: 0, image: null, scam: false};
  const n = {jettons: new Map([[at(20).toRawString(), jetton]]), nfts: new Map([...known([10]), ...known([11], {owner: at(7), name: 'gone'})])} as unknown as Names;
  const tokens = (amount: bigint): Action => ({kind: 'jetton', wallet: at(20), amount, to, change: ms, gas: 1n, forward: 1n, comment: ''});
  expect(lacking([nft(10), tokens(100n)], ms, n)).toEqual([]);
  expect(lacking([nft(10), nft(11), nft(11)], ms, n)).toEqual([{name: 'gone'}]);
  // Each transfer fits alone, together they do not.
  expect(lacking([tokens(60n), tokens(60n)], ms, n)).toEqual([{name: 'T', need: '120 T', have: '100 T'}]);
  const all = (list: Action[]) => lacksAll(lacking(list, ms, n), list);
  expect([all([nft(11)]), all([nft(11), tokens(101n)]), all([nft(10), nft(11)]), all([nft(11), {kind: 'ton', to, bounce: true, amount: 1n, comment: ''}])]).toEqual([true, true, false, false]);
});
