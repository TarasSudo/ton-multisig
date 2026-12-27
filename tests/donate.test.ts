import {Address} from '@ton/core';
import {expect, test, vi} from 'vitest';
import {coins, NETWORKS, payHere, payLink, units} from '../src/donate';

const net = (id: string) => NETWORKS.find(x => x.id === id)!;

test('the addresses are exactly the ones of the author', () => {
  expect([...new Set(NETWORKS.map(x => x.address))]).toEqual(['UQDebG1tgWkOPqidWTk5vUeEsVLuYBNSDLrnJKtxi-stable', '7Exyzo6ihhvNSVXVe1F5g92RkhBC4W619LR2hJpzxGrP',
    'TAdKGzJ717wTmAqwVszcZB1gxUUVub9Z3z', '0x8E58B353c91dC25c83A7Bb9bCd448776b37048be']);
  expect(Address.parseFriendly(net('ton').address).isBounceable).toBe(false);
});

test('dollars become coins', () => {
  expect([coins(7, 0.71556), coins(7, 1573.8), coins(25, 0.0555), coins(3, 0.003), coins(7, 0), coins(NaN, 1)]).toEqual(['9.78', '0.00445', '450', '1000', '', '']);
  expect([units(net('eth'), '0.00445'), units(net('trx'), '24.4'), units(net('ton'), 'abc'), units(net('ton'), '0')]).toEqual([4450000000000000n, 24400000n, null, null]);
});

test('links carry the network and the sum in its own units', () => {
  expect(payLink(net('ton'), '9.78')).toBe('ton://transfer/UQDebG1tgWkOPqidWTk5vUeEsVLuYBNSDLrnJKtxi-stable?amount=9780000000');
  expect(payLink(net('sol'), '0.117')).toBe('solana:7Exyzo6ihhvNSVXVe1F5g92RkhBC4W619LR2hJpzxGrP?amount=0.117');
  expect(payLink(net('arb'), '0.00445')).toBe('ethereum:0x8E58B353c91dC25c83A7Bb9bCd448776b37048be@42161?value=4450000000000000');
  expect(payLink(net('trx'), '5')).toBe('TAdKGzJ717wTmAqwVszcZB1gxUUVub9Z3z');
});

test('a browser wallet pays only in the chosen network', async () => {
  let chain = 1, obeys = true;
  const sent: any[] = [];
  vi.stubGlobal('window', {ethereum: {request: async ({method, params}: any) => {
    if (method === 'eth_requestAccounts') return ['0xme'];
    if (method === 'eth_chainId') return '0x' + chain.toString(16);
    if (method === 'wallet_switchEthereumChain') throw {code: 4902};
    if (method === 'wallet_addEthereumChain') { if (obeys) chain = Number(params[0].chainId); return null; }
    sent.push(params[0]);
  }}});
  await payHere(net('base'), 5n);
  expect(sent).toEqual([{from: '0xme', to: net('base').address, value: '0x5', chainId: '0x2105'}]);
  obeys = false;
  await expect(payHere(net('bsc'), 5n)).rejects.toThrow('chain');
  expect(sent.length).toBe(1);
  vi.unstubAllGlobals();
});
