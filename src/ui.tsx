import {copyText} from './clipboard';
import type {ComponentChildren} from 'preact';
import {useEffect, useRef, useState} from 'preact/hooks';
import {Address} from '@ton/core';
import {friendly, parseAddress} from './address';
import {getAccounts, isDomain, resolveDomain, type Jetton, type Multisig, type Names, type Nft} from './api';
import {errorText, t, type Key} from './i18n';
import type {Action} from './multisig';
import {formatUnits, ton} from './units';

export interface Loaded<T> {data: T | null; error: string; loading: boolean; reload: () => void}

/** Shows saved data at once, then asks the network. Runs again when deps change. Old data stays on screen while a repeat is loading. */
export function useLoad<T>(run: (force: boolean) => Promise<T>, deps: unknown[], every = 0, saved: () => T | null = () => null): Loaded<T> {
  const [state, setState] = useState<{data: T | null; error: string; loading: boolean}>(() => ({data: saved(), error: '', loading: true}));
  const [turn, setTurn] = useState(0);
  const lastTurn = useRef(0);
  const key = useRef<unknown[]>(deps);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const changed = key.current.some((x, i) => x !== deps[i]);
    key.current = deps;
    const force = turn !== lastTurn.current;
    lastTurn.current = turn;
    setState(old => ({data: changed ? saved() : old.data, error: '', loading: true}));
    const go = () => run(force).then(
      data => { if (alive) setState({data, error: '', loading: false}); },
      error => { if (alive) setState(old => ({data: old.data, error: errorText(error), loading: false})); },
    ).finally(() => { if (alive && every) timer = window.setTimeout(tick, every); });
    const tick = () => document.hidden ? void (timer = window.setTimeout(tick, every)) : void go();
    go();
    return () => { alive = false; clearTimeout(timer); };
  }, [...deps, turn]);
  return {...state, reload: () => setTurn(x => x + 1)};
}

export const Note = ({kind = '', children}: {kind?: '' | 'good' | 'warn' | 'bad'; children: ComponentChildren}) =>
  <div class={'note ' + kind} role={kind === 'bad' ? 'alert' : undefined}>{children}</div>;

/** One segment for every signature: the picture of a multisig. */
export function Ring({done, total, size = 44, children}: {done: number; total: number; size?: number; children?: ComponentChildren}) {
  const width = size > 80 ? 9 : 11, r = 50 - width / 2 - 1, around = 2 * Math.PI * r;
  const many = total > 16;
  const parts = many ? 1 : total, step = around / parts, gap = parts > 1 ? Math.min(step * .4, width + 7) : 0;
  return <span class="ring" style={`width:${size}px;height:${size}px`}>
    <svg viewBox="0 0 100 100" aria-hidden="true">{Array.from({length: parts}, (_, i) => <g key={i}
      transform={`rotate(${-90 + (i * step + gap / 2) / around * 360} 50 50)`} fill="none" stroke-width={width} stroke-linecap={parts > 1 ? 'round' : 'butt'}>
      <circle class={!many && i < done ? 'on' : 'off'} cx="50" cy="50" r={r} stroke-dasharray={`${step - gap} ${around}`} />
      {many && <circle class="on" cx="50" cy="50" r={r} stroke-dasharray={`${around * Math.min(1, done / total)} ${around}`} />}
    </g>)}</svg>
    <span>{children}</span>
  </span>;
}

/** Shown over saved data while the network is asked for news. */
export const Updating = ({when}: {when: boolean}) => <span class="updating" aria-live="polite">{when && t('updating')}</span>;

export const Loading = () => <div class="center dim stack tight" style="padding:28px 0"><div class="spin" /><span>{t('loading')}</span></div>;

export const Failure = ({text, retry}: {text: string; retry: () => void}) =>
  <Note kind="bad"><div class="row"><span>{text}</span><button onClick={retry}>{t('retry')}</button></div></Note>;

/** Always the whole address: a short one hides a swap. The last letters stand out for vanity addresses. */
/** The form (EQ or UQ) and the last characters stand out, because people compare them first. */
export const Marked = ({text, tail = 6}: {text: string; tail?: number}) =>
  <><b>{text.slice(0, 2)}</b>{text.slice(2, -tail)}<b>{text.slice(-tail)}</b></>;

