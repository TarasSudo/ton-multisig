import {expect, test} from 'vitest';
import {timeAgo, timeLeft} from '../src/i18n';

test('the time left is never rounded up', () => {
  const at = (hours: number) => timeLeft(hours * 3600, 0);
  expect([at(29.9 * 24), at(49), at(47.9), at(1.5), at(0.5)]).toEqual(['in 29 days', 'in 2 days', 'in 47 hours', 'in 1 hour', 'in 30 minutes']);
});

test('the time passed is never rounded up', () => {
  const ago = (hours: number) => timeAgo(0, hours * 3_600_000);
  expect([ago(0), ago(0.5), ago(1.9), ago(47.9), ago(71)]).toEqual(['just now', '30 minutes ago', '1 hour ago', '47 hours ago', '2 days ago']);
});
