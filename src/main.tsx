import './polyfill';
import '@fontsource-variable/geologica/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './style.css';
import {render} from 'preact';
import {useEffect, useRef, useState} from 'preact/hooks';
import type {ComponentChildren} from 'preact';
import type {Address} from '@ton/core';
import {friendly, parseAddress} from './address';
import {
  assetsChanged, approvalKnown, findMultisigs, findCreated, getApprovals, RECENT, savedApprovals, savedFound, getBalances, getJettons, getMultisig, getNfts, getOrderList, savedJettons, savedMultisig, savedNfts, savedOrders, isDomain, resolveDomain, type Order, type Times,
} from './api';
import {EditSigners, NewOrder, type Kind} from './create';
import {APPROVAL_VALUE, approvalBody} from './approvals';
import {Build} from './build';
import {Guide} from './guide';
import {History} from './history';
import {NftPage} from './nft';
import {date, getLang, errorText, setLang, t, timeAgo, type Key, type Lang} from './i18n';
import {readOrder, roleOf} from './multisig';
import {Badge, OrderPage, shortId, statusOf} from './order';
import {approve, isApproved, isRemoved, remember, remove, restore, savedList} from './saved';
import {Addr, AddressBar, Failure, Hint, Icon, Loading, Marked, NftCard, Note, Ring, TonIcon, Updating, useLoad} from './ui';
import {formatUnits, ton} from './units';
import {untilTrue} from './review';
import {HEART, Support} from './support';
import {SwitchBar} from './switch';
import {connect, disconnect, onWallet, send, type Connected} from './wallet';

// Pages live after "#", so the site works from any folder without a server.
const go = (...parts: string[]) => { location.hash = '/' + parts.join('/'); };
const useRoute = () => {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(x => {
    // A broken link must not leave an empty page.
    try { return decodeURIComponent(x); } catch { return x; }
  });
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => { setRoute(read()); scrollTo(0, 0); };
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return route;
};

function Header({wallet, lang, onLang}: {wallet: Connected | null; lang: Lang; onLang: (lang: Lang) => void}) {
  const [open, setOpen] = useState(false);
  const text = wallet && friendly(wallet.address, true);
  return <>
    <header>
      <a class="brand" href="#/"><Ring done={2} total={3} size={26} />{t('title')}</a>
      <select aria-label="Language / Мова" value={lang} onChange={e => onLang(e.currentTarget.value as Lang)}>
        <option value="en">EN</option><option value="uk">УКР</option>
      </select>
      {wallet ? <button aria-expanded={open} onClick={() => setOpen(!open)}><b class="form">{text!.slice(0, 2)}</b>{text!.slice(2, 4)}…{text!.slice(-4)}</button>
        : <button class="primary" onClick={connect}>{t('connect')}</button>}
    </header>
    {wallet && open && <div class="card stack tight" style="margin-bottom:16px"><Addr address={wallet.address} wallet />
      <button onClick={() => { setOpen(false); void disconnect(); }}>{t('disconnect')}</button></div>}
    {wallet?.testnet && <div style="margin-bottom:16px"><Note kind="bad">{t('testnet')}</Note></div>}
  </>;
}

const pages: [string, Key][] = [['', 'wallets'], ['create', 'create'], ['guide', 'guide']];
const Pages = ({now}: {now: string}) => <nav class="tabs pages">{pages.map(([path, name]) =>
  <a key={path} href={'#/' + path} aria-current={path === now ? 'page' : undefined}>{t(name)}</a>)}</nav>;

/** Sends a comment from the wallet to itself and waits until the network shows it. */
function Record({me, address, approved, label, onDone}: {me: Address; address: Address; approved: boolean; label: Key; onDone: () => void}) {
  const [step, setStep] = useState<'' | 'wallet' | 'network'>('');
  const [error, setError] = useState('');
  const run = async () => {
    setError('');
    setStep('wallet');
    try {
      await send(me, me, APPROVAL_VALUE, approvalBody(address, approved));
    } catch (e) {
      setError(errorText(e));
      return setStep('');
    }
    setStep('network');
    const ok = await untilTrue(async () => (await getApprovals(me))[address.toRawString()] === approved);
    setStep('');
    if (ok) onDone();
    else setError(t('waitLong'));
  };
  return <span class="record"><button class="small" disabled={!!step} onClick={run}>
    {t(step === 'wallet' ? 'confirmInWallet' : step ? 'recording' : label)}</button>
    {error && <span class="bad small" role="alert">{error}</span>}</span>;
}

