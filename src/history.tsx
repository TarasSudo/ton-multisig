// What came to the multisig and what left it.
import {useEffect, useRef, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {friendly, short} from './address';
import {newActions, olderActions, readHistory, savedActions, type Actions, type Happened} from './api';
import {errorText, getLang, t} from './i18n';
import {shortId} from './order';
import {CopyAddress, Explorer, Failure, Icon, Loading, Marked, TonIcon} from './ui';
import {useName} from './names';
import {formatUnits} from './units';

const locale = () => getLang() === 'uk' ? 'uk-UA' : 'en-GB';
const dayOf = (time: number) => new Date(time * 1000).toLocaleDateString(locale(), {dateStyle: 'medium'});

function Line({x, text, me}: {x: Happened; text: string; me: Address | null}) {
  const title = x.kind === 'order' ? t(x.ok ? 'orderRan' : 'orderFailed') : x.kind === 'nft' || x.kind === 'other' ? x.name
    : `${x.out ? '−' : '+'}${formatUnits(x.amount, x.decimals, x.amount < 10n ** BigInt(x.decimals) ? 9 : 4)} ${x.name}`;
  const order = x.order !== null && `#/${text}/order/${x.order}`;
  const address = x.other && friendly(x.other, false), name = useName(x.other);
  return <li class={x.small ? 'minor' : ''}>
    <span class="event-icon">{x.kind === 'ton' ? <TonIcon /> : x.kind === 'order' ? <span class="icon" aria-hidden="true">✓</span> : <Icon src={x.image} name={x.name} square={x.kind === 'nft'} />}
      {x.kind !== 'order' && x.kind !== 'other' && <svg class={'way' + (x.out ? '' : ' in')} viewBox="0 0 24 24" aria-hidden="true"><path d={x.out ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6'} /></svg>}</span>
    <span class="event-main">
      <strong class={x.out || x.kind === 'order' ? '' : 'in'}>{x.nft ? <a href={`#/${text}/nft/${x.nft.toString()}`}>{title}</a> : x.kind === 'order' && order ? <a href={order}>{title}</a> : title}</strong>
      {address && <span class="who">{t(x.out ? 'h_to' : 'h_from')}<CopyAddress text={address}>{name ? <strong class="nick" title={address}>{name}</strong> : <span class="addr"><Marked text={short(address)} /></span>}</CopyAddress>
        {me && x.other!.equals(me) && <span class="badge me">{t('you')}</span>}</span>}
      {!x.ok && x.kind !== 'order' && <span class="badge bad">{t('st_failed')}</span>}
      {x.small && <span class={'badge ' + (x.kind === 'ton' ? '' : 'bad')}>{t(x.kind === 'ton' ? 'smallOne' : 'suspicious')}</span>}
      {x.comment && <span class="said">{x.comment}</span>}
    </span>
    <span class="event-side">{order && <a class="by" href={order}>{shortId(x.order!)}</a>}
      <time>{new Date(x.time * 1000).toLocaleTimeString(locale(), {timeStyle: 'short'})}</time>{x.tx && <Explorer text={x.tx} tx />}</span>
  </li>;
}

export function History({multisig, text, me}: {multisig: Address; text: string; me: Address | null}) {
  const [data, setData] = useState<Actions | null>(() => savedActions(multisig));
  const [state, setState] = useState<{busy: boolean; error: string}>({busy: true, error: ''});
  const [small, setSmall] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const load = async (older: Actions | null) => {
    setState({busy: true, error: ''});
    try {
      let next = older ? await olderActions(multisig, older) : await newActions(multisig);
      // A page may hold nothing but advertising. Then a few more are read, so that a press always shows something.
      const shown = (x: Actions | null) => x ? readHistory(multisig, x).filter(y => !y.small).length : 0;
      for (let i = 0; i < 3 && next.more && (older ? shown(next) === shown(older) : !shown(next)); i++) next = await olderActions(multisig, next);
      setData(next);
      setState({busy: false, error: ''});
    } catch (e) {
      setState({busy: false, error: errorText(e)});
    }
  };
  // What is saved is shown at once, the network is asked only for the news.
  useEffect(() => { void load(null); }, []);

  const all = data ? readHistory(multisig, data) : [];
  const hidden = all.filter(x => x.small).length, list = small ? all : all.filter(x => !x.small);
  const days = [...new Set(list.map(x => dayOf(x.time)))];
  // They may be far below, so the page goes to the first one.
  useEffect(() => {
    if (small) card.current?.querySelector('.minor')?.scrollIntoView({block: 'center', behavior: 'smooth'});
  }, [small]);
  return <div class="card stack" ref={card}>
    {hidden > 0 && <button class="minor-toggle" aria-pressed={small} title={t('smallWhat')} onClick={() => setSmall(!small)}>{t(small ? 'smallHide' : 'smallShow', {n: hidden})}</button>}
    {days.map(day => <><h3 class="day">{day}</h3>
      <ul class="events">{list.filter(x => dayOf(x.time) === day).map(x => <Line key={x.id} x={x} text={text} me={me} />)}</ul></>)}
    {data && !state.busy && !list.length && <p class="dim center">{t('noMoves')}</p>}
    {state.error && <Failure text={state.error} retry={() => load(data)} />}
    {state.busy && !list.length && <Loading />}
    {data?.more && list.length + hidden > 0 && <button disabled={state.busy} onClick={() => load(data)}>{t(state.busy ? 'loading' : 'older')}</button>}
  </div>;
}
