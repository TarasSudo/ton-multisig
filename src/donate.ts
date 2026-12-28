// Where donations go and how each network is asked for a transfer. Nothing is sent without a confirmation in the wallet.
import {lastBlock, to58, transfer} from './solana';
import {parseUnits} from './units';

const EVM = '0x8E58B353c91dC25c83A7Bb9bCd448776b37048be';
export interface Network {
  id: string; name: string; coin: string; decimals: number; address: string; /** Name of the coin at the price service */ price: string;
  /** Only for networks of the Ethereum family */ chain?: number; rpc?: string; explorer?: string;
}
export const NETWORKS: Network[] = [
  {id: 'ton', name: 'TON', coin: 'TON', decimals: 9, address: 'UQDebG1tgWkOPqidWTk5vUeEsVLuYBNSDLrnJKtxi-stable', price: 'the-open-network'},
  {id: 'sol', name: 'Solana', coin: 'SOL', decimals: 9, address: '7Exyzo6ihhvNSVXVe1F5g92RkhBC4W619LR2hJpzxGrP', price: 'solana'},
  {id: 'trx', name: 'Tron', coin: 'TRX', decimals: 6, address: 'TAdKGzJ717wTmAqwVszcZB1gxUUVub9Z3z', price: 'tron'},
  {id: 'bsc', name: 'BSC', coin: 'BNB', decimals: 18, address: EVM, price: 'binancecoin', chain: 56, rpc: 'https://bsc-dataseed.bnbchain.org', explorer: 'https://bscscan.com'},
  {id: 'eth', name: 'Ethereum', coin: 'ETH', decimals: 18, address: EVM, price: 'ethereum', chain: 1},
  {id: 'arb', name: 'Arbitrum', coin: 'ETH', decimals: 18, address: EVM, price: 'ethereum', chain: 42161, rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io'},
  {id: 'base', name: 'Base', coin: 'ETH', decimals: 18, address: EVM, price: 'ethereum', chain: 8453, rpc: 'https://mainnet.base.org', explorer: 'https://basescan.org'},
  {id: 'pol', name: 'Polygon', coin: 'POL', decimals: 18, address: EVM, price: 'polygon-ecosystem-token', chain: 137, rpc: 'https://polygon-rpc.com', explorer: 'https://polygonscan.com'},
  {id: 'avax', name: 'Avalanche', coin: 'AVAX', decimals: 18, address: EVM, price: 'avalanche-2', chain: 43114, rpc: 'https://api.avax.network/ext/bc/C/rpc', explorer: 'https://snowtrace.io'},
];

export type Prices = Record<string, number>;
const KEY = 'multisig.prices';
/** One request for all coins, only on the page of donations. It carries nothing about the visitor. */
export async function getPrices(): Promise<Prices> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && Date.now() - saved.time < 600_000) return saved.data;
  } catch { /* Asked again */ }
  const ids = [...new Set(NETWORKS.map(x => x.price))];
  const response = await fetch('https://api.coingecko.com/api/v3/simple/price?vs_currencies=usd&ids=' + ids.join(','),
    {signal: AbortSignal.timeout(12_000), referrerPolicy: 'no-referrer'});
  if (!response.ok) throw Error('network');
  const answer = await response.json(), data: Prices = {};
  for (const x of ids) if (Number.isFinite(answer[x]?.usd) && answer[x].usd > 0) data[x] = answer[x].usd;
  try { localStorage.setItem(KEY, JSON.stringify({time: Date.now(), data})); } catch { /* Storage is off */ }
  return data;
}

/** Dollars to coins with three meaningful digits: "9.78", "0.00445". */
export function coins(usd: number, price: number): string {
  const x = usd / price;
  if (!Number.isFinite(x) || x <= 0) return '';
  const digits = Math.min(6, Math.max(0, 2 - Math.floor(Math.log10(x)))), text = x.toFixed(digits);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}
export const units = (n: Network, amount: string) => parseUnits(amount, n.decimals) || null;

/** What a wallet on a phone reads from the link or the QR code. Tron has no common form with a sum, so it gets the address. */
export function payLink(n: Network, amount: string): string {
  const sum = units(n, amount);
  if (n.id === 'ton') return `ton://transfer/${n.address}${sum ? '?amount=' + sum : ''}`;
  if (n.id === 'sol') return `solana:${n.address}${sum ? '?amount=' + amount.trim().replace(',', '.') : ''}`;
  if (n.chain) return `ethereum:${n.address}@${n.chain}${sum ? '?value=' + sum : ''}`;
  return n.address;
}