function CheckWallet() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async (e: Event) => {
    e.preventDefault();
    let address = parseAddress(value);
    if (!address && isDomain(value)) {
      setBusy(true);
      try {
        address = await resolveDomain(value);
        if (!address) setError('e_domain');
      } catch {
        setError('e_network');
      }
      setBusy(false);
    } else if (!address) setError('e_address');
    if (address) go('wallet', friendly(address, true));
  };
  return <form class="card" onSubmit={check}>
    <label for="wallet">{t('checkTitle')}</label>
    <div class="join"><input id="wallet" type="text" placeholder={t('recipientHint')} value={value} aria-invalid={!!error} autocomplete="off"
      autocapitalize="off" spellcheck={false} onInput={e => { setValue(e.currentTarget.value); setError(null); }} />
      <button class="primary" disabled={busy}>{t('check')}</button></div>
    <span class={'small ' + (error ? 'bad' : 'dim')} aria-live="polite">{t(error ?? (busy ? 'resolving' : 'checkText'))}</span>
  </form>;
}

function WalletPage({address}: {address: Address}) {
  const raw = address.toRawString();
  const found = useLoad(() => findMultisigs(address), [raw]);
  const list = found.data;
  const balances = useLoad(async () => list?.length ? getBalances(list.map(x => x.address)) : null, [list]);
  return <div class="stack"><AddressBar address={address} wallet back="#/guide" label={t('back')} /><div class="split inner"><Pages now="guide" /><div class="stack">
    <div class="card stack"><div class="row"><h2>{t('linkedTo')}</h2>{!!list?.length && <span class="badge">{list.length}</span>}</div>
      {found.error ? <Failure text={found.error} retry={found.reload} /> : !list ? <Loading />
        : !list.length ? <p class="dim">{t('notLinked')}</p>
          : <ul class="list">{list.map(x => {
            const balance = balances.data?.get(x.address.toRawString());
            return <li key={x.address.toRawString()}><a class="item" href={'#/' + x.address.toString()}>
              <Ring done={x.threshold} total={x.signers} size={40} />
              <span class="grow"><span class="addr"><Marked text={x.address.toString()} /></span>
                <span class="chips dim small">{t('threshold', {n: x.threshold, m: x.signers})}{balance !== undefined && ` · ${ton(balance, 2)} TON`}
                  {x.signer && <span class="badge good">{t('isSigner')}</span>}
                  {x.proposer && <span class="badge">{t('isProposer')}</span>}</span></span></a></li>;
          })}</ul>}
    </div>
    {!!list?.length && <p class="dim small center">{t('linkedNote')}</p>}
  </div></div></div>;
}

