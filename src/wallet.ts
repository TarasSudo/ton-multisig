import {Address, beginCell, storeStateInit, type Cell, type StateInit} from '@ton/core';
import {TonConnectUI, THEME} from '@tonconnect/ui';

const MAINNET = '-239';
// The wallet app downloads the manifest itself, so a phone cannot read it from this computer.
// While the site runs on this computer or in the local network, the public demo manifest from the TON Connect project stands in.
const local = /^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(location.hostname);
const manifestUrl = local
  ? 'https://ton-connect.github.io/demo-dapp-with-wallet/tonconnect-manifest.json'
  : new URL('tonconnect-manifest.json', location.href.split('#')[0]).href;

const ui = new TonConnectUI({
  manifestUrl, language: 'en', uiPreferences: {theme: THEME.DARK}, analytics: {mode: 'off'},
});

export interface Connected {address: Address; name: string; testnet: boolean}

export function onWallet(listener: (wallet: Connected | null) => void) {
  const read = () => {
    const w = ui.wallet;
    listener(w ? {
      address: Address.parse(w.account.address), testnet: w.account.chain !== MAINNET,
      name: 'name' in w ? String(w.name) : w.device.appName,
    } : null);
  };
  read();
  return ui.onStatusChange(read);
}

export const connect = () => ui.openModal();
export const disconnect = () => ui.disconnect();

/** Opens the wallet for confirmation. The keys never leave it. */
export async function send(from: Address, to: Address, amount: bigint, body: Cell | null, init?: StateInit): Promise<void> {
  await ui.sendTransaction({
    validUntil: Math.floor(Date.now() / 1000) + 300,
    network: MAINNET,
    from: from.toRawString(),
    messages: [{
      // Bounceable: if the contract refuses, the TON comes back.
      address: to.toString({bounceable: true}),
      amount: amount.toString(),
      ...(body && {payload: body.toBoc().toString('base64')}),
      ...(init && {stateInit: beginCell().store(storeStateInit(init)).endCell().toBoc().toString('base64')}),
    }],
  });
}
