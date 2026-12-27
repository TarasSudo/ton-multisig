import {readFileSync} from 'node:fs';
import {Address, beginCell, Cell, Dictionary, toNano} from '@ton/core';
import {Blockchain, createShardAccount, type SandboxContract, type TreasuryContract} from '@ton/sandbox';
import {
  approveBody, multisigCode, multisigData, newOrderBody, orderAddress, ORDER_LIFETIME, ORDER_VALUE, APPROVE_VALUE,
  packOrder, parseMultisig, parseOrder, readOrder, roleOf, type MultisigState,
} from '../src/multisig';

const json = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
export const mainnet = json('mainnet') as {
  accounts: Record<string, {address: string; owner: string; balance: string; code: string; data: string; amount?: string}>;
  libraries: Record<string, string>;
};
export type Wallet = SandboxContract<TreasuryContract>;

export async function setup(options: {
  signers?: number; threshold?: number; seqno?: bigint | null; balance?: bigint; address?: Address; proposers?: Address[];
} = {}) {
  const chain = await Blockchain.create();
  chain.now = Math.floor(Date.now() / 1000);
  const libs = Dictionary.empty(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell());
  const codes = [Cell.fromHex(json('contracts').order), ...Object.values(mainnet.libraries).map(x => {
    const cell = Cell.fromBoc(Buffer.from(x, /^[0-9a-f]+$/i.test(x) ? 'hex' : 'base64'))[0];
    return cell;
  })];
  for (const code of codes) libs.set(BigInt('0x' + code.hash().toString('hex')), code);
  chain.libs = beginCell().storeDictDirect(libs).endCell();

  const wallets: Wallet[] = [];
  for (let i = 0; i < (options.signers ?? 3); i++) wallets.push(await chain.treasury('signer' + i));
  const state: MultisigState = {
    nextSeqno: options.seqno === undefined ? 777n : options.seqno,
    threshold: options.threshold ?? 2, signers: wallets.map(x => x.address), proposers: options.proposers ?? [],
  };
  // The multisig can stand at the address of a real owner, so real NFTs and tokens obey it.
  const multisig = options.address ?? new Address(0, Buffer.alloc(32, 7));
  await chain.setShardAccount(multisig, createShardAccount({
    address: multisig, code: multisigCode, data: multisigData(state), balance: options.balance ?? toNano('5'), workchain: 0,
  }));

  const account = async (address: Address) => {
    const {account} = await chain.getContract(address);
    const s = account.account?.storage;
    return {
      balance: s?.balance.coins ?? 0n,
      code: s?.state.type === 'active' ? s.state.state.code! : null,
      data: s?.state.type === 'active' ? s.state.state.data! : null,
    };
  };
  const current = async () => {
    const a = await account(multisig);
    return {...parseMultisig(a.code!, a.data!), balance: a.balance};
  };
  const order = async (seqno: bigint) => {
    const address = orderAddress(multisig, seqno);
    const a = await account(address);
    return a.data && a.code ? parseOrder(multisig, address, a.code, a.data) : null;
  };
  const create = async (from: Wallet, actions: Cell[], seqno?: bigint, value = ORDER_VALUE) => {
    const now = await current();
    const id = seqno ?? now.nextSeqno!;
    const result = await from.send({
      to: multisig, value, bounce: true,
      body: newOrderBody(packOrder(actions), id, roleOf(now, from.address) ?? {signer: true, index: 0}, chain.now! + ORDER_LIFETIME),
    });
    return {result, id};
  };
  const approve = async (from: Wallet, seqno: bigint) => {
    const o = (await order(seqno))!;
    return from.send({
      to: o.address, value: APPROVE_VALUE, bounce: true, body: approveBody(o.signers.findIndex(x => x.equals(from.address))),
    });
  };
  const place = async (name: string) => {
    const a = mainnet.accounts[name];
    await chain.setShardAccount(Address.parse(a.address), createShardAccount({
      address: Address.parse(a.address), code: Cell.fromBase64(a.code), data: Cell.fromBase64(a.data),
      balance: BigInt(a.balance), workchain: 0,
    }));
    return Address.parse(a.address);
  };
  return {chain, wallets, multisig, account, current, order, create, approve, place, readOrder};
}