function Home({me}: {me: Address | null}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const [, redraw] = useState(0);
  const [checked, setChecked] = useState(false);
  const mine = useLoad(async force => me ? findMultisigs(me, force ? 0 : RECENT) : [], [me?.toRawString()], 0, () => me && savedFound(me));
  const network = useLoad(async () => me ? getApprovals(me, RECENT) : null, [me?.toRawString()]);
  useEffect(() => {
    let alive = true;
    setChecked(false);
    if (me && mine.data) void findCreated(me, mine.data.map(x => x.address), () => { if (alive) redraw(n => n + 1); }).then(() => { if (alive) setChecked(true); });
    return () => { alive = false; };
  }, [me?.toRawString(), mine.data]);
  const records = me ? savedApprovals(me) : {};
  const [showRemoved, setShowRemoved] = useState(false);
  const [asking, setAsking] = useState('');
  const [finding, setFinding] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (finding) field.current?.focus(); }, [finding]);
  const open = (e: Event) => {
    e.preventDefault();
    const address = parseAddress(value);
    setError(!address);
    if (address) go(friendly(address, false));
  };
  const saved = savedList();
  const found = mine.data ?? [];
  const isSaved = (at: Address) => saved.some(x => parseAddress(x.address)!.equals(at));
  const every = [...saved.map(x => ({address: x.address, at: parseAddress(x.address)!, made: x.made})),
    ...found.filter(x => !isSaved(x.address)).map(x => ({address: x.address.toString(), at: x.address, made: false}))];
  /** A copy kept in the browser answers at once, the network answers for the rest. */
  const roleAt = (at: Address): Key | null => {
    if (!me) return null;
    const known = savedMultisig(at), role = known && roleOf(known, me), other = found.find(x => x.address.equals(at));
    const signer = role ? role.signer : other?.signer;
    return signer === undefined ? null : signer ? 'signerBadge' : 'proposerBadge';
  };
  const removed = every.filter(x => me && roleAt(x.at) && isRemoved(x.at, me, records)), list = every.filter(x => !removed.includes(x));
  const linked = list.filter(x => roleAt(x.at));
  const yours = linked.filter(x => isApproved(x.at, records)), rest = linked.filter(x => !isApproved(x.at, records)), others = list.filter(x => !roleAt(x.at));
  // Until the records arrive nobody knows whether these are approved, so they are not called "not approved".
  const unknown = (at: Address) => !!me && !approvalKnown(me, at) && (!network.data || !checked);
  const asked = rest.filter(x => unknown(x.at)), pending = rest.filter(x => !unknown(x.at));
  const about = (at: Address) => {
    const known = savedMultisig(at);
    const n = known ? {n: known.threshold, m: known.signers.length} : null;
    const other = found.find(x => x.address.equals(at));
    return [n ? t('threshold', n) : other && t('threshold', {n: other.threshold, m: other.signers}), known && ton(known.balance, 2) + ' TON'].filter(Boolean).join(' · ');
  };
  const ringOf = (at: Address): [number, number] => {
    const known = savedMultisig(at), other = found.find(x => x.address.equals(at));
    return known ? [known.threshold, known.signers.length] : other ? [other.threshold, other.signers] : [0, 3];
  };
  const rows = (items: typeof list, ask = false, gone = false) => items.length > 0 && <ul class="list">{items.map(x => <li key={x.at.toRawString()} class="item ask">
    <a class="item" href={'#/' + x.address}><Ring done={ringOf(x.at)[0]} total={ringOf(x.at)[1]} size={40} />
      <span class="grow"><span class="addr"><Marked text={x.address} /></span>
        <span class="chips dim small">{about(x.at)}{roleAt(x.at) === 'proposerBadge' && <span class="badge">{t('proposerBadge')}</span>}
          {gone && <span class="badge bad">{t('removedBadge')}</span>}
          {x.made && <span class="badge good">{t('made')}</span>}</span></span></a>
    {me && gone && (records[x.at.toRawString()] === false
      // Removed in the network: only a new record brings it back everywhere.
      ? <Record me={me} address={x.at} approved label="restore" onDone={() => { approve(x.address, me); redraw(n => n + 1); }} />
      : <span class="record"><button onClick={() => { restore(x.at, me); redraw(n => n + 1); }}>{t('restore')}</button></span>)}
    {me && !gone && roleAt(x.at) && (ask || (network.data && !records[x.at.toRawString()])) && <Record me={me} address={x.at} approved
      label={ask ? 'approveList' : 'recordList'} onDone={() => { approve(x.address, me); redraw(n => n + 1); }} />}
    {!gone && <button class="close" aria-label={t('removeSaved')} title={t('removeHint')} onClick={() => {
      const key = x.at.toRawString();
      if (!ask && records[key]) return setAsking(asking === key ? '' : key);
      remove(x.at, me);
      redraw(n => n + 1);
    }}>×</button>}
    {me && asking === x.at.toRawString() && <div class="where"><Note><div class="stack tight"><span>{t('removeWhere')}</span><div class="actions">
      <button class="small" onClick={() => { remove(x.at, me); setAsking(''); }}>{t('removeHere')}</button>
      <Record me={me} address={x.at} approved={false} label="removeEverywhere" onDone={() => { remove(x.at, me); setAsking(''); }} />
    </div></div></Note></div>}</li>)}</ul>;
  return <div class="stack">
    {!me && <div class="intro"><Ring done={2} total={3} size={132}><b>2/3</b></Ring>
      <div class="stack tight"><h1>{t('homeTitle')}</h1><p class="dim">{t('homeText')}</p></div></div>}
    <div class="card stack"><div class="row"><h2>{t('yourList')}</h2><span class="tools"><Updating when={!!me && linked.length > 0 && (mine.loading || (asked.length > 0 && !network.error))} />
      <button class="find" aria-expanded={finding} aria-label={t('openByAddress')} title={t('openByAddress')} onClick={() => setFinding(!finding)}>
        <svg viewBox="0 0 24 24"><path d={finding ? 'M6 6l12 12M18 6L6 18' : 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13M15.3 15.3L20 20'} /></svg></button></span></div>
      {finding && <form onSubmit={open} onKeyDown={e => { if (e.key === 'Escape') setFinding(false); }}>
        <div class="join"><input id="multisig" ref={field} type="text" placeholder="EQ… / UQ…" value={value} aria-label={t('addressLabel')} aria-invalid={error}
          autocomplete="off" autocapitalize="off" spellcheck={false} onInput={e => { setValue(e.currentTarget.value); setError(false); }} />
          <button class="primary">{t('open')}</button></div>
        {error && <span class="bad small">{t('e_address')}</span>}
      </form>}
      {rows(yours)}
      {me && network.error && asked.length > 0 && <Failure text={network.error} retry={network.reload} />}
      {me && !mine.loading && asked.length > 0 && !yours.length && !network.error && <Loading />}
      {me && mine.loading && !linked.length && <Loading />}
      {me && mine.error && <Failure text={mine.error} retry={mine.reload} />}
      {me && !mine.loading && !mine.error && !yours.length && !asked.length && <><p class="dim">{t(linked.length || removed.length ? 'noneApproved' : 'noneFound')}</p>
        <button class="primary" onClick={() => go('create')}>{t('createTitle')}</button></>}
      {!me && <><p class="dim">{t('connectHint')}</p><button class="primary" onClick={connect}>{t('connect')}</button></>}
    </div>
    {pending.length + removed.length > 0 && <details class="card fold"><summary>{t('pendingList')}<span class="badge">{pending.length}</span></summary>
      <div class="stack"><Hint id="pending"><p>{t('pendingText')}</p>{pending.length > 0 && <p>{t('approveCostNote')}</p>}</Hint>{rows(pending, true)}
        {removed.length > 0 && <button class="plain small" aria-expanded={showRemoved} onClick={() => setShowRemoved(!showRemoved)}>{t(showRemoved ? 'hideRemoved' : 'unhide')} ({removed.length})</button>}
        {showRemoved && rows(removed, false, true)}</div></details>}
    {others.length > 0 && <details class="card fold" open={!me}><summary>{t('openedList')}<span class="badge">{others.length}</span></summary>{rows(others)}</details>}
  </div>;
}

