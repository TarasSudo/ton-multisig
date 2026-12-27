import {copyText} from './clipboard';
import type {ComponentChildren} from 'preact';
import {useEffect, useRef, useState} from 'preact/hooks';
import {Address} from '@ton/core';
import {friendly, parseAddress} from './address';
import {getAccounts, isDomain, resolveDomain, type Jetton, type Known, type Multisig, type Names, type Nft} from './api';
import {errorText, t, timeAgo, type Key} from './i18n';
import type {Action} from './multisig';
import {NAME_MAX, nameOf, setName, useName} from './names';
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

/** Floats over the page. Closed with the cross, it stays closed until the tab is closed. */
export function Bubble({id, kind = '', children}: {id: string; kind?: '' | 'good'; children: ComponentChildren}) {
  const key = 'multisig.closed.' + id;
  const [open, setOpen] = useState(() => { try { return !sessionStorage.getItem(key); } catch { return true; } });
  const close = () => {
    setOpen(false);
    try { sessionStorage.setItem(key, '1'); } catch { /* Storage is off */ }
  };
  return open ? <div class={'bubble ' + kind} role="status"><span>{children}</span>
    <button class="close" onClick={close} aria-label={t('close')} title={t('close')}>×</button></div> : null;
}

/** An explanation beside the thing it explains. Once closed it stays closed, a small button brings it back. */
export function Hint({id, children}: {id: string; children: ComponentChildren}) {
  const key = 'multisig.hint.' + id;
  const [open, setOpen] = useState(() => { try { return !localStorage.getItem(key); } catch { return true; } });
  const change = (value: boolean) => {
    setOpen(value);
    try { value ? localStorage.removeItem(key) : localStorage.setItem(key, '1'); } catch { /* Storage is off */ }
  };
  return open ? <div class="hint"><div>{children}</div>
    <button class="close" onClick={() => change(false)} aria-label={t('close')} title={t('close')}>×</button></div>
    : <button class="plain small hint-back" onClick={() => change(true)}>{t('whatIsIt')}</button>;
}

