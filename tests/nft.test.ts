import {Address} from '@ton/core';
import {expect, test} from 'vitest';
import {telegramName} from '../src/api';
import {daysAgo, ownersOf} from '../src/nft';

const at = (n: number) => new Address(0, Buffer.alloc(32, n));
const move = (from: number, to: number, time: number) => ({from: at(from), to: at(to), time, comment: ''});
const read = (moves: Parameters<typeof ownersOf>[0]) => ownersOf(moves).map(x => [x.address.hash[0], x.time]);

test('each owner is listed once, the first sender without a date', () => {
  expect(read([move(2, 3, 30), move(1, 2, 20)])).toEqual([[3, 30], [2, 20], [1, null]]);
});
test('a gap in the history keeps the sender visible', () => {
  expect(read([move(5, 3, 30), move(1, 2, 20)])).toEqual([[3, 30], [5, null], [2, 20], [1, null]]);
});
test('days are counted by the calendar', () => {
  const at = (...x: [number, number, number, number]) => new Date(...x).getTime() / 1000;
  const now = new Date(2026, 11, 27, 0, 30);
  expect(daysAgo(at(2026, 11, 26, 23), now)).toBe(1);
  expect(daysAgo(at(2026, 11, 22, 14), now)).toBe(5);
  expect(daysAgo(at(2026, 11, 28, 1), now)).toBe(0);
});
test('only a plain t.me name becomes a link', () => {
  expect(telegramName('some_name.t.me')).toBe('some_name');
  for (const x of ['evan.ton', 'a/b?x.t.me', 'evil.com/abcd.t.me', 'abcd.t.me.evil.ton', '']) expect(telegramName(x)).toBe('');
});