/** When it ran, or since when it waits. */
function OrderTime({order, times}: {order: Order; times: Map<string, Times>}) {
  const {made, ran} = times.get(order.address.toRawString()) ?? {};
  const time = order.sent ? ran : made;
  return time ? <span class="time" title={date(time)}><i> · </i>{order.sent ? timeAgo(time) : t('createdAgo', {n: timeAgo(time)})}</span> : null;
}

const PAUSE = 10 * 60_000;

/** A warning that can be put off, but not switched off: it returns in ten minutes. */
function Later({id, children}: {id: string; children: ComponentChildren}) {
  const key = 'multisig.later.' + id;
  const read = () => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } };
  const [until, setUntil] = useState(read);
  // A clock set back must not hide it for longer than the pause.
  const rest = Math.min(until - Date.now(), PAUSE);
  useEffect(() => {
    if (rest <= 0) return;
    const timer = setTimeout(() => setUntil(0), rest);
    return () => clearTimeout(timer);
  }, [until]);
  if (rest > 0) return null;
  return <div class="note warn later"><div class="stack tight">{children}</div>
    <button class="close" aria-label={t('hideLater')} title={t('hideLater')} onClick={() => {
      const time = Date.now() + PAUSE;
      try { localStorage.setItem(key, String(time)); } catch { /* Hidden until a reload */ }
      setUntil(time);
    }}>×</button></div>;
}

