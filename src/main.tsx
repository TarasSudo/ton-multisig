import './polyfill';
import '@fontsource-variable/geologica/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './style.css';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {friendly, parseAddress} from './address';
import {
  assetsChanged, findMultisigs, getApprovals, savedApprovals, getBalances, getJettons, getMultisig, getNfts, getOrderList, savedJettons, savedMultisig, savedNfts, savedOrders, isDomain, resolveDomain,
} from './api';
import {EditSigners, NewOrder, type Kind} from './create';
import {APPROVAL_VALUE, approvalBody} from './approvals';
import {Build} from './build';
import {Guide} from './guide';
import {getLang, errorText, setLang, t, type Key, type Lang} from './i18n';
import {readOrder, roleOf} from './multisig';
import {Badge, OrderPage, shortId, statusOf} from './order';
import {approve, hiddenList, isApproved, remember, remove, restore, savedList} from './saved';
import {Addr, AddressBar, Failure, Icon, Loading, Marked, NftCard, Note, Ring, TonIcon, Updating, useLoad} from './ui';
import {formatUnits, ton} from './units';
import {untilTrue} from './review';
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
const Pages = ({now}: {now: string}) => <nav class="tabs">{pages.map(([path, name]) =>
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
  return <div class="stack narrow"><AddressBar address={address} wallet back="#/guide" label={t('back')} />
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
  </div>;
}

function Home({me}: {me: Address | null}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const [, redraw] = useState(0);
  const mine = useLoad(async () => me ? findMultisigs(me) : [], [me?.toRawString()]);
  const network = useLoad(async () => me ? getApprovals(me) : null, [me?.toRawString()]);
  const records = me ? savedApprovals(me) : {};
  const [showRemoved, setShowRemoved] = useState(false);
  const [asking, setAsking] = useState('');
  const open = (e: Event) => {
    e.preventDefault();
    const address = parseAddress(value);
    setError(!address);
    if (address) go(friendly(address, false));
  };
  const saved = savedList(), hidden = hiddenList();
  const found = mine.data ?? [];
  const isSaved = (at: Address) => saved.some(x => parseAddress(x.address)!.equals(at));
  const removed = found.filter(x => !isSaved(x.address) && hidden.has(x.address.toRawString()));
  const list = [...saved.map(x => ({address: x.address, at: parseAddress(x.address)!, made: x.made})),
    ...found.filter(x => !isSaved(x.address) && !removed.includes(x)).map(x => ({address: x.address.toString(), at: x.address, made: false}))];
  /** A copy kept in the browser answers at once, the network answers for the rest. */
  const roleAt = (at: Address): Key | null => {
    if (!me) return null;
    const known = savedMultisig(at), role = known && roleOf(known, me), other = found.find(x => x.address.equals(at));
    const signer = role ? role.signer : other?.signer;
    return signer === undefined ? null : signer ? 'signerBadge' : 'proposerBadge';
  };
  const linked = list.filter(x => roleAt(x.at));
  const yours = linked.filter(x => isApproved(x.at, records)), pending = linked.filter(x => !isApproved(x.at, records)), others = list.filter(x => !roleAt(x.at));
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
    {gone && <span class="record"><button onClick={() => { restore(x.at); redraw(n => n + 1); }}>{t('restore')}</button></span>}
    {me && !gone && roleAt(x.at) && (ask || (network.data && !records[x.at.toRawString()])) && <Record me={me} address={x.at} approved
      label={ask ? 'approveList' : 'recordList'} onDone={() => { approve(x.address); redraw(n => n + 1); }} />}
    {!gone && <button class="close" aria-label={t('removeSaved')} title={t('removeHint')} onClick={() => {
      const key = x.at.toRawString();
      if (!ask && records[key]) return setAsking(asking === key ? '' : key);
      remove(x.at);
      redraw(n => n + 1);
    }}>×</button>}
    {me && asking === x.at.toRawString() && <div class="where"><Note><div class="stack tight"><span>{t('removeWhere')}</span><div class="actions">
      <button class="small" onClick={() => { remove(x.at); setAsking(''); }}>{t('removeHere')}</button>
      <Record me={me} address={x.at} approved={false} label="removeEverywhere" onDone={() => { remove(x.at); setAsking(''); }} />
    </div></div></Note></div>}</li>)}</ul>;
  return <div class="stack">
    {!me && <div class="intro"><Ring done={2} total={3} size={132}><b>2/3</b></Ring>
      <div class="stack tight"><h1>{t('homeTitle')}</h1><p class="dim">{t('homeText')}</p></div></div>}
    <form class="card" onSubmit={open}>
      <label for="multisig">{t('addressLabel')}</label>
      <div class="join"><input id="multisig" type="text" placeholder="EQ… / UQ…" value={value} aria-invalid={error} autocomplete="off"
        autocapitalize="off" spellcheck={false} onInput={e => { setValue(e.currentTarget.value); setError(false); }} />
        <button class="primary">{t('open')}</button></div>
      {error && <span class="bad small">{t('e_address')}</span>}
    </form>
    <div class="card stack"><div class="row"><h2>{t('yourList')}</h2><Updating when={!!me && mine.loading && linked.length > 0} /></div>
      {rows(yours)}
      {me && mine.loading && !linked.length && <Loading />}
      {me && mine.error && <Failure text={mine.error} retry={mine.reload} />}
      {me && !mine.loading && !mine.error && !yours.length && <p class="dim">{t(linked.length || removed.length ? 'noneApproved' : 'noneFound')}</p>}
      {!me && <><p class="dim">{t('connectHint')}</p><button class="primary" onClick={connect}>{t('connect')}</button></>}
    </div>
    {pending.length + removed.length > 0 && <details class="card fold"><summary>{t('pendingList')}<span class="badge">{pending.length}</span></summary>
      <div class="stack"><p class="dim small">{t('pendingText')}</p>{pending.length > 0 && <p class="dim small">{t('approveCostNote')}</p>}{rows(pending, true)}
        {removed.length > 0 && <button class="plain small" aria-expanded={showRemoved} onClick={() => setShowRemoved(!showRemoved)}>{t(showRemoved ? 'hideRemoved' : 'unhide')} ({removed.length})</button>}
        {showRemoved && rows(removed.map(x => ({address: x.address.toString(), at: x.address, made: false})), false, true)}</div></details>}
    {others.length > 0 && <details class="card fold" open={!me}><summary>{t('openedList')}<span class="badge">{others.length}</span></summary>{rows(others)}</details>}
  </div>;
}

