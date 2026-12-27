import {Address, comment} from '@ton/core';
import {expect, test} from 'vitest';
import {approvalBody, readApprovals} from '../src/approvals';

const a = (n: number) => new Address(0, Buffer.alloc(32, n));
const me = a(1), stranger = a(2), one = a(3), two = a(4);
const message = (from: Address, to: Address, lt: string, body = approvalBody(one, true), more = {}) => ({
  source: from.toRawString().toUpperCase().replace('0:', '0:'), destination: to.toRawString(), created_lt: lt, bounced: false,
  message_content: {body: body.toBoc().toString('base64')}, ...more,
});

test('the newest record decides, whatever the order of the answer', () => {
  const list = [message(me, me, '1000000000000000001', approvalBody(one, false)), message(me, me, '999999999999999999'), message(me, me, '5', approvalBody(two, true))];
  for (const x of [list, [...list].reverse()]) expect(readApprovals(me, x)).toEqual({[one.toRawString()]: false, [two.toRawString()]: true});
});

test('nobody else can approve', () => {
  expect(readApprovals(me, [
    message(stranger, me, '1'), message(me, stranger, '2'), message(stranger, stranger, '3'), message(me, me, '4', undefined, {bounced: true}),
    {...message(me, me, '5'), source: null}, message(me, me, '6', comment('hello')), message(me, me, '7', comment('multisig approve abc')),
    message(me, me, '8', comment('multisig approve ' + 'A'.repeat(48))), {...message(me, me, '9'), message_content: null},
  ])).toEqual({});
});
