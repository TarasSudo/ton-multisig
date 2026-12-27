import {Address, beginCell, toNano, type Cell} from '@ton/core';
import {expect, test} from 'vitest';
import {
  jettonAction, multisigData, newOrderBody, nftAction, ORDER_VALUE, packOrder, paramsAction, parseMultisig, readOrder,
  roleOf, tonAction, tonLeft, tonNeeded, orderChange, MAX_ACTIONS, multisigCode, NOTE_VALUE, siteBody,
} from '../src/multisig';
import {mainnet, setup} from './setup';

const owner = (name: string) => Address.parse(mainnet.accounts[name].owner);
/** Notifications of 1 nanoton cannot pay for gas at the receiver. That is normal and does not undo a transfer. */
const isNotice = (tx: any) => tx.description.computePhase.reason === 'no-gas' && tx.inMessage.info.value.coins === 1n;
/** Failed steps as [account, compute exit code or reason, action result code]. */
const failed = (result: {transactions: any[]}) => result.transactions.filter(tx => tx.description.aborted && !isNotice(tx)).map(tx => {
  const {computePhase: c, actionPhase: a} = tx.description;
  return {at: tx.inMessage.info.dest.toString(), code: c.type === 'vm' ? c.exitCode : c.reason, action: a?.resultCode ?? null};
});

test('TON transfer: order id from the contract, second signature runs it, change goes to the multisig', async () => {
  const s = await setup();
  const [a, b, c] = s.wallets;
  const to = new Address(0, Buffer.alloc(32, 9));
  const {id} = await s.create(a, [tonAction(to, toNano('1.5'), false, 'Привіт')]);
  expect(id).toBe(777n);
  expect((await s.current()).nextSeqno).toBe(778n);
  const o = (await s.order(id))!;
  expect([o.approvals, o.approvalsNum, o.threshold, o.sent]).toEqual([[true, false, false], 1, 2, false]);
  expect(readOrder(o.body)).toMatchObject([{kind: 'ton', amount: toNano('1.5'), comment: 'Привіт', bounce: false}]);

  const before = await b.getBalance();
  await s.approve(b, id);
  expect((await s.account(to)).balance).toBe(toNano('1.5'));
  const left = (await s.current()).balance;
  const change = left - toNano('5') + toNano('1.5');
  console.log('change from 0.2 TON:', change, 'approval cost:', before - await b.getBalance());
  expect(change).toBeGreaterThan(toNano('0.19'));
  expect(before - await b.getBalance()).toBeLessThan(toNano('0.02'));
  expect((await s.order(id))!.sent).toBe(true);
  // A late signature changes nothing.
  await s.approve(c, id);
  expect((await s.account(to)).balance).toBe(toNano('1.5'));
});

test('a wrong order id returns the money, so the site never uses a constant', async () => {
  const s = await setup();
  const [a] = s.wallets;
  const before = await a.getBalance();
  const {result} = await s.create(a, [tonAction(a.address, 1n, false)], 1n);
  expect(failed(result).map(x => x.code)).toContain(1008);
  expect(await s.order(1n)).toBeNull();
  expect(before - await a.getBalance()).toBeLessThan(toNano('0.02'));
});

test('sending the same request twice makes one order', async () => {
  const s = await setup();
  const {id} = await s.create(s.wallets[0], [tonAction(s.wallets[0].address, 1n, false)]);
  await s.create(s.wallets[0], [tonAction(s.wallets[0].address, 1n, false)], id);
  expect((await s.current()).nextSeqno).toBe(778n);
});

test('multisig without numbering accepts any unused id', async () => {
  const s = await setup({seqno: null});
  expect((await s.current()).nextSeqno).toBeNull();
  const {id} = await s.create(s.wallets[0], [tonAction(s.wallets[0].address, 1n, false)], 123456789n);
  expect((await s.order(id))!.seqno).toBe(123456789n);
});

test('withdraw everything leaves zero, sends the 0.2 TON change too, and the multisig still works', async () => {
  const s = await setup();
  const to = new Address(0, Buffer.alloc(32, 9));
  const {id} = await s.create(s.wallets[0], [tonAction(to, null, false)]);
  await s.approve(s.wallets[1], id);
  expect((await s.current()).balance).toBe(0n);
  const got = (await s.account(to)).balance;
  console.log('withdrawn from 5 TON:', got);
  expect(got).toBeGreaterThan(toNano('5.19'));
  // Month later: a new order works from zero.
  s.chain.now! += 30 * 24 * 3600;
  const next = await s.create(s.wallets[0], [tonAction(to, toNano('0.1'), false)]);
  await s.approve(s.wallets[1], next.id);
  expect((await s.account(to)).balance).toBeGreaterThan(got + toNano('0.09'));
});

test('order with too little TON is spent without sending anything', async () => {
  const s = await setup({balance: toNano('1')});
  const to = new Address(0, Buffer.alloc(32, 9));
  const {id} = await s.create(s.wallets[0], [tonAction(to, toNano('2'), false)]);
  const result = await s.approve(s.wallets[1], id);
  expect(failed(result)).toEqual([{at: s.multisig.toString(), code: 0, action: 37}]);
  expect((await s.order(id))!.sent).toBe(true);
  expect((await s.current()).balance).toBeGreaterThan(toNano('1.19'));
});