function MultisigPage({text, address, path, me}: {text: string; address: Address; path: string[]; me: Address | null}) {
  const raw = address.toRawString();
  const state = useLoad(() => getMultisig(address), [raw], 30_000, () => savedMultisig(address));
  const ready = !!state.data;
  const [, redraw] = useState(0);
  const approvals = useLoad(async () => me ? (await Promise.all([getApprovals(me, RECENT), findCreated(me, [address])]))[0] : null, [me?.toRawString()]);
  const orders = useLoad(() => getOrderList(address), [raw], 45_000, () => savedOrders(address));
  const assetsOpen = !path[0] || path[0] === 'assets';
  const jettons = useLoad(async force => assetsOpen ? getJettons(address, force) : null, [raw, assetsOpen], 0, () => savedJettons(address));
  const nfts = useLoad(async force => assetsOpen ? getNfts(address, force) : null, [raw, assetsOpen], 0, () => savedNfts(address));
  useEffect(() => { if (ready) remember(text); }, [ready, raw]);

  const multisig = state.data;
  const page = path[0] ?? 'assets';
  const pending = multisig ? orders.data?.list.filter(x => statusOf(x, multisig, null) === 'pending') ?? [] : [];
  const waiting = pending.length;
  const forMe = me ? pending.filter(x => x.signers.some((y, i) => y.equals(me) && !x.approvals[i])) : [];
  const refresh = () => { assetsChanged(address); state.reload(); orders.reload(); };
  // Does not wait for the multisig: both are read by one request.
  if (page === 'order' && /^\d{1,78}$/.test(path[1] ?? '') && BigInt(path[1]) < 1n << 256n) {
    return <div class="stack wide-order"><SwitchBar me={me} asking={approvals.loading} address={address} back={'#/' + text + '/orders'} label={t('back')} />
      <OrderPage key={path[1]} multisig={address} seqno={BigInt(path[1])} me={me} waitingOrders={waiting} onChange={refresh} /></div>;
  }
  if (!multisig) return <div class="stack"><SwitchBar me={me} asking={approvals.loading} address={address} back="#/" label={t('toList')} />
    {state.error ? <><Failure text={state.error} retry={state.reload} />
      <a href={'#/wallet/' + friendly(address, true)}>{t('checkAsWallet')} →</a></> : <Loading />}</div>;

  const role = me && roleOf(multisig, me);
  const done = (seqno: bigint) => { refresh(); go(text, 'order', seqno.toString()); };
  const back = <SwitchBar me={me} asking={approvals.loading} address={address} back={'#/' + text + (page === 'signers-edit' ? '/signers' : '')} label={t('back')} />;

  const sum = ton(multisig.balance, 4);
  const hero = <aside class="hero">
    <div class="hero-top"><div><span class="soft small">{t('balance')}</span>
      <div class={'balance' + (sum.length > 9 ? ' long' : '')}>{sum} <small>TON</small></div></div>
      <Ring done={multisig.threshold} total={multisig.signers.length} size={56}><b>{multisig.threshold}/{multisig.signers.length}</b></Ring></div>
    <div class="soft small">{t('threshold', {n: multisig.threshold, m: multisig.signers.length})} · {t(role ? role.signer ? 'signerBadge' : 'proposerBadge' : 'viewer')}</div>
    <div class="actions">
      <button class="primary" onClick={() => go(text, 'new', 'ton')}>{t('newOrder')}</button>
      <button onClick={() => go(text, 'new', 'all')}>{t('withdrawAll')}</button>
    </div>
    {waiting > 0 && <a class="todo" href={`#/${text}/` + (forMe.length === 1 ? 'order/' + forMe[0].seqno : 'orders')}>
      <span>{forMe.length ? t('signMine', {n: forMe.length}) : t('ordersWaiting', {n: waiting})}</span><b aria-hidden="true">→</b></a>}
  </aside>;
  /** The same two columns on every page, so nothing moves from page to page. Phones need only the content here. */
  const beside = (content: ComponentChildren) => <div class="stack">{back}<div class="split inner">{hero}<div class="stack">{content}</div></div></div>;

  const item = page === 'nft' || page === 'new' ? parseAddress(path[page === 'nft' ? 1 : 2] ?? '') : null;
  if (page === 'nft' && item) {
    return beside(<NftPage key={item.toRawString()} multisig={address} item={item} me={me} onSend={() => go(text, 'new', 'nft', item.toString())} />);
  }
  if (page === 'new' || page === 'signers-edit') {
    if (!me || !role) return beside(<><Note>{t('needRole')}</Note>
      {!me && <button class="primary" onClick={connect}>{t('connect')}</button>}</>);
    const props = {multisig, me, waitingOrders: waiting, onDone: done};
    if (page === 'signers-edit') return beside(<EditSigners {...props} onCancel={() => go(text, 'signers')} />);
    const kind = (['ton', 'jetton', 'nft', 'all'].includes(path[1]) ? path[1] : 'ton') as Kind;
    return beside(<><h1>{t(kind === 'all' ? 'withdrawAll' : 'newOrder')}</h1>
      <NewOrder {...props} kind={kind} item={item?.toRawString()} onKind={x => go(text, 'new', x)} /></>);
  }

  const kindNames: Record<string, Key> = {ton: 'a_ton', jetton: 'a_jetton', nft: 'a_nft', params: 'a_params', unknown: 'a_unknown'};
  const summary = (body: Parameters<typeof readOrder>[0]) => {
    const list = readOrder(body).map(a => a.kind);
    return [...new Set(list)].map(x => {
      const n = list.filter(y => y === x).length;
      return t(kindNames[x]) + (n > 1 ? ` × ${n}` : '');
    }).join(', ');
  };
  const tabs: [string, Key, number | null][] = [
    ['assets', 'assets', null], ['orders', 'orders', waiting || null], ['history', 'history', null], ['signers', 'signers', multisig.signers.length],
  ];
  const tab = tabs.some(x => x[0] === page) ? page : 'assets';

  return <div class="stack"><SwitchBar me={me} asking={approvals.loading} address={address} back="#/" label={t('toList')} />
    {me && role && !approvals.loading && !isApproved(address, savedApprovals(me)) && <Later id={raw}><span>{t('notApproved')}</span>
      <span class="small">{t('approveCostNote')}</span>
      <Record me={me} address={address} approved label="approveList" onDone={() => { approve(text, me); redraw(n => n + 1); }} /></Later>}
    <div class="split">
    {hero}
    <div class="stack">
    <div class="tabs" role="tablist">{tabs.map(([key, name, count]) =>
      <button key={key} role="tab" aria-selected={tab === key} onClick={() => go(text, key)}>{t(name)}{count !== null && <span>{count}</span>}</button>)}</div>

    {tab === 'orders' && <div class="card">
      {orders.error && !orders.data ? <Failure text={orders.error} retry={orders.reload} /> : !orders.data ? <Loading />
        : !orders.data.list.length ? <div class="stack center"><p class="dim">{t('noOrders')}</p><button class="primary" onClick={() => go(text, 'new', 'ton')}>{t('createOrder')}</button></div>
          : <ul class="list">{orders.data.list.map(x => <li key={x.address.toRawString()}>
            <a class="item" href={`#/${text}/order/${x.seqno}`}><Ring done={x.approvalsNum} total={x.threshold} size={40} waiting={statusOf(x, multisig, null) === 'pending'}>
              <small>{x.approvalsNum}/{x.threshold}</small></Ring><span class="grow"><strong>{summary(x.body)}</strong>
              <span class="dim small">{shortId(x.seqno)}<OrderTime order={x} times={orders.data!.times} /></span></span>
              {statusOf(x, multisig, null) === 'pending' ? <span class="badge warn">{t('waitingSign')}</span> : <Badge status={statusOf(x, multisig, orders.data!.results)} />}</a></li>)}</ul>}
    </div>}

    {tab === 'assets' && <>
      {[jettons, nfts].filter(x => x.error).slice(0, 1).map(x => <Failure key="e" text={x.error} retry={x.reload} />)}
      <div class="card stack"><div class="row"><h2>{t('tokens')}</h2><Updating when={(jettons.loading || nfts.loading) && !!(jettons.data || nfts.data)} /></div><ul class="list">
        <li class="item"><TonIcon /><span class="grow"><strong>TON</strong></span><b class="sum">{ton(multisig.balance)}</b></li>
        {jettons.data?.map(x => <li key={x.wallet.toRawString()} class="item"><Icon src={x.image} name={x.symbol} />
          <span class="grow"><strong>{x.symbol}</strong><span class={'small cut ' + (x.scam ? 'warn' : 'dim')}>{x.scam ? t('suspicious') : x.name}</span></span>
          <b class="sum">{formatUnits(x.balance, x.decimals, 4)}</b></li>)}
      </ul>{!jettons.data && !jettons.error && <Loading />}</div>
      <div class="card stack"><h2>NFT</h2>{nfts.data ? nfts.data.length
        ? <div class="nfts">{nfts.data.map(x => <a class="nft" key={x.address.toRawString()}
          href={`#/${text}/nft/${x.address.toString()}`}><NftCard nft={x} /></a>)}</div>
        : <p class="dim">{t('noAssets')}</p> : !nfts.error && <Loading />}</div>
    </>}

    {tab === 'history' && <History key={raw} multisig={address} text={text} me={me} />}

    {tab === 'signers' && <div class="card stack">
      <ul class="list">{multisig.signers.map((x, i) => <li key={i} class="item"><span class="mark">{i + 1}</span>
        <span class="grow"><Addr address={x} wallet edit />{me?.equals(x) && <span class="badge good">{t('you')}</span>}</span></li>)}</ul>
      {multisig.proposers.length > 0 && <><div><h3>{t('proposers')}</h3><p class="dim small">{t('proposersHint')}</p></div>
        <ul class="list">{multisig.proposers.map((x, i) => <li key={i}><Addr address={x} wallet edit /></li>)}</ul></>}
      <button onClick={() => go(text, 'signers-edit')}>{t('editSigners')}</button>
    </div>}
    </div>
  </div></div>;
}

