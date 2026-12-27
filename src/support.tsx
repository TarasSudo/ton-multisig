// The page of donations: how much, in which network, one button.
import type {ComponentChildren} from 'preact';
import {useEffect, useMemo, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {coins, getPrices, hasWallet, NETWORKS, payHere, payLink, units, type Network, type Prices} from './donate';
import {errorText, t, type Key} from './i18n';
import {qr} from './qr';
import {CopyAddress, Note} from './ui';
import {connect, donate} from './wallet';

export const HEART = 'M12 20.5S3.5 15.6 3.5 9.3A4.6 4.6 0 0 1 12 6.8a4.6 4.6 0 0 1 8.5 2.5C20.5 15.6 12 20.5 12 20.5z';
const line = (d: string) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const tiers: {usd: number; name: Key; icon: ComponentChildren; mine?: boolean}[] = [
  {usd: 3, name: 'giveSmall', icon: line(HEART)},
  {usd: 7, name: 'giveHour', mine: true, icon: line('M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7.5V12l3 2')},
  {usd: 25, name: 'giveEvening', icon: line('M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5zM16 4v4M14 6h4')},
];

const logos: Record<string, [string, ComponentChildren]> = {
  ton: ['#0098ea', <path d="M6 7h12l-6 11zM12 7v11" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round" />],
  sol: ['#000', <><path d="M8.5 6.5H18l-2.5 2.7H6z" fill="#19fb9b" /><path d="M6 10.7h9.5l2.5 2.7H8.5z" fill="#6f7bf0" /><path d="M8.5 14.8H18l-2.5 2.7H6z" fill="#b04bf5" /></>],
  trx: ['#ff060a', <path d="M5.5 6.5l10 1.8 3 3L11 19zM5.5 6.5l6.5 6L11 19M12 12.5l6.5-1.2M12 12.5l3.5-4.2" fill="none" stroke="#fff" stroke-width="1.3" stroke-linejoin="round" />],
  bsc: ['#f0b90b', <path d="M12 4.5l3.5 3.5-1.8 1.8L12 8.1l-1.7 1.7L8.5 8zM6.3 10.2L8.1 12l-1.8 1.8L4.5 12zM17.7 10.2l1.8 1.8-1.8 1.8-1.8-1.8zM12 10.2l1.8 1.8-1.8 1.8-1.8-1.8zM8.5 16l1.8-1.8 1.7 1.7 1.7-1.7 1.8 1.8-3.5 3.5z" fill="#fff" />],
  eth: ['#627eea', <><path d="M12 3.5l5.2 8.7L12 15.3l-5.2-3.1z" fill="#fff" /><path d="M12 20.5l5.2-7.2L12 16.4l-5.2-3.1z" fill="#ffffffb0" /></>],
  arb: ['#213147', <><path d="M12 4l7 4v8l-7 4-7-4V8z" fill="none" stroke="#9dcced" stroke-width="1.3" /><path d="M8.3 16l3.2-8h1.3L9.8 16zM12.3 12.5l.8-2 2.4 5.5H14z" fill="#fff" /></>],
  base: ['#0000ff', <rect x="7" y="7" width="10" height="10" rx=".8" fill="#fff" />],
  pol: ['#6c00f6', <path d="M8.8 8l3.2 1.9v3.7l-3.2 1.9-3.2-1.9V9.9zM15.2 8.5l3.2 1.9v3.7L15.2 16 12 14.1" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" />],
  avax: ['#ff394a', <path d="M12 5.5L4.8 17.8h4.4l5-8.5zM16 12.3l-3.2 5.5h6.4z" fill="#fff" />],
};
const Logo = ({id}: {id: string}) => <svg class="logo" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill={logos[id][0]} />{logos[id][1]}</svg>;

function Code({text}: {text: string}) {
  const path = useMemo(() => qr(text).flatMap((row, y) => row.map((on, x) => on ? `M${x} ${y}h1v1h-1z` : '')).join(''), [text]);
  const size = useMemo(() => qr(text).length, [text]);
  return <svg class="code" viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label="QR" shape-rendering="crispEdges"><rect x="-3" y="-3" width={size + 6} height={size + 6} fill="#fff" /><path d={path} fill="#000" /></svg>;
}

const phone = () => /Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));

export function Support({me}: {me: Address | null}) {
  const [prices, setPrices] = useState<Prices | null>(null);
  const [failed, setFailed] = useState(false);
  const [usd, setUsd] = useState<number | null>(7);
  const [own, setOwn] = useState('');
  const [id, setId] = useState('ton');
  const [step, setStep] = useState<'' | 'connect' | 'wallet' | 'done'>('');
  const [error, setError] = useState('');
  useEffect(() => { getPrices().then(setPrices, () => setFailed(true)); }, []);
  const n: Network = NETWORKS.find(x => x.id === id)!, price = prices?.[n.price];
  // Without a price only a sum in coins is honest.
  const inCoins = !price && (failed || !!prices);
  const dollars = usd ?? Number(own.replace(',', '.'));
  const amount = inCoins ? own.trim() : price ? coins(dollars, price) : '';
  const sum = units(n, amount), ton = n.id === 'ton', here = ton || hasWallet(n);

  const pay = async () => {
    if (!sum) return;
    setError('');
    if (ton && !me) { setStep('connect'); return void connect(); }
    setStep('wallet');
    try {
      await (ton ? donate(me!, n.address, sum) : payHere(n, sum));
      setStep('done');
    } catch (e) {
      setStep('');
      setError(errorText(e));
    }
  };
  // The wallet was connected for this payment, so it goes on without another press.
  useEffect(() => { if (step === 'connect' && me) void pay(); }, [me?.toRawString()]);
  const change = (act: () => void) => { act(); setError(''); setStep(''); };

  if (step === 'done') return <div class="card stack center thanks"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={HEART} /></svg>
    <h1>{t('giveThanks')}</h1><p class="dim">{t('giveThanksText')}</p><button onClick={() => setStep('')}>{t('back')}</button></div>;
  return <>
    <div><h1>{t('giveTitle')}</h1><p class="dim">{t('giveText')}</p></div>
    <div class="card stack give">
      {!inCoins && <div class="tiers" role="group" aria-label={t('amount')}>{tiers.map(x => <button type="button" key={x.usd} aria-pressed={usd === x.usd} onClick={() => change(() => { setUsd(x.usd); setOwn(''); })}>
        {x.mine && <span class="badge mine">{t('giveMine')}</span>}{x.icon}<span>{t(x.name)}</span><b>${x.usd}</b></button>)}</div>}
      <label class="own"><span class="silent">{t('giveOwn')}</span><input type="text" inputmode="decimal" autocomplete="off" placeholder={inCoins ? t('giveOwnCoin', {coin: n.coin}) : t('giveOwn')} value={own}
        onFocus={() => { if (own) setUsd(null); }} onInput={e => { const x = e.currentTarget.value; change(() => { setOwn(x); setUsd(x.trim() ? null : 7); }); }} /><span aria-hidden="true">{inCoins ? n.coin : '$'}</span></label>
      <div class="nets" role="group" aria-label={t('giveNetwork')}>{NETWORKS.map(x => <button type="button" key={x.id} aria-pressed={x.id === id} onClick={() => change(() => setId(x.id))}><Logo id={x.id} />{x.name}</button>)}</div>
      {error && <Note kind="bad">{error}</Note>}
      {here ? <button class="primary" disabled={!sum || step === 'wallet'} onClick={pay}>{t(step === 'wallet' ? 'confirmInWallet' : 'giveSend', {n: amount || '…', coin: n.coin})}</button>
        : phone() && n.id !== 'trx' && <a class={'button primary' + (sum ? '' : ' off')} aria-disabled={!sum} href={sum ? payLink(n, amount) : undefined}>{t('giveSend', {n: amount || '…', coin: n.coin})}</a>}
      <details class="more by-hand" key={id} open={!here && (!phone() || n.id === 'trx')}><summary>{t('giveByHand')}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></summary>
        <div class="hand"><Code text={payLink(n, amount)} /><div class="stack tight">
          <strong>{amount && sum ? `${amount} ${n.coin}` : n.coin} · {n.name}</strong><CopyAddress text={n.address} />
          <span class="dim small">{t(n.id === 'trx' ? 'giveHandTron' : 'giveHand', {coin: n.coin, net: n.name})}</span></div></div></details>
    </div>
  </>;
}

// ---------- After an order ran ----------

const ASKED = 'multisig.thanked';
const mine = new Set<string>();
/** Remembers, until the page is closed, that this person has just taken part in the order. */
export const tookPart = (order: Address) => void mine.add(order.toRawString());

/** One quiet line at the moment the site was useful. Closed or followed once, it never comes back. */
export function Thanks({order}: {order: Address}) {
  const [open, setOpen] = useState(() => { try { return !localStorage.getItem(ASKED); } catch { return false; } });
  const close = () => {
    setOpen(false);
    try { localStorage.setItem(ASKED, '1'); } catch { /* Storage is off */ }
  };
  return open && mine.has(order.toRawString()) ? <div class="after"><a href="#/support" onClick={close}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={HEART} /></svg><span>{t('giveAfter')}</span></a>
    <button class="close" onClick={close} aria-label={t('close')} title={t('close')}>×</button></div> : null;
}
