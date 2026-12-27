import {Address} from '@ton/core';
import {expect, test, vi} from 'vitest';
import {nameOf, setName} from '../src/names';

test('names are kept by address, cleaned, and an empty one is removed', () => {
  const keep = new Map<string, string>();
  vi.stubGlobal('localStorage', {getItem: (k: string) => keep.get(k) ?? null, setItem: (k: string, v: string) => void keep.set(k, v), removeItem: (k: string) => void keep.delete(k)});
  const a = new Address(0, Buffer.alloc(32, 1)), b = new Address(0, Buffer.alloc(32, 2));
  setName(a, '  Мій \u202E телефон\u200B ');
  setName(b, 'x'.repeat(50));
  expect([nameOf(a), nameOf(b).length]).toEqual(['Мій телефон', 32]);
  setName(a, ' ');
  expect([nameOf(a), Object.keys(JSON.parse(keep.get('multisig.names')!)).length]).toEqual(['', 1]);
  keep.set('multisig.names', '[1]');
  expect(nameOf(b)).toBe('');
  vi.unstubAllGlobals();
});