function MultisigPage({text, address, path, me}: {text: string; address: Address; path: string[]; me: Address | null}) {
  const raw = address.toRawString();
  const state = useLoad(() => getMultisig(address), [raw], 30_000, () => savedMultisig(address));
  const ready = !!state.data;
  const [, redraw] = useState(0);
  const approvals = useLoad(async () => me ? getApprovals(me) : null, [me?.toRawString()]);
  const orders = useLoad(() => getOrderList(address), [raw], 45_000, () => savedOrders(address));
  const assetsOpen = path[0] === 'assets';
  const jettons = useLoad(async force => assetsOpen ? getJettons(address, force) : null, [raw, assetsOpen], 0, () => savedJettons(address));
  const nfts = useLoad(async force => assetsOpen ? getNfts(address, force) : null, [raw, assetsOpen], 0, () => savedNfts(address));
  useEffect(() => { if (ready) remember(text); }, [ready, raw]);

  const multisig = state.data;
  if (!multisig) return <div class="stack"><AddressBar address={address} back="#/" label={t('toList')} />
    {state.error ? <><Failure text={state.error} retry={state.reload} />
      <a href={'#/wallet/' + friendly(address, true)}>{t('checkAsWallet')} →</a></> : <Loading />}</div>;

  const role = me && roleOf(multisig, me);
  const page = path[0] ?? 'orders';
  const waiting = orders.data?.list.filter(x => statusOf(x, multisig, null) === 'pending').length ?? 0;
  const refresh = () => { assetsChanged(address); state.reload(); orders.reload(); };
  const done = (seqno: bigint) => { refresh(); go(text, 'order', seqno.toString()); };
  const back = <AddressBar address={address} back={'#/' + text + (page === 'signers-edit' ? '/signers' : '')} label={t('back')} />;

  if (page === 'order' && /^\d{1,78}$/.test(path[1] ?? '') && BigInt(path[1]) < 1n << 256n) {
    return <div class="stack narrow">{back}
      <OrderPage key={path[1]} multisig={address} seqno={BigInt(path[1])} me={me} waitingOrders={waiting} onChange={refresh} /></div>;
  }
  if (page === 'new' || page === 'signers-edit') {
    if (!me || !role) return <div class="stack narrow">{back}<Note>{t('needRole')}</Note>
      {!me && <button class="primary" onClick={connect}>{t('connect')}</button>}</div>;
    const props = {multisig, me, waitingOrders: waiting, onDone: done};
    if (page === 'signers-edit') return <div class="stack narrow">{back}<EditSigners {...props} onCancel={() => go(text, 'signers')} /></div>;
    const kind = (['ton', 'jetton', 'nft', 'all'].includes(path[1]) ? path[1] : 'ton') as Kind;
    return <div class="stack narrow">{back}<h1>{t(kind === 'all' ? 'withdrawAll' : 'newOrder')}</h1>
      <NewOrder {...props} kind={kind} onKind={x => go(text, 'new', x)} /></div>;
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
    ['orders', 'orders', waiting || null], ['assets', 'assets', null], ['signers', 'signers', multisig.signers.length],
  ];
  const tab = tabs.some(x => x[0] === page) ? page : 'orders';

  return <div class="stack"><AddressBar address={address} back="#/" label={t('toList')} />
    {me && role && !approvals.loading && !isApproved(address, savedApprovals(me)) && <Note kind="warn"><div class="stack tight"><span>{t('notApproved')}</span>
      <span class="small">{t('approveCostNote')}</span>
      <Record me={me} address={address} approved label="approveList" onDone={() => { approve(text); redraw(n => n + 1); }} /></div></Note>}
    <div class="split">
    <aside class="hero">
      <div class="hero-top"><Ring done={multisig.threshold} total={multisig.signers.length} size={76}>
        <b>{multisig.threshold}/{multisig.signers.length}</b></Ring>
        <div><strong>{t('threshold', {n: multisig.threshold, m: multisig.signers.length})}</strong>
          <span>{t(role ? role.signer ? 'signerBadge' : 'proposerBadge' : 'viewer')}</span></div></div>
      <div class="balance">{ton(multisig.balance, 4)} <small>TON</small></div>
      <div class="actions">
        <button class="primary" onClick={() => go(text, 'new', 'ton')}>{t('newOrder')}</button>
        <button onClick={() => go(text, 'new', 'all')}>{t('withdrawAll')}</button>
      </div>
    </aside>
    <div class="stack">
    <div class="tabs" role="tablist">{tabs.map(([key, name, count]) =>
      <button key={key} role="tab" aria-selected={tab === key} onClick={() => go(text, key)}>{t(name)}{count !== null && <span>{count}</span>}</button>)}</div>

    {tab === 'orders' && <div class="card">
      {orders.error && !orders.data ? <Failure text={orders.error} retry={orders.reload} /> : !orders.data ? <Loading />
        : !orders.data.list.length ? <p class="dim center">{t('noOrders')}</p>
          : <ul class="list">{orders.data.list.map(x => <li key={x.address.toRawString()}>
            <a class="item" href={`#/${text}/order/${x.seqno}`}><Ring done={x.approvalsNum} total={x.threshold} size={40}>
              <small>{x.approvalsNum}/{x.threshold}</small></Ring><span class="grow"><strong>{summary(x.body)}</strong>
              <span class="dim small">{shortId(x.seqno)}</span></span>
              <Badge status={statusOf(x, multisig, orders.data!.results)} /></a></li>)}</ul>}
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
        ? <div class="nfts">{nfts.data.map(x => <a class="nft" key={x.address.toRawString()} target="_blank" rel="noopener noreferrer"
          href={'https://tonscan.org/address/' + friendly(x.address, false)}><NftCard nft={x} /></a>)}</div>
        : <p class="dim">{t('noAssets')}</p> : !nfts.error && <Loading />}</div>
    </>}

    {tab === 'signers' && <div class="card stack">
      <ul class="list">{multisig.signers.map((x, i) => <li key={i} class="item"><span class="mark">{i + 1}</span>
        <span class="grow"><Addr address={x} wallet />{me?.equals(x) && <span class="badge good">{t('you')}</span>}</span></li>)}</ul>
      {multisig.proposers.length > 0 && <><div><h3>{t('proposers')}</h3><p class="dim small">{t('proposersHint')}</p></div>
        <ul class="list">{multisig.proposers.map((x, i) => <li key={i}><Addr address={x} wallet /></li>)}</ul></>}
      <button onClick={() => go(text, 'signers-edit')}>{t('editSigners')}</button>
    </div>}
    </div>
  </div></div>;
}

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
    <main>{route[0] === 'guide' || route[0] === 'create' ? <div class="stack narrow"><Pages now={route[0]} />
      {route[0] === 'guide' ? <><Guide /><CheckWallet /></> : <Build me={me} onDone={x => go(x)} />}</div> : checked ? <WalletPage key={checked.toRawString()} address={checked} /> : address ? <MultisigPage key={address.toRawString()} text={route[0]} address={address} path={route.slice(1)} me={me} />
      : <div class="stack narrow"><Pages now="" />{route[0] && <Note kind="bad">{t('e_address')}</Note>}<Home me={me} /></div>}</main>
  </>;
}

document.documentElement.lang = getLang();
render(<App />, document.getElementById('app')!);