test('tonNeeded covers a transfer of the last coin', async () => {
  for (const name of ['nft3', 'usdt']) {
    const s = await setup({address: owner(name)});
    const item = await s.place(name);
    const to = s.wallets[2].address;
    const actions = name === 'usdt' ? [jettonAction(item, 1n, to, to)] : [nftAction(item, to, to)];
    actions.push(tonAction(to, toNano('1'), true));
    const needed = tonNeeded(readOrder(packOrder(actions)));
    // The change from 0.2 TON is at least 0.19.
    await s.chain.setShardAccount(s.multisig, (await import('@ton/sandbox')).createShardAccount({
      address: s.multisig, code: multisigCode, data: multisigData(await s.current()), balance: needed - toNano('0.19'), workchain: 0,
    }));
    const {id} = await s.create(s.wallets[0], actions);
    expect(failed(await s.approve(s.wallets[1], id))).toEqual([]);
  }
});

test.each(['dns', 'username', 'number', 'nft0', 'nft1', 'nft3', 'nft4', 'nft5'])('real mainnet NFT %s is transferred', async name => {
  const s = await setup({address: owner(name)});
  const item = await s.place(name);
  const to = s.wallets[2].address;
  const {id} = await s.create(s.wallets[0], [nftAction(item, to, s.multisig, 'gift')]);
  const result = await s.approve(s.wallets[1], id);
  expect(failed(result)).toEqual([]);
  const {stackReader} = await s.chain.runGetMethod(item, 'get_nft_data');
  stackReader.skip(3);
  expect(stackReader.readAddress().equals(to)).toBe(true);
  console.log(name, 'multisig paid:', toNano('5.2') - (await s.current()).balance);
});

test('several NFTs and all TON in one order', async () => {
  const s = await setup({address: owner('nft3'), balance: toNano('0.3')});
  const item = await s.place('nft3');
  // The same item copied to other addresses.
  const items = [item];
  for (let i = 1; i < 6; i++) {
    const copy = new Address(0, Buffer.alloc(32, 100 + i));
    await s.chain.setShardAccount(copy, (await import('@ton/sandbox')).createShardAccount({
      address: copy, code: (await s.account(item)).code!, data: (await s.account(item)).data!, balance: toNano('0.05'), workchain: 0,
    }));
    items.push(copy);
  }
  const to = s.wallets[2].address;
  const {id} = await s.create(s.wallets[0], [...items.map(x => nftAction(x, to, to)), tonAction(to, null, true)]);
  expect(failed(await s.approve(s.wallets[1], id))).toEqual([]);
  for (const x of items) {
    const {stackReader} = await s.chain.runGetMethod(x, 'get_nft_data');
    stackReader.skip(3);
    expect(stackReader.readAddress().equals(to)).toBe(true);
  }
  expect((await s.current()).balance).toBe(0n);
});

test('the largest order fits, and get_order_estimate says what it costs', async () => {
  const s = await setup({address: owner('nft3'), balance: toNano('10')});
  const item = await s.place('nft3');
  const actions = Array.from({length: MAX_ACTIONS}, (_, i) =>
    nftAction(i ? new Address(0, Buffer.alloc(32, i)) : item, s.wallets[2].address, s.multisig, `${i}`.repeat(60)));
  const order = packOrder(actions);
  const {stackReader} = await s.chain.runGetMethod(s.multisig, 'get_order_estimate', [
    {type: 'cell', cell: order}, {type: 'int', value: BigInt(s.chain.now! + 30 * 24 * 3600)},
  ]);
  const estimate = stackReader.readBigNumber();
  console.log('estimate for', MAX_ACTIONS, 'actions:', estimate, 'bytes:', newOrderBody(order, 1n, {signer: true, index: 0}, 1).toBoc().length);
  expect(estimate).toBeLessThan(ORDER_VALUE);
  const {id} = await s.create(s.wallets[0], actions);
  await s.approve(s.wallets[1], id);
  expect((await s.order(id))!.sent).toBe(true);
});

test.each(['usdt', 'not'])('real mainnet token %s is transferred to a new holder', async name => {
  const s = await setup({address: owner(name)});
  const wallet = await s.place(name);
  const all = BigInt(mainnet.accounts[name].amount!);
  const {id} = await s.create(s.wallets[0], [jettonAction(wallet, all, s.wallets[2].address, s.multisig, 'memo 42')]);
  const result = await s.approve(s.wallets[1], id);
  expect(failed(result)).toEqual([]);
  const {stackReader} = await s.chain.runGetMethod(wallet, 'get_wallet_data');
  expect(stackReader.readBigNumber()).toBe(0n);
  const received = result.transactions.find(tx => tx.inMessage?.body.beginParse().remainingBits! >= 32
    && tx.inMessage!.body.beginParse().loadUint(32) === 0x178d4519)!;
  const holder = new Address(0, Buffer.from(received.address.toString(16).padStart(64, '0'), 'hex'));
  const {stackReader: data} = await s.chain.runGetMethod(holder, 'get_wallet_data');
  expect(data.readBigNumber()).toBe(all);
  expect(data.readAddress().equals(s.wallets[2].address)).toBe(true);
  console.log(name, 'multisig paid:', toNano('5.2') - (await s.current()).balance);
});

