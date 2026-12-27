import {Address, beginCell, storeStateInit, toNano} from '@ton/core';
import {expect, test} from 'vitest';
import {createBody, CREATE_VALUE, ORDER_VALUE, newOrderBody, packOrder, parseMultisig, tonAction, orderAddress} from '../src/multisig';
import {addressOf, difficulty, find, initOf, matches, newState, prepare} from '../src/search';
import {setup} from './setup';

const wish = (ending: string, ignoreCase = false, separator = false) => ({ending, ignoreCase, separator});
const signers = (n: number) => Array.from({length: n}, (_, i) => new Address(i % 7 === 6 ? -1 : 0, Buffer.alloc(32, i * 37 + 1)));

test.each([1, 2, 3, 5, 32, 255])('fast search gives the same address as @ton/core, %i signers', n => {
  for (const [ending, any] of [['a7', false], ['Zz', true], ['_', false]] as const) {
    const start = n * 1000;
    const seqno = find(prepare(newState(signers(n), 1, 0), wish(ending, any)), start, 100_000);
    expect(seqno).toBeGreaterThanOrEqual(start);
    const address = addressOf(newState(signers(n), 1, seqno)).toString();
    expect(address.startsWith('EQ') && matches(address, wish(ending, any))).toBe(true);
    // Nothing earlier fits, so the search does not skip numbers.
    for (let i = start; i < Math.min(seqno, start + 60); i++) {
      expect(matches(addressOf(newState(signers(n), 1, i)).toString(), wish(ending, any))).toBe(false);
    }
  }
});

test('numbers above 32 bits', () => {
  const from = 2 ** 33 + 5, seqno = find(prepare(newState(signers(3), 2, 0), wish('x')), from, 5000);
  expect(addressOf(newState(signers(3), 2, seqno)).toString().endsWith('x')).toBe(true);
});

test('a found multisig is created with 0.1 TON and runs its first order', async () => {
  const s = await setup();
  const [a, b] = s.wallets, list = [a.address, b.address];
  const seqno = find(prepare(newState(list, 2, 0), wish('ok')), 0, 100_000);
  const state = newState(list, 2, seqno), address = addressOf(state);
  // Through the same StateInit cell that goes to the wallet.
  const init = initOf(state);
  expect(beginCell().store(storeStateInit(init)).endCell().hash().equals(address.hash)).toBe(true);
  await a.send({to: address, value: CREATE_VALUE, init, bounce: true, body: createBody()});
  const made = await s.account(address);
  expect(parseMultisig(made.code!, made.data!)).toMatchObject({threshold: 2, nextSeqno: BigInt(seqno)});
  expect(made.balance).toBeGreaterThan(toNano('0.09'));
  await a.send({to: address, value: ORDER_VALUE, bounce: true, body: newOrderBody(
    packOrder([tonAction(b.address, 1n, false)]), BigInt(seqno), {signer: true, index: 0}, s.chain.now! + 1000)});
  expect((await s.account(orderAddress(address, BigInt(seqno)))).code).not.toBeNull();
});

test('speed', () => {
  const job = prepare(newState(signers(3), 2, 0), wish('______')), t = performance.now();
  find(job, 0, 300_000);
  console.log('addresses per second, one thread:', Math.round(300_000 / (performance.now() - t) * 1000));
});

test('six characters, any case, - or _ before the ending', () => {
  // Endings taken from real addresses, so a short search has to stop exactly there.
  let separated = 0;
  for (let seqno = 1; seqno < 400; seqno++) {
    const address = addressOf(newState(signers(3), 2, seqno)).toString(), ending = address.slice(-6);
    const flipped = [...ending].map(x => x === x.toLowerCase() ? x.toUpperCase() : x.toLowerCase()).join('');
    const run = (w: ReturnType<typeof wish>) => find(prepare(newState(signers(3), 2, 0), w), seqno, 1);
    expect(run(wish(ending))).toBe(seqno);
    expect(run(wish(flipped, true))).toBe(seqno);
    if (flipped !== ending) expect(run(wish(flipped))).toBe(-1);
    const has = '-_'.includes(address.at(-7)!);
    separated += +has;
    expect(run(wish(ending, false, true))).toBe(has ? seqno : -1);
    expect(matches(address, wish(ending, false, true))).toBe(has);
  }
  expect(separated).toBeGreaterThan(0);
  expect([difficulty(wish('aaaaaa')), difficulty(wish('a1', true, true))]).toEqual([64 ** 6, 32 * 64 * 32]);
});
