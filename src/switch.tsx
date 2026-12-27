// The address on top of a multisig page: a press opens the list of the other multisigs.
import type {ComponentChildren} from 'preact';
import {useEffect, useRef, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {friendly, parseAddress, short} from './address';
import {RECENT, approvalKnown, findCreated, findMultisigs, savedApprovals, savedCreated, savedFound, savedMultisig, type Membership} from './api';
import {copyText} from './clipboard';
import {t} from './i18n';
import {roleOf} from './multisig';
import {hiddenList, isApproved, savedList} from './saved';
import {AddressBar, Marked, Ring, useMenu} from './ui';
import {ton} from './units';

/** Asked once for each wallet: the list on the first page is the one that is kept fresh. */
const asked = new Map<string, Promise<Membership[]>>();
function ask(me: Address) {
  const key = me.toRawString();
  if (!asked.has(key)) asked.set(key, findMultisigs(me, RECENT).catch(() => { asked.delete(key); return savedFound(me) ?? []; }));
  return asked.get(key)!;
}

type State = 'good' | 'warn' | 'wait' | 'gone' | 'seen';
const order: State[] = ['good', 'wait', 'warn', 'gone', 'seen'];
/** More parts than this cannot be told apart in a small ring, so numbers are shown. */
const RING_MAX = 8;
const names = {good: 'approvedOne', warn: 'pendingOne', wait: 'updating', gone: 'removedBadge', seen: 'openedOne'} as const;

function Copy({text}: {text: string}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await copyText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return <button type="button" class={'copy-one' + (copied ? ' done' : '')} onClick={copy} aria-label={t(copied ? 'copied' : 'copy')} title={t(copied ? 'copied' : 'copy')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={copied ? 'M5 12.5l4.5 4.5L19 7.5' : 'M9 9h11v11H9zM5 15H4V4h11v1'} /></svg></button>;
}

/** A long list gets an arrow that turns it page by page. */
function Scroll({children}: {children: ComponentChildren}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<'none' | 'more' | 'end'>('none');
  const look = () => {
    const x = box.current;
    if (x) setPlace(x.scrollHeight <= x.clientHeight + 2 ? 'none' : x.scrollTop + x.clientHeight >= x.scrollHeight - 4 ? 'end' : 'more');
  };
  // Without a list of dependencies on purpose: rows arrive one by one.
  useEffect(look);
  const turn = () => {
    const x = box.current!;
    x.scrollTo({top: place === 'end' ? 0 : x.scrollTop + x.clientHeight - 44, behavior: 'smooth'});
  };
  return <><div class="ones" ref={box} onScroll={look}>{children}</div>
    {place !== 'none' && <button type="button" class={'next' + (place === 'end' ? ' up' : '')} onClick={turn} aria-label={t(place === 'end' ? 'listStart' : 'listMore')} title={t(place === 'end' ? 'listStart' : 'listMore')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>}</>;
}

export function SwitchBar({address, back, label, me, asking}: {
  address: Address; back: string; label: string; me: Address | null; /** The approvals are still on their way. */ asking: boolean;
}) {
  const {open, setOpen, box} = useMenu<HTMLDivElement>();
  const [found, setFound] = useState<Membership[] | null>(null);
  const [checked, setChecked] = useState(false);
  const [, redraw] = useState(0);
  const text = friendly(address, false);
  useEffect(() => {
    setFound(me && savedFound(me));
    setChecked(false);
    if (!open || !me) return;
    let alive = true;
    void ask(me).then(async list => {
      if (!alive) return;
      setFound(list);
      await findCreated(me, list.map(x => x.address), () => { if (alive) redraw(n => n + 1); });
      if (alive) setChecked(true);
    });
    return () => { alive = false; };
  }, [open, me?.toRawString()]);

  const rows = () => {
    const records = me ? savedApprovals(me) : {}, created = me ? savedCreated(me) : {}, hidden = hiddenList();
    const saved = savedList(), list = saved.map(x => ({text: x.address, at: parseAddress(x.address)!}));
    const add = (at: Address) => { if (!list.some(x => x.at.equals(at))) list.push({text: at.toString(), at}); };
    for (const x of found ?? []) add(x.address);
    add(address);
    return list.map(x => {
      const known = savedMultisig(x.at), other = found?.find(y => y.address.equals(x.at));
      const linked = !!me && (known ? !!roleOf(known, me) : !!other);
      // Anybody can list this wallet as a signer, so the ones that were not approved must look different.
      const key = x.at.toRawString();
      const state: State = !linked ? 'seen' : hidden.has(key) || records[key] === false ? 'gone' : isApproved(x.at, records) ? 'good' : (asking || !checked) && !approvalKnown(me!, x.at) ? 'wait' : 'warn';
      const made = state === 'good' && (created[x.at.toRawString()] || saved.some(y => y.made && y.address === x.text));
      // The one on the screen, then created by this wallet, approved, not approved, removed, only viewed.
      const place = x.at.equals(address) ? 0 : made ? 1 : 2 + order.indexOf(state);
      return {...x, state, made, place, done: known?.threshold ?? other?.threshold, total: known?.signers.length ?? other?.signers, balance: known?.balance};
    }).sort((a, b) => a.place - b.place);
  };
  return <div class="switch" ref={box}><AddressBar address={address} back={back} label={label}
    middle={<button type="button" class="bar-address" aria-expanded={open} title={t('switchTo')} onClick={() => setOpen(!open)}>
      <span class="addr"><Marked text={text} /></span><svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>} />
    {open && <div class="menu wide"><Scroll>
      {rows().map(x => {
        const here = x.at.equals(address);
        return <div key={x.at.toRawString()} class={'one ' + x.state + (here ? ' here' : '')}>
          <a href={'#/' + x.text} aria-current={here ? 'page' : undefined} title={t(x.made ? 'madeByYou' : names[x.state])} onClick={() => setOpen(false)}>
            <span class="rule" title={x.done && x.total ? t('threshold', {n: x.done, m: x.total}) : undefined}>{!x.done || !x.total ? null
              : x.total > RING_MAX ? <small>{x.done}/{x.total}</small> : <Ring done={x.done} total={x.total} size={24} />}</span>
            <span class="addr full"><Marked text={x.text} /></span><span class="addr brief" aria-hidden="true"><Marked text={short(x.text)} /></span>
            <span class="silent">{t(x.made ? 'madeByYou' : names[x.state])}</span>
            {x.balance !== undefined && <span class="sum">{ton(x.balance, x.balance < 10n ** 9n ? 4 : 2)} TON</span>}</a>
          <Copy text={x.text} /></div>;
      })}
    </Scroll></div>}
  </div>;
}