/** Numbers of the networks in Trust Wallet */
const TRUST: Record<string, number> = {sol: 501, trx: 195, bsc: 20000714, eth: 60, arb: 10042221, base: 8453, pol: 966, avax: 10009000};
/** Wallets on a phone. A page can't learn which of them are installed, so the person picks. Some take the sum from the link,
 *  Phantom and TronLink open this page inside themselves, where the button pays right away. */
export function apps(n: Network, amount: string, here: string): {name: string; href: string}[] {
  const sum = units(n, amount);
  if (!sum) return [];
  const trust = {name: 'Trust Wallet', href: `https://link.trustwallet.com/send?asset=c${TRUST[n.id]}&address=${n.address}&amount=${amount.trim().replace(',', '.')}`};
  const other = {name: '', href: payLink(n, amount)}, site = here.replace(/#.*/, '');
  if (n.chain) return [{name: 'MetaMask', href: `https://link.metamask.io/send/${n.address}@${n.chain}?value=${sum}`}, trust, other];
  if (n.id === 'sol') return [{name: 'Phantom', href: `https://phantom.com/ul/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(site)}`}, trust, other];
  if (n.id === 'trx') return [{name: 'TronLink', href: 'tronlinkoutside://pull.activity?param=' + encodeURIComponent(JSON.stringify({url: here, action: 'open', protocol: 'tronlink', version: '1.0'}))}, trust];
  return [{name: 'Tonkeeper', href: `https://app.tonkeeper.com/transfer/${n.address}?amount=${sum}`}, other];
}

const page = () => window as any;
/** A wallet in this browser that can show the transfer right away. */
export const hasWallet = (n: Network): boolean => n.id === 'sol' ? !!page().phantom?.solana?.request : n.chain ? !!page().ethereum?.request : n.id === 'trx' ? !!page().tronLink?.request : false;

const failed = (e: any): never => {
  if (e?.code === 4001 || /reject|declin|denied|cancel/i.test(String(e?.message ?? e))) throw Error('rejected');
  throw e instanceof Error ? e : Error(String(e?.message ?? e));
};

export async function payHere(n: Network, sum: bigint): Promise<void> {
  try {
    if (n.chain) await payEvm(n, sum);
    else if (n.id === 'trx') await payTron(n, sum);
    else await paySolana(n, sum);
  } catch (e) { failed(e); }
}

async function payEvm(n: Network, sum: bigint) {
  const wallet = page().ethereum, chainId = '0x' + n.chain!.toString(16);
  const [from] = await wallet.request({method: 'eth_requestAccounts'});
  if (!from) throw Error('rejected');
  const now = async () => Number(await wallet.request({method: 'eth_chainId'}));
  if (await now() !== n.chain) {
    try {
      await wallet.request({method: 'wallet_switchEthereumChain', params: [{chainId}]});
    } catch (e: any) {
      if ((e?.code !== 4902 && e?.data?.originalError?.code !== 4902) || !n.rpc) throw e;
      await wallet.request({method: 'wallet_addEthereumChain', params: [{chainId, chainName: n.name, rpcUrls: [n.rpc], blockExplorerUrls: [n.explorer],
        nativeCurrency: {name: n.coin, symbol: n.coin, decimals: n.decimals}}]});
    }
    // The same number of coins costs very different money in another network.
    if (await now() !== n.chain) throw Error('chain');
  }
  await wallet.request({method: 'eth_sendTransaction', params: [{from, to: n.address, value: '0x' + sum.toString(16), chainId}]});
}

async function payTron(n: Network, sum: bigint) {
  const link = page().tronLink, answer = await link.request({method: 'tron_requestAccounts'});
  if (answer?.code !== 200 && !link.tronWeb?.defaultAddress?.base58) throw Error('rejected');
  const web = link.tronWeb, from = web.defaultAddress.base58;
  const signed = await web.trx.sign(await web.transactionBuilder.sendTrx(n.address, Number(sum), from));
  const result = await web.trx.sendRawTransaction(signed);
  if (!result?.result) throw Error('other');
}

async function paySolana(n: Network, sum: bigint) {
  const wallet = page().phantom.solana;
  const from = String((await wallet.connect())?.publicKey ?? wallet.publicKey);
  if (from === n.address) throw Error('author');
  const message = to58(transfer(from, n.address, sum, await lastBlock()));
  await wallet.request({method: 'signAndSendTransaction', params: {message}});
}
