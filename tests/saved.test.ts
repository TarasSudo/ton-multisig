import {Address} from '@ton/core';
import {beforeEach, expect, test, vi} from 'vitest';

const at = (n: number) => new Address(0, Buffer.alloc(32, n));
const one = at(1), two = at(2), ms = at(3), keep = new Map<string, string>();
beforeEach(() => {
  keep.clear();
  vi.resetModules();
  vi.stubGlobal('localStorage', {getItem: (k: string) => keep.get(k) ?? null, setItem: (k: string, v: string) => void keep.set(k, v), removeItem: (k: string) => void keep.delete(k)});
});

test('what one wallet removed stays in the list of another', async () => {
  const {remove, restore, approve, isRemoved, isApproved, remember} = await import('../src/saved');
  const network = {[ms.toRawString()]: true};
  remove(ms, one);
  expect([isRemoved(ms, one, network), isRemoved(ms, two, network), isApproved(ms, network)]).toEqual([true, false, true]);
  // The other wallet opens it: nothing changes for the first one.
  remember(ms.toString());
  expect(isRemoved(ms, one, network)).toBe(true);
  restore(ms, one);
  expect(isRemoved(ms, one, network)).toBe(false);
  remove(ms, one);
  approve(ms.toString(), one);
  expect(isRemoved(ms, one, network)).toBe(false);
  // Removed everywhere.
  expect(isRemoved(ms, two, {[ms.toRawString()]: false})).toBe(true);
});

test('the old common list no longer hides anything', async () => {
  keep.set('multisig.hidden', JSON.stringify([ms.toRawString()]));
  const {isRemoved} = await import('../src/saved');
  expect([isRemoved(ms, one, {}), keep.has('multisig.hidden')]).toEqual([false, false]);
  keep.set('multisig.removed', '[1]'); expect(isRemoved(ms, one, {})).toBe(false);
});