test('signers and threshold change, proposers stay, old orders stop working', async () => {
  const s = await setup({proposers: [new Address(0, Buffer.alloc(32, 3))]});
  const [a, b, c] = s.wallets;
  const old = await s.create(a, [tonAction(a.address, 1n, false)]);
  const now = await s.current();
  const signers = [b.address, c.address];
  const {id} = await s.create(b, [paramsAction(2, signers, now.proposers)]);
  await s.approve(a, id);
  const after = await s.current();
  expect(after.signers.map(String)).toEqual(signers.map(String));
  expect([after.threshold, after.proposers.length]).toEqual([2, 1]);
  expect(roleOf(after, a.address)).toBeNull();
  const result = await s.approve(b, old.id);
  expect(failed(result).map(x => x.code)).toContain(102);
});

test('expired order returns its TON to the multisig but does nothing', async () => {
  const s = await setup();
  const to = new Address(0, Buffer.alloc(32, 9));
  const {id} = await s.create(s.wallets[0], [tonAction(to, toNano('1'), false)]);
  s.chain.now! += 31 * 24 * 3600;
  await s.approve(s.wallets[1], id);
  expect((await s.account(to)).balance).toBe(0n);
  expect((await s.current()).balance).toBeGreaterThan(toNano('5.18'));
});

test('a stranger cannot create an order', async () => {
  const s = await setup();
  const stranger = await s.chain.treasury('stranger');
  const {result} = await s.create(stranger, [tonAction(stranger.address, null, false)]);
  expect(failed(result).map(x => x.code)).toContain(1007);
});

test('reading an order: everything unusual is marked unknown', async () => {
  const to = new Address(0, Buffer.alloc(32, 9));
  const good = nftAction(to, to, to, 'hi');
  const kinds = (x: Cell) => readOrder(packOrder([x]))[0].kind;
  expect(kinds(good)).toBe('nft');
  const change = (edit: (mode: number, msg: Cell) => [number, Cell]) => {
    const s = good.beginParse();
    s.loadUint(32);
    const [mode, msg] = edit(s.loadUint(8), s.loadRef());
    return beginCell().storeUint(0xf1381e5b, 32).storeUint(mode, 8).storeRef(msg).endCell();
  };
  expect(readOrder(packOrder([change((_, m) => [3, m])]))[0]).toMatchObject({kind: 'nft', optional: true, comment: 'hi'});
  expect(kinds(change((_, m) => [160, m]))).toBe('unknown'); // Would destroy the multisig
  expect(kinds(change((_, m) => [128, m]))).toBe('unknown'); // Whole balance as "fee"
  expect(kinds(beginCell().storeUint(5, 32).endCell())).toBe('unknown');
  expect(kinds(beginCell().endCell())).toBe('unknown');
  expect(() => paramsAction(3, [to], [])).toThrow();
  expect(() => paramsAction(1, [to, to], [])).toThrow();
  expect(() => parseMultisig(beginCell().endCell(), beginCell().endCell())).toThrow('notMultisig');
});

test('the site comment goes to the multisig as its own message and changes nothing', async () => {
  const s = await setup();
  const before = await s.current();
  const result = await s.wallets[0].send({to: s.multisig, value: NOTE_VALUE, bounce: true, body: siteBody()});
  const after = await s.current();
  expect(result.transactions.some(x => x.outMessagesCount > 0 && x.inMessage?.info.dest?.toString() === s.multisig.toString())).toBe(false);
  expect(after.nextSeqno).toBe(before.nextSeqno);
  expect(after.balance).toBeGreaterThan(before.balance);
});

test.each([0, 1, 5, 20])('the shown sum of "all TON" with %i NFTs is close to what arrives, and nothing stays', async n => {
  const s = await setup({address: owner('nft3'), balance: toNano('2')});
  const to = new Address(0, Buffer.alloc(32, 9));
  // NFT contracts that do not answer: what is sent to them is counted apart.
  const actions = [...Array.from({length: n}, (_, i) => nftAction(new Address(0, Buffer.alloc(32, 40 + i)), to, to, 'hello')), tonAction(to, null, false, 'hello')];
  const shown = tonLeft((await s.current()).balance + orderChange(actions.length), readOrder(packOrder(actions)));
  const {id} = await s.create(s.wallets[0], actions);
  const result = await s.approve(s.wallets[1], id);
  const sent = result.transactions.flatMap(tx => [...tx.outMessages.values()]).find(m => m.info.type === 'internal' && m.info.dest.equals(to))!;
  const got = (sent.info as any).value.coins as bigint;
  console.log(n, 'shown', shown, 'got', got);
  expect(got).toBeGreaterThanOrEqual(shown);
  expect(got - shown).toBeLessThan(toNano('0.004') + BigInt(n) * toNano('0.0015'));
});