const Footer = () => <footer class="foot">
  <span>{t('footText')}</span>
  <nav>
    <a href="#/support" class="heart"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={HEART} /></svg>{t('footGive')}</a>
    <a href="https://github.com/TarasSudo/ton-multisig" target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" /></svg>
      {t('footCode')}</a>
    <a href="https://tarassudo.github.io/" target="_blank" rel="noopener noreferrer">
      <svg class="line" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7" /></svg>
      {t('footAuthor')}</a>
  </nav>
</footer>;

function App() {
  const [lang, change] = useState(getLang());
  const [wallet, setWallet] = useState<Connected | null>(null);
  const route = useRoute();
  useEffect(() => onWallet(setWallet), []);
  useEffect(() => { document.title = t('title'); }, [lang]);
  const checked = route[0] === 'wallet' && route[1] ? parseAddress(route[1]) : null;
  const address = route[0] ? parseAddress(route[0]) : null;
  const me = wallet && !wallet.testnet ? wallet.address : null;
  return <>
    <Header wallet={wallet} lang={lang} onLang={x => { setLang(x); change(x); }} />
    <main>{route[0] === 'support' || route[0] === 'guide' || route[0] === 'create' ? <div class="split"><Pages now={route[0]} /><div class="stack">
      {route[0] === 'support' ? <Support me={me} start={route.slice(1)} /> : route[0] === 'guide' ? <><Guide /><CheckWallet /></> : <Build me={me} onDone={x => go(x)} />}</div></div> : checked ? <WalletPage key={checked.toRawString()} address={checked} /> : address ? <MultisigPage key={address.toRawString()} text={route[0]} address={address} path={route.slice(1)} me={me} />
      : <div class="split"><Pages now="" /><div class="stack">{route[0] && <Note kind="bad">{t('e_address')}</Note>}<Home me={me} /></div></div>}</main>
    <Footer />
  </>;
}

document.documentElement.lang = getLang();
render(<App />, document.getElementById('app')!);