function Copy({text}: {text: string}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await copyText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return <button type="button" onClick={copy} aria-label={t(copied ? 'copied' : 'copy')} title={t(copied ? 'copied' : 'copy')}>
    {copied ? <svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7" /></svg>
      : <svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>}
  </button>;
}

/** Top line of every multisig page: back, the address that opens the explorer, copy. */
export function AddressBar({address, back, label, wallet = false}: {address: Address; back: string; label: string; wallet?: boolean}) {
  const text = friendly(address, wallet);
  return <div class="bar">
    <a href={back} aria-label={label} title={label}><svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6" /></svg></a>
    <a class="bar-address" href={'https://gram.org/address/' + text} target="_blank" rel="noopener noreferrer" title={t('explorer')}>
      <span class="addr"><Marked text={text} /></span>
      <svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg></a>
    <Copy text={text} />
  </div>;
}

export function Addr({address, wallet = false, tools = true, plain = false, tail}: {
  address: Address; wallet?: boolean; tools?: boolean; /** EQ form even if another one was typed */ plain?: boolean; tail?: number;
}) {
  const text = plain ? address.toString() : friendly(address, wallet);
  return <span class="addr"><Marked text={text} tail={tail} />{tools && <span class="addr-tools">
    <Copy text={text} />
    <a href={'https://gram.org/address/' + text} target="_blank" rel="noopener noreferrer" aria-label={t('explorer')} title={t('explorer')}>
      <svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
    </a>
  </span>}</span>;
}

export function Icon({src, name, square = false}: {src: string | null; name: string; square?: boolean}) {
  const [broken, setBroken] = useState(false);
  const cls = 'icon' + (square ? ' square' : '');
  return src && !broken
    ? <img class={cls} src={src} alt="" loading="lazy" referrerpolicy="no-referrer" onError={() => setBroken(true)} />
    : <span class={cls} aria-hidden="true">{[...name.replace(/[^\p{L}\p{N}]/gu, '')][0]?.toUpperCase() ?? '·'}</span>;
}

export const TonIcon = () => <span class="icon" aria-hidden="true" style="background:#0f6fa8;color:#fff">
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 5h16l-8 14zM12 5v14" /></svg>
</span>;

export const jettonAmount = (j: Jetton, amount = j.balance) => formatUnits(amount, j.decimals) + ' ' + j.symbol;

export const NftCard = ({nft, children}: {nft: Nft; children?: ComponentChildren}) => <>
  {children}
  <Icon src={nft.image} name={nft.name} square />
  <div><strong class="cut" title={nft.name}>{nft.name}</strong>
    <span class={'cut small ' + (nft.scam ? 'warn' : 'dim')}>{nft.scam ? t('suspicious') : nft.collection || ' '}</span></div>
</>;

// ---------- Address field ----------

export interface Target {address: Address; active: boolean; bounce: boolean}

