// Approvals live in the network as comments that a wallet sends to itself, so every device sees the same list.
import {Address, beginCell, Cell, toNano} from '@ton/core';

/** Returns to the same wallet, only the network fee is spent. */
export const APPROVAL_VALUE = toNano('0.001');
export type Approvals = Record<string, boolean>;

export const approvalBody = (multisig: Address, approved: boolean) => beginCell().storeUint(0, 32)
  .storeStringTail(`multisig ${approved ? 'approve' : 'remove'} ${multisig.toString()}`).endCell();

/** Raw address -> approved. Only messages from the wallet to itself count: anybody else can send it the same comment. */
export function readApprovals(wallet: Address, messages: any[]): Approvals {
  const mine = (x: unknown) => typeof x === 'string' && Address.parse(x).equals(wallet);
  const result: Approvals = {};
  const list = messages.filter(x => mine(x.source) && mine(x.destination) && !x.bounced && x.message_content?.body)
    .sort((a, b) => BigInt(a.created_lt) < BigInt(b.created_lt) ? -1 : 1);
  for (const x of list) {
    try {
      const body = Cell.fromBase64(x.message_content.body).beginParse();
      if (body.loadUint(32) !== 0) continue;
      const [, action, address] = /^multisig (approve|remove) (\S{48})$/.exec(body.loadStringTail()) ?? [];
      if (address) result[Address.parse(address).toRawString()] = action === 'approve';
    } catch { /* Another comment */ }
  }
  return result;
}
