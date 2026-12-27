import {Address, toNano} from '@ton/core';
import {expect, test, vi} from 'vitest';
import {nftAction, orderData, tonAction} from '../src/multisig';
import {load, save} from '../src/store';
import {setup} from './setup';

const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v)});

test('saved data comes back the same', () => {
  const at = new Address(0, Buffer.alloc(32, 5));
  const data = [{address: at, balance: 2n ** 70n, owner: null, name: 'x', image: null, list: [at, at]}];
  save('nfts', at, data);
  const back = load<typeof data>('nfts', at)!.data;
  expect(back[0].address.equals(at) && back[0].list[1].equals(at)).toBe(true);
  expect(back[0].balance).toBe(2n ** 70n);
  expect(load('nfts', new Address(0, Buffer.alloc(32, 6)))).toBeNull();
});

test('a saved order equals the data in the contract', async () => {
  const s = await setup();
  const {id} = await s.create(s.wallets[1], [nftAction(s.multisig, s.multisig, s.multisig, 'a'), tonAction(s.wallets[0].address, toNano('1'), true)]);
  for (let i = 0; i < 2; i++) {
    const order = (await s.order(id))!;
    expect(orderData(s.multisig, order).equals((await s.account(order.address)).data!)).toBe(true);
    if (!i) await s.approve(s.wallets[0], id);
  }
});