/** Takes an address or a .ton domain and always shows the full address it stands for. */
export function AddressField({label, onChange, forbid, initial = '', onText}: {
  initial?: string; onText?: (text: string) => void;
  label: string; onChange: (target: Target | null) => void; forbid?: (address: Address) => Key | null;
}) {
  const [value, setValue] = useState(initial);
  const [state, setState] = useState<{target?: Target; error?: Key; domain?: boolean; busy?: boolean}>({});
  useEffect(() => {
    const text = value.trim();
    onChange(null);
    setState({});
    if (!text) return;
    let alive = true;
    const domain = isDomain(text);
    const direct = domain ? null : parseAddress(text);
    if (!domain && !direct) return void setState({error: 'e_address'});
    setState({busy: true, domain});
    const timer = setTimeout(async () => {
      try {
        const address = direct ?? await resolveDomain(text);
        if (!alive) return;
        if (!address) return setState({error: 'e_domain'});
        const refused = forbid?.(address);
        if (refused) return setState({error: refused});
        const active = !!(await getAccounts([address])).get(address.toRawString())?.active;
        if (!alive) return;
        // UQ means "do not return": the sender chose it. An empty address cannot return anything either.
        const target = {address, active, bounce: active && !/^UQ/.test(text)};
        setState({target, domain});
        onChange(target);
      } catch {
        if (alive) setState({error: 'e_network'});
      }
    }, domain ? 500 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [value]);
  return <div>
    <label>{label}
      <input type="text" value={value} onInput={e => { setValue(e.currentTarget.value); onText?.(e.currentTarget.value); }} placeholder={t('recipientHint')}
        aria-invalid={!!state.error} autocomplete="off" autocapitalize="off" spellcheck={false} style="margin-top:7px;font-weight:400" />
    </label>
    <div class="small" aria-live="polite">
      {state.error && <span class="bad">{t(state.error)}</span>}
      {state.busy && <span class="dim">{t(state.domain ? 'resolving' : 'loading')}</span>}
      {state.target && (state.domain || !state.target.active) && <div class="stack tight">
        {state.domain && <Addr address={state.target.address} wallet />}
        {!state.target.active && <span class="warn">{t('inactive')}</span>}
      </div>}
    </div>
  </div>;
}

// ---------- Contents of an order ----------

const Field = ({name, children}: {name: string; children: ComponentChildren}) => <div><dt>{name}</dt><dd>{children}</dd></div>;

/** True when the site cannot vouch for the action, so signing needs an extra confirmation. */
export function isRisky(action: Action, multisig: Address, names: Names): boolean {
  if (action.kind === 'unknown') return true;
  if (action.kind === 'jetton') return !names.jettons.get(action.wallet.toRawString())?.owner.equals(multisig);
  if (action.kind === 'nft') return !names.nfts.has(action.item.toRawString());
  return false;
}

/** Marks that turn the text direction could make a comment read differently from what is signed. */
const plain = (text: string) => text.replace(/[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g, '\uFFFD');

export function ActionView({action: a, multisig, names, pending, tonLeft, alone}: {
  alone: boolean; action: Action; multisig: Multisig; names: Names; pending: boolean; tonLeft: bigint;
}) {
  const risky = isRisky(a, multisig.address, names);
  const notes: [('warn' | 'bad'), Key][] = [];
  let value: ComponentChildren = null;
  let fields: ComponentChildren = null;
  if (risky) notes.push(['bad', 'unknownText']);

  if (a.kind === 'ton' || a.kind === 'unknown') {
    value = a.amount === null
      ? a.to && <>{t('allBalance')}{pending && <div class="small dim">{t('approx', {n: ton(tonLeft, 4)})}</div>}</>
      : <>{ton(a.amount)} TON</>;
    fields = <>
      {a.to && <Field name={t('to')}><Addr address={a.to} wallet={a.kind === 'ton' && !a.bounce} /></Field>}
      {a.kind === 'ton' && a.comment && <Field name={t('commentLabel')}>{plain(a.comment)}</Field>}
      {a.kind === 'unknown' && <Field name={t('rawData')}><code class="addr">{a.raw}</code></Field>}
    </>;
  }

  if (a.kind === 'jetton' || a.kind === 'nft') {
    const jetton = a.kind === 'jetton' ? names.jettons.get(a.wallet.toRawString()) : undefined;
    const nft = a.kind === 'nft' ? names.nfts.get(a.item.toRawString()) : undefined;
    if (a.kind === 'jetton') value = jetton ? <div class="item"><Icon src={jetton.image} name={jetton.symbol} />
      <span class="grow">{jettonAmount(jetton, a.amount)}</span></div> : a.amount.toString();
    if (nft) value = <div class="item"><Icon src={nft.image} name={nft.name} square />
      <span class="grow">{nft.name}<div class="small dim" style="font-weight:400">{nft.collection}</div></span></div>;
    if (jetton?.scam || nft?.scam) notes.push(['bad', 'fakeToken']);
    if (pending && nft && !nft.owner?.equals(multisig.address)) notes.push(['bad', 'notOwned']);
    if (a.comment === null) notes.push(['warn', 'extraData']);
    if (a.gas > 500_000_000n) notes.push(['bad', 'gasHigh']);
    if (a.change && !a.change.equals(multisig.address) && !a.change.equals(a.to)) notes.push(['bad', 'foreignChange']);
    fields = <>
      <Field name={t('to')}><Addr address={a.to} wallet /></Field>
      {a.comment && <Field name={t('commentLabel')}>{plain(a.comment)}</Field>}
      {a.kind === 'jetton'
        ? <Field name={t('tokenContract')}><Addr address={jetton?.master ?? a.wallet} /></Field>
        : <Field name={t('nftAddress')}><Addr address={a.item} /></Field>}
      {a.forward > 1_000_000n && <Field name={t('forward')}>{ton(a.forward)} TON</Field>}
      <Field name={t('gas')}>{ton(a.gas)} TON</Field>
      {a.change && !a.change.equals(multisig.address) && <Field name={t('gasTo')}>{a.change.equals(a.to) ? t('sameRecipient') : <Addr address={a.change} wallet />}</Field>}
    </>;
  }

  if (a.kind === 'params') {
    const has = (list: Address[], x: Address) => list.some(y => y.equals(x));
    const removed = pending ? multisig.signers.filter(x => !has(a.signers, x)) : [];
    const line = (x: Address, mark?: 'added' | 'removed') => <li key={x.toRawString()}>
      {mark && <span class={'badge ' + (mark === 'added' ? 'good' : 'bad')}>{t(mark)}</span>} <Addr address={x} wallet />
    </li>;
    value = pending && multisig.threshold !== a.threshold
      ? <>{t('newThreshold')}: {multisig.threshold} {t('ofTotal', {n: multisig.signers.length})} → {a.threshold} {t('ofTotal', {n: a.signers.length})}</>
      : t('threshold', {n: a.threshold, m: a.signers.length});
    fields = <>
      <Field name={t('signers')}><ul class="list">
        {a.signers.map(x => line(x, pending && !has(multisig.signers, x) ? 'added' : undefined))}
        {removed.map(x => line(x, 'removed'))}
      </ul></Field>
      {a.proposers.length > 0 && <Field name={t('proposers')}><ul class="list">{a.proposers.map(x => line(x))}</ul></Field>}
    </>;
  }

  const kinds: Record<Action['kind'], Key> = {ton: 'a_ton', jetton: 'a_jetton', nft: 'a_nft', params: 'a_params', unknown: 'a_unknown'};
  return <div class={'action stack' + (risky ? ' bad' : '')}>
    <div><div class="dim small">{t(kinds[a.kind])}</div><div class="value">{value}</div></div>
    {notes.map(([kind, key]) => <Note key={key} kind={kind}>{t(key)}</Note>)}
    <dl>{fields}</dl>
    {a.optional && !alone && <div class="dim small">{t('optional')}</div>}
  </div>;
}

/** The change of signers can lock the money, so both the author and every signer see the same warning. */
export function SignerWarnings({threshold, signers, me, orders, checked, onCheck}: {
  threshold: number; signers: Address[]; me: Address | null; orders: number; checked: boolean; onCheck: (value: boolean) => void;
}) {
  const list = [
    threshold === signers.length && signers.length > 1 && t('warnAll'),
    threshold === 1 && signers.length > 1 && t('warnOne'),
    me && !signers.some(x => x.equals(me)) && t('warnSelf'),
    orders > 0 && t('warnPending', {n: orders}),
  ].filter(Boolean);
  return <div class="card danger-card stack" role="alert">
    <h2>⚠ {t('dangerTitle')}</h2>
    <p>{t('dangerText')}</p>
    {list.length > 0 && <ul style="margin:0;padding-left:20px">{list.map(x => <li key={String(x)}>{x}</li>)}</ul>}
    <Check checked={checked} onChange={onCheck}>{t('confirmSigners')}</Check>
  </div>;
}

export const Check = ({checked, onChange, children}: {checked: boolean; onChange: (value: boolean) => void; children: ComponentChildren}) =>
  <label class="check"><input type="checkbox" checked={checked} onChange={e => onChange(e.currentTarget.checked)} /><span>{children}</span></label>;