/** One segment for every signature: the picture of a multisig. */
export function Ring({done, total, size = 44, waiting = false, children}: {done: number; total: number; size?: number; /** The missing signatures are still expected. */ waiting?: boolean; children?: ComponentChildren}) {
  const width = size > 80 ? 9 : 11, r = 50 - width / 2 - 1, around = 2 * Math.PI * r;
  const many = total > 16;
  const parts = many ? 1 : total, step = around / parts, gap = parts > 1 ? Math.min(step * .4, width + 7) : 0;
  // A missing signature is a dotted place, not a painted one.
  const count = Math.max(1, Math.round((step - gap) / (width * 1.45)));
  const dots = `.01 ${(step - gap) / count - .01} `.repeat(count) + `.01 ${around}`;
  return <span class="ring" style={`width:${size}px;height:${size}px`}>
    <svg viewBox="0 0 100 100" aria-hidden="true">{Array.from({length: parts}, (_, i) => <g key={i}
      transform={`rotate(${-90 + (i * step + gap / 2) / around * 360} 50 50)`} fill="none" stroke-width={width} stroke-linecap={parts > 1 ? 'round' : 'butt'}>
      {waiting && !many && i >= done ? <circle class="due" cx="50" cy="50" r={r} stroke-width={width * .7} stroke-linecap="round" stroke-dasharray={dots} />
        : <circle class={!many && i < done ? 'on' : 'off'} cx="50" cy="50" r={r} stroke-dasharray={`${step - gap} ${around}`} />}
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

/** The address itself is the copy button. */
export function CopyAddress({text, tail, class: cls = '', children}: {text: string; tail?: number; class?: string; /** Shown in place of the address */ children?: ComponentChildren}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await copyText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return <button type="button" class={'copy ' + cls} onClick={copy} title={t(copied ? 'copied' : 'copy')}>
    {children ?? <span class="addr"><Marked text={text} tail={tail} /></span>}
    <span class="copied" role="status">{copied && t('copied')}</span></button>;
}

export const Explorer = ({text, tx = false}: {text: string; /** A transaction, not an address */ tx?: boolean}) =>
  <a class="globe" href={`https://tonscan.org/${tx ? 'tx' : 'address'}/${text}`} target="_blank" rel="noopener noreferrer" aria-label={t(tx ? 'seeTx' : 'explorer')} title={t(tx ? 'seeTx' : 'explorer')}>
    {/* The icon of Tonscan */}
    <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M28.446 2.742c.52.363.788 1.989.519 5.556a35.976 35.96 0 0 1-.52 3.862c1.208 2.105 1.542 4.49 1 7.16-.48 2.362-2.054 4.57-4.576 6.676-2.524 2.11-5.45 4.004-8.897 4.004s-6.979-1.988-9.125-4.003c-2.145-2.016-3.496-3.914-4.12-6.03-.756-2.564-.503-5.165.758-7.805a30.642 30.644 0 0 1-.505-3.864c-.251-4.274-.09-5.103.506-5.554.812-.616 3.392.967 7.74 4.746 1.994-.36 3.585-.54 4.774-.54 1.192 0 2.764.18 4.72.538 4.378-3.7 6.955-5.283 7.727-4.744z" /><path class="face" d="M16.013 23.857c-1.056.021-2.479-1.41-2.479-1.995 0-.587 1.668-.76 2.6-.76.933 0 2.48.1 2.48.76s-1.543 1.976-2.601 1.995zM9.21 18.31c1.527.595 3.072.269 3.45-.726.377-.998-.557-2.29-2.086-2.885-1.527-.594-2.828-.661-3.206.334-.377.996.315 2.681 1.842 3.277zm13.674-.171c-1.443.696-3.017.44-3.394-.557-.376-.996.556-2.287 2.083-2.883 1.53-.594 2.677-.661 3.055.334.377.996-.299 2.407-1.742 3.106z" /></svg></a>;

/** A menu closes by a press outside it and by Escape. */
export function useMenu<T extends HTMLElement>() {
  const [open, setOpen] = useState(false);
  const box = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return {open, setOpen, box};
}

/** Top line of every multisig page: back, the address (a press copies it), the explorer. */
export function AddressBar({address, back, label, wallet = false, middle}: {address: Address; back: string; label: string; wallet?: boolean; /** In place of the address that is copied */ middle?: ComponentChildren}) {
  const text = friendly(address, wallet);
  return <div class="bar">
    <a href={back} aria-label={label} title={label}><svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6" /></svg></a>
    {middle ?? <CopyAddress text={text} class="bar-address" />}
    <Explorer text={text} />
  </div>;
}

export function Addr({address, wallet = false, tools = true, plain = false, tail, edit = false}: {
  address: Address; wallet?: boolean; tools?: boolean; /** EQ form even if another one was typed */ plain?: boolean; tail?: number; /** The name can be changed here */ edit?: boolean;
}) {
  const name = useName(address);
  const [naming, setNaming] = useState(false);
  const text = plain ? address.toString() : friendly(address, wallet);
  const line = tools ? <span class="addr-line"><CopyAddress text={text} tail={tail} /><Explorer text={text} />
    {edit && !naming && <button type="button" class="pen" aria-label={t(name ? 'renameIt' : 'nameIt')} title={t(name ? 'renameIt' : 'nameIt')} onClick={() => setNaming(true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19zM14 6.5l3.5 3.5" /></svg></button>}</span>
    : <span class="addr"><Marked text={text} tail={tail} /></span>;
  // The address is always beside the name: only the address is signed.
  return name || naming ? <span class="named">{naming ? <Naming address={address} name={name} onDone={() => setNaming(false)} /> : <strong class="nick">{name}</strong>}{line}</span> : line;
}

function Naming({address, name, onDone}: {address: Address; name: string; onDone: () => void}) {
  const [value, setValue] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const save = () => { setName(address, value); onDone(); };
  return <span class="naming"><input ref={field} type="text" value={value} maxLength={NAME_MAX} placeholder={t('nameHint')} aria-label={t('nameHint')} autocomplete="off"
    onInput={e => setValue(e.currentTarget.value)} onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      if (e.key === 'Escape') onDone();
    }} /><button type="button" class="primary" onClick={save}>{t('saveName')}</button>
    <button type="button" class="close" onClick={onDone} aria-label={t('close')} title={t('close')}>×</button>
    <small class="dim">{t('nameWhere')}</small></span>;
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
export function AddressField({label, onChange, forbid, initial = '', onText, known = []}: {
  /** Offered while the field is being filled */ known?: Known[];
  initial?: string; onText?: (text: string) => void;
  label: string; onChange: (target: Target | null) => void; forbid?: (address: Address) => Key | null;
}) {
  const [value, setValue] = useState(initial);
  const {open, setOpen, box} = useMenu<HTMLDivElement>();
  const wanted = value.trim().toLowerCase();
  const offers = known.map(x => ({...x, text: friendly(x.address, true), name: nameOf(x.address)}))
    .filter(x => x.text !== value.trim() && (x.text.toLowerCase().includes(wanted) || x.name.toLowerCase().includes(wanted)));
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
  return <div class="address-field" ref={box} onFocusOut={e => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
    <label>{label}
      <input type="text" value={value} onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onInput={e => { setValue(e.currentTarget.value); setOpen(true); onText?.(e.currentTarget.value); }} placeholder={t('recipientHint')}
        aria-invalid={!!state.error} autocomplete="off" autocapitalize="off" spellcheck={false} style="margin-top:7px;font-weight:400" />
    </label>
    {open && offers.length > 0 && <div class="offers"><div class="menu"><small class="dim">{t('paidBefore')}</small>
      {offers.map(x => <button type="button" key={x.text} onClick={() => { setValue(x.text); setOpen(false); onText?.(x.text); }}>
        <span class="grow">{x.name && <strong class="nick">{x.name}</strong>}<span class="addr"><Marked text={x.text} /></span>
          {x.comment && <small class="dim cut">{t('withComment', {text: plain(x.comment)})}</small>}</span>
        <small class="dim when">{x.count > 1 && <b>{x.count}×</b>}<span>{timeAgo(x.time)}</span></small></button>)}</div></div>}
    <div class="small" aria-live="polite">
      {state.error && <span class="bad">{t(state.error)}</span>}
      {state.busy && <span class="dim">{t(state.domain ? 'resolving' : 'loading')}</span>}
      {state.target && (state.domain || nameOf(state.target.address) || !state.target.active) && <div class="stack tight">
        {/* A typed address is already in the field, only what it adds is shown. */}
        {state.domain ? <Addr address={state.target.address} wallet /> : nameOf(state.target.address) && <strong class="nick">{nameOf(state.target.address)}</strong>}
        {!state.target.active && <span class="warn">{t('inactive')}</span>}
      </div>}
    </div>
  </div>;
}

/** Rarely needed facts under an arrow. */
export const More = ({children, label}: {children: ComponentChildren; label?: string}) => <details class="more"><summary>{label ?? t('details')}
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></summary>{children}</details>;

// ---------- Contents of an order ----------

/** What is done on the left, how much on the right. */
const Line = ({icon, name, sum}: {icon: ComponentChildren; name: string; sum: string}) =>
  <div class="item line">{icon}<span class="grow">{name}</span><b class="sum">{sum}</b></div>;

export const Field = ({name, children}: {name: string; children: ComponentChildren}) => <div><dt>{name}</dt><dd>{children}</dd></div>;

/** Where it goes. A signer of the same multisig is marked: the reader knows this address already. */
export const Recipient = ({address, wallet, multisig}: {address: Address; wallet: boolean; multisig: Multisig}) => {
  const signer = multisig.signers.some(x => x.equals(address));
  return <div><dt>{t('to')}{signer && <span class="badge ours">{t('isSigner')}</span>}</dt><dd><Addr address={address} wallet={wallet || signer} edit /></dd></div>;
};

/** True when the site cannot vouch for the action, so signing needs an extra confirmation. */
export function isRisky(action: Action, multisig: Address, names: Names): boolean {
  if (action.kind === 'unknown') return true;
  if (action.kind === 'jetton') return !names.jettons.get(action.wallet.toRawString())?.owner.equals(multisig);
  if (action.kind === 'nft') return !names.nfts.has(action.item.toRawString());
  return false;
}

/** Marks that turn the text direction could make a comment read differently from what is signed. */
export const plain = (text: string) => text.replace(/[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g, '\uFFFD');

export function ActionView({action: a, multisig, names, pending, tonLeft, alone, open = false}: {
  /** Shows the fee fields at once. */ open?: boolean; alone: boolean; action: Action; multisig: Multisig; names: Names; pending: boolean; tonLeft: bigint;
}) {
  const risky = isRisky(a, multisig.address, names);
  const notes: [('warn' | 'bad'), Key][] = [];
  let value: ComponentChildren = null;
  let fields: ComponentChildren = null;
  let fees: ComponentChildren = null;
  if (risky) notes.push(['bad', 'unknownText']);

  if (a.kind === 'ton' || a.kind === 'unknown') {
    if (a.kind === 'ton') {
      value = <Line icon={<TonIcon />} name={t(a.amount === null ? 'allBalance' : 'a_ton')}
        sum={a.amount !== null ? ton(a.amount) + ' TON' : pending ? '≈ ' + ton(tonLeft, 4) + ' TON' : ''} />;
    } else if (a.amount !== null) value = <>{ton(a.amount)} TON</>;
    fields = <>
      {a.to && <Recipient address={a.to} wallet={a.kind === 'ton' && !a.bounce} multisig={multisig} />}
      {a.kind === 'unknown' && <Field name={t('rawData')}><code class="addr">{a.raw}</code></Field>}
    </>;
  }

  if (a.kind === 'jetton' || a.kind === 'nft') {
    const jetton = a.kind === 'jetton' ? names.jettons.get(a.wallet.toRawString()) : undefined;
    const nft = a.kind === 'nft' ? names.nfts.get(a.item.toRawString()) : undefined;
    if (a.kind === 'jetton') value = <Line icon={<Icon src={jetton?.image ?? null} name={jetton?.symbol ?? '?'} />}
      name={t('a_jetton')} sum={jetton ? jettonAmount(jetton, a.amount) : a.amount.toString()} />;
    if (nft) value = <div class="item"><Icon src={nft.image} name={nft.name} square />
      <span class="grow">{nft.name}<div class="small dim" style="font-weight:400">{nft.collection}</div></span></div>;
    if (jetton?.scam || nft?.scam) notes.push(['bad', 'fakeToken']);
    if (pending && nft && !nft.owner?.equals(multisig.address)) notes.push(['bad', 'notOwned']);
    if (pending && a.kind === 'jetton' && jetton?.owner.equals(multisig.address) && jetton.balance < a.amount) notes.push(['bad', 'notEnough']);
    if (a.comment === null) notes.push(['warn', 'extraData']);
    if (a.gas > 500_000_000n) notes.push(['bad', 'gasHigh']);
    if (a.change && !a.change.equals(multisig.address) && !a.change.equals(a.to)) notes.push(['bad', 'foreignChange']);
    fields = <>
      <Recipient address={a.to} wallet multisig={multisig} />
      {a.kind === 'jetton'
        ? <Field name={t('tokenContract')}><Addr address={jetton?.master ?? a.wallet} /></Field>
        : <Field name={t(nft?.gift ? 'giftAddress' : 'nftAddress')}><Addr address={a.item} /></Field>}
      {a.forward > 1_000_000n && <Field name={t('forward')}>{ton(a.forward)} TON</Field>}
      {a.change && !a.change.equals(multisig.address) && <Field name={t('gasTo')}>{a.change.equals(a.to) ? t('sameRecipient') : <Addr address={a.change} wallet />}</Field>}
    </>;
    fees = <Field name={t('gas')}>{ton(a.gas)} TON</Field>;
  }

  const comment = 'comment' in a && a.comment
    && <Field name={t('commentLabel')}><span class="said">{plain(a.comment)}</span></Field>;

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
    <div>{a.kind !== 'ton' && a.kind !== 'jetton' && <div class="dim small">{t(kinds[a.kind])}</div>}<div class="value">{value}</div></div>
    {notes.map(([kind, key]) => <Note key={key} kind={kind}>{t(key)}</Note>)}
    <dl>{fields}{open && comment}{open && fees}</dl>
    {!open && (comment || fees) && <More><dl>{comment}{fees}</dl></More>}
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
