// The page of donations: how much, in which network, one button.
import type {ComponentChildren} from 'preact';
import {useEffect, useMemo, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {copyText} from './clipboard';
import {apps, coins, getPrices, hasWallet, NETWORKS, payHere, payLink, units, type Network, type Prices} from './donate';
import {errorText, t, type Key} from './i18n';
import {qr} from './qr';
import {CopyAddress, Note} from './ui';
import {connect, donate} from './wallet';

export const HEART = 'M12 20.5S3.5 15.6 3.5 9.3A4.6 4.6 0 0 1 12 6.8a4.6 4.6 0 0 1 8.5 2.5C20.5 15.6 12 20.5 12 20.5z';
const line = (d: string) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const tiers: {usd: number; name: Key; icon: ComponentChildren; mine?: boolean}[] = [
  {usd: 3, name: 'giveCoffee', icon: line('M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11h1.5a2.5 2.5 0 0 1 0 5H17M8 3c-1 1.5 1 2.5 0 4M12.5 3c-1 1.5 1 2.5 0 4')},
  {usd: 5, name: 'givePizza', mine: true, icon: line('M3.5 8c5-4 12-4 17 0L12 21zM5.2 10.6c4-3 9.6-3 13.6 0M10 13h.01M13.5 12.5h.01M12 16.5h.01')},
  {usd: 12, name: 'giveServer', icon: line('M4 5h16v6H4zM4 13h16v6H4zM7.5 8h.01M7.5 16h.01M11 8h5M11 16h5')},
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

/** `start` is the network and the sum in dollars: a wallet that opens this page inside itself continues from the same place. */
export function Support({me, start}: {me: Address | null; start: string[]}) {
  const given = Number(start[1]) > 0 ? Number(start[1]) : 5, tier = tiers.some(x => x.usd === given);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [failed, setFailed] = useState(false);
  const [usd, setUsd] = useState<number | null>(tier ? given : null);
  const [own, setOwn] = useState(tier ? '' : String(given));
  const [id, setId] = useState(NETWORKS.some(x => x.id === start[0]) ? start[0] : 'ton');
  const [list, setList] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, look] = useState(0);
  const [step, setStep] = useState<'' | 'connect' | 'wallet' | 'done'>('');
  const [error, setError] = useState('');
  useEffect(() => {
    getPrices().then(setPrices, () => setFailed(true));
    // Browsers inside wallets add the wallet a moment after the page.
    const timers = [400, 1500, 3000].map(x => setTimeout(() => look(x), x));
    return () => timers.forEach(clearTimeout);
  }, []);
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
  const change = (act: () => void) => { act(); setError(''); setStep(''); setCopied(false); };
  const mobile = phone(), wallets = mobile && !here ? apps(n, amount, location.href.replace(/#.*/, '') + `#/support/${id}/${dollars}`) : [];
  // A press on the code does the best thing possible here: pays, opens a wallet or copies the address.
  const opens = mobile && !here ? (n.id === 'trx' ? wallets[0]?.href : sum ? payLink(n, amount) : undefined) : undefined;
  const copy = () => copyText(n.address).then(() => setCopied(true), () => {});
  const code = <><Code text={payLink(n, amount)} /><span class="tap">{t(copied ? 'copied' : opens ? 'giveTapOpen' : here && sum ? 'giveTapPay' : 'giveTapCopy')}</span></>;

  const hand = <div class="hand">{opens ? <a class="qr" href={opens} rel="noreferrer">{code}</a> : <button type="button" class="qr" disabled={step === 'wallet'} onClick={here && sum ? pay : copy}>{code}</button>}
    <div class="stack tight">{!here && <strong>{sum ? `${amount} ${n.coin}` : n.coin} · {n.name}</strong>}<CopyAddress text={n.address} />
    {n.id === 'trx' && !here && <span class="dim small">{t('giveHandTron')}</span>}</div></div>;

  if (step === 'done') return <div class="card stack center thanks"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={HEART} /></svg>
    <h1>{t('giveThanks')}</h1><p class="dim">{t('giveThanksText')}</p><button onClick={() => setStep('')}>{t('back')}</button></div>;
  return <>
    <div><h1>{t('giveTitle')}</h1><p class="dim">{t('giveText')}</p></div>
    <div class="card stack give">
      {!inCoins && <div class="tiers" role="group" aria-label={t('amount')}>{tiers.map(x => <button type="button" key={x.usd} aria-pressed={usd === x.usd} onClick={() => change(() => { setUsd(x.usd); setOwn(''); })}>
        {x.mine && <span class="badge mine">{t('giveMine')}</span>}{x.icon}<span>{t(x.name)}</span><b>${x.usd}</b></button>)}</div>}
      <label class="own"><span class="silent">{t('giveOwn')}</span><input type="text" inputmode="decimal" autocomplete="off" placeholder={inCoins ? t('giveOwnCoin', {coin: n.coin}) : t('giveOwn')} value={own}
        onFocus={() => { if (own) setUsd(null); }} onInput={e => { const x = e.currentTarget.value; change(() => { setOwn(x); setUsd(x.trim() ? null : 5); }); }} /><span aria-hidden="true">{inCoins ? n.coin : '$'}</span></label>
      <div class="nets" role="group" aria-label={t('giveNetwork')}>{NETWORKS.filter(x => list || x.id === 'ton' || x.id === id).map(x => <button type="button" key={x.id} aria-pressed={x.id === id} onClick={() => change(() => { setId(x.id); setList(false); })}><Logo id={x.id} />{x.name}</button>)}
        {!list && <button type="button" class="others" aria-expanded={false} onClick={() => setList(true)}>{t('giveOthers')}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>}</div>
      {error && <Note kind="bad">{error}</Note>}
      {here ? <button class="primary" disabled={!sum || step === 'wallet'} onClick={pay}>{t(step === 'wallet' ? 'confirmInWallet' : 'giveSend', {n: amount || '…', coin: n.coin})}</button>
        : !!wallets.length && <div class="stack tight apps"><span class="dim small">{t('giveVia', {n: amount, coin: n.coin})}</span>
          {wallets.map((x, i) => <a key={x.href} class={'button' + (i ? '' : ' primary')} href={x.href} rel="noreferrer">{x.name || t('giveOther')}</a>)}</div>}
      {here || mobile ? <details class="more by-hand" key={id}><summary>{t('giveByHand')}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></summary>{hand}</details> : hand}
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
