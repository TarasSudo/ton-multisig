# TON Multisig

A site for [multisig v2](https://github.com/ton-blockchain/multisig-contract-v2) wallets: balance, tokens, NFTs, signers, orders.
It runs entirely in the browser. Keys and seed phrases never reach it, signing happens in the wallet through TON Connect.

- `src/multisig.ts`: building and reading contract data. No network, covered by tests.
- `src/api.ts`: public data from toncenter.com, `.ton` domains.
- `src/build.tsx`, `src/search.ts`: creating a multisig and searching for an address ending (`src/gpu.ts` does it on the graphics card, workers are the fallback).
- `src/create.tsx`, `src/review.tsx`, `src/order.tsx`: forms, the check before signing, order page.
- `src/history.tsx`, `src/nft.tsx`, `src/switch.tsx`: the history of a multisig, the page of an NFT, the menu of multisigs.
- `src/support.tsx`, `src/donate.ts`, `src/solana.ts`, `src/qr.ts`: donations. Only this page asks CoinGecko for prices, and a Solana node when paying with Phantom.
- `tests/`: the real multisig code in the TON emulator, with real NFT and token contracts copied from mainnet.

## Run

Node.js 22+ and pnpm: `pnpm install`, `pnpm test`, `pnpm build`. Open the result:

    python3 -m http.server 8001 --bind 127.0.0.1 --directory dist

To open it from other devices in the same Wi-Fi, replace `127.0.0.1` with the address of this computer (`hostname -I`).
The search then uses the processor, because browsers give the graphics card only to HTTPS and localhost.

Then http://127.0.0.1:8001/

## Publishing

The site is static: publish the contents of `dist` on GitHub Pages or any other host. There is no server part.

Wallets download `tonconnect-manifest.json` themselves. It is written for https://tarassudo.github.io/ton-multisig/;
for another address change `url` and `iconUrl` in `public/tonconnect-manifest.json` and build again. On localhost a phone
cannot read it, so the demo manifest of the TON Connect project is used and the wallet shows "Demo Dapp with wallet".

## What stays in the browser

`localStorage` keeps the list of multisigs, the unfinished creation form, names given to addresses,
and copies of balances, orders, history, tokens and NFTs.
Copies are only shown while the network is asked for news. Before signing everything is read again. Executed orders never
change, so they are read once.

## Approved multisigs

Anybody can list any wallet as a signer, so the first page shows only approved multisigs. An approval is a comment
`multisig approve EQ…` (or `multisig remove EQ…`) that the wallet sends to itself. Only messages whose sender and recipient
are both this wallet count. Other sites do not know about these comments.

## Rules the code relies on

- Orders and signatures cannot carry a comment, the contract refuses them. The comment about this site goes to the multisig as a
  separate message of 0.001 TON, if the wallet can send two messages at once. A new multisig carries it in the creation message.
- The order number comes from the contract (`next_order_seqno`). A wrong number makes the contract return the order.
- A new order carries 0.2 TON. What is left goes to the multisig before the order runs, so "Withdraw all" uses send mode 128
  (whole balance) as the last action.
- If the multisig has too little TON, the whole order fails and is used up. The site checks this before creating an order and
  before the last signature.
