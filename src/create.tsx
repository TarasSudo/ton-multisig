import {useEffect, useMemo, useState} from 'preact/hooks';
import type {Address, Cell} from '@ton/core';
import {getJettons, getNfts, newActions, paidBefore, readHistory, savedActions, savedJettons, savedNfts, type Jetton, type Known, type Multisig, type Nft} from './api';
import {t} from './i18n';
import {
  jettonAction, MAX_ACTIONS, nftAction, ORDER_VALUE, packOrder, paramsAction, readOrder, tonAction, tonLeft, tonNeeded, orderChange,
} from './multisig';
import {Review} from './review';
import {Addr, AddressField, Check, Failure, Icon, jettonAmount, Loading, NftCard, Note, TonIcon, useLoad, type Loaded, type Target} from './ui';
import {parseUnits, ton} from './units';

export type Kind = 'ton' | 'jetton' | 'nft' | 'all';
const kinds: Kind[] = ['ton', 'jetton', 'nft', 'all'];
const id = (x: {address: Address} | {wallet: Address}) => ('wallet' in x ? x.wallet : x.address).toRawString();
// The part of the 0.2 TON that surely reaches the multisig, with a reserve for the largest orders.
const RETURNED = ORDER_VALUE - 20_000_000n;

interface FormProps {
  multisig: Multisig; me: Address; waitingOrders: number;
  onDone: (seqno: bigint) => void;
}

/** Shows the review while the form stays in memory, so "Edit" brings everything back. */
function useReview(props: FormProps) {
  const [draft, setDraft] = useState<{cells: Cell[]; topUp: bigint} | null>(null);
  const view = draft && <Review multisig={props.multisig.address} me={props.me} waitingOrders={props.waitingOrders}
    cells={draft.cells} topUp={draft.topUp} onBack={() => setDraft(null)} onDone={props.onDone} />;
  return {view, open: (cells: Cell[], topUp = 0n) => { setDraft({cells, topUp}); scrollTo(0, 0); }};
}

function toggled(set: Set<string>, key: string) {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

function NftPicker({nfts, chosen, onChange, limit}: {
  nfts: Nft[]; chosen: Set<string>; onChange: (value: Set<string>) => void; limit: number;
}) {
  return <div class="nfts">{nfts.map(nft => <label class="nft" key={id(nft)}><NftCard nft={nft}>
    <input type="checkbox" checked={chosen.has(id(nft))} disabled={!chosen.has(id(nft)) && chosen.size >= limit}
      onChange={() => onChange(toggled(chosen, id(nft)))} />
  </NftCard></label>)}</div>;
}

export function NewOrder(props: FormProps & {kind: Kind; onKind: (kind: Kind) => void; /** NFT chosen on its own page */ item?: string}) {
  const {multisig, kind} = props;
  const jettons = useLoad(force => getJettons(multisig.address, force), [multisig.address.toRawString()], 0, () => savedJettons(multisig.address));
  const nfts = useLoad(force => getNfts(multisig.address, force), [multisig.address.toRawString()], 0, () => savedNfts(multisig.address));
  const [paid, setPaid] = useState(() => savedActions(multisig.address));
  // Only a help for the recipient field, so a failure stays silent.
  useEffect(() => { void newActions(multisig.address).then(setPaid, () => {}); }, [multisig.address.toRawString()]);
  const known = useMemo(() => paid ? paidBefore(readHistory(multisig.address, paid)).filter(x => !x.address.equals(multisig.address)) : [], [paid]);
  return <div class="stack">
    <div class="tabs" role="tablist" aria-label={t('what')}>{kinds.map(x =>
      <button key={x} class={x === 'all' ? 'sweep' : ''} role="tab" aria-selected={x === kind} onClick={() => props.onKind(x)}>
        {x === 'all' && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M4 14v5h16v-5" /></svg>}
        {x === 'ton' ? 'TON' : x === 'nft' ? 'NFT' : t(x === 'jetton' ? 'tokens' : 'all')}</button>)}</div>
    <Form key={kind} {...props} jettons={jettons} nfts={nfts} known={known} />
  </div>;
}

function Form({kind, jettons, nfts, item, known, ...props}: FormProps & {known: Known[]; item?: string; kind: Kind; jettons: Loaded<Jetton[]>; nfts: Loaded<Nft[]>}) {
  const {multisig} = props;
  const review = useReview(props);
  const [target, setTarget] = useState<Target | null>(null);
  const [amount, setAmount] = useState('');
  const [max, setMax] = useState(false);
  const [comment, setComment] = useState('');
  const [token, setToken] = useState('');
  const [picked, setPicked] = useState<Set<string> | null>(() => kind === 'nft' && item ? new Set([item]) : null);
  const [withTon, setWithTon] = useState<boolean | null>(null);
  const [extra, setExtra] = useState(false);
  const [tried, setTried] = useState(false);

  const needJettons = kind === 'jetton' || kind === 'all', needNfts = kind === 'nft' || kind === 'all';
  const source = [needJettons && jettons, needNfts && nfts].filter(x => !!x);
  const failed = source.find(x => x.error);
  // Saved lists may be old, so an order waits for the network.
  const updating = source.some(x => x.loading);
  const assets = [...(needJettons ? jettons.data ?? [] : []), ...(needNfts ? nfts.data ?? [] : [])];
  const limit = kind === 'all' ? MAX_ACTIONS - 1 : MAX_ACTIONS;
  // "Everything" starts with all of it chosen, except what looks like a scam: moving it only costs fees.
  const honest = assets.filter(x => !x.scam).map(id);
  const chosen = picked ?? new Set(kind === 'all' ? honest.slice(0, limit) : []);
  // When not all fits, TON stays: the next order needs it for fees.
  const sendTon = withTon ?? honest.length <= limit;
  const jetton = jettons.data?.find(x => id(x) === token) ?? null;

  const problem = (() => {
    if (kind === 'ton' && !max && !parseUnits(amount, 9)) return 'e_amount';
    if (kind === 'jetton') {
      if (!jetton) return 'e_token';
      const units = max ? jetton.balance : parseUnits(amount, jetton.decimals);
      if (!units) return 'e_amount';
      if (units > jetton.balance) return 'e_balance';
    }
    if (kind === 'nft' && !chosen.size) return 'e_nft';
    if (kind === 'all' && !chosen.size && !sendTon) return 'e_nothing';
    return null;
  })();

  const cells = useMemo(() => {
    if (problem || !target) return null;
    const {address, bounce} = target, text = comment.trim();
    if (kind === 'ton') return [tonAction(address, max ? null : parseUnits(amount, 9)!, bounce, text)];
    if (kind === 'jetton') {
      return [jettonAction(jetton!.wallet, max ? jetton!.balance : parseUnits(amount, jetton!.decimals)!, address, multisig.address, text)];
    }
    // When the multisig is emptied, the change from fees has to follow to the recipient.
    const change = kind === 'all' && sendTon ? address : multisig.address;
    const list = assets.filter(x => chosen.has(id(x))).map(x => 'wallet' in x
      ? jettonAction(x.wallet, x.balance, address, change, text) : nftAction(x.address, address, change, text));
    return kind === 'all' && sendTon ? [...list, tonAction(address, null, bounce, text)] : list;
  }, [problem, target, kind, max, amount, comment, jetton, sendTon, picked, jettons.data, nfts.data]);

  const needed = cells ? tonNeeded(readOrder(packOrder(cells))) : 0n;
  const missing = needed - multisig.balance - RETURNED;
  // Rounded up to 0.01 TON.
  const short = missing > 0n ? (missing / 10_000_000n + 1n) * 10_000_000n : 0n;

  // The same sum before the recipient is known: his address does not change it.
  const me = multisig.address;
  const count = kind === 'all' ? chosen.size + 1 : 1;
  const all = (kind === 'ton' && max) || (kind === 'all' && sendTon);
  const back = orderChange(count);
  const total = tonLeft(multisig.balance + back, readOrder(packOrder([
    ...kind === 'all' ? assets.filter(x => chosen.has(id(x))).map(x => 'wallet' in x ? jettonAction(x.wallet, x.balance, me, me) : nftAction(x.address, me, me)) : [],
    tonAction(me, null, false)])));
  const sweep = all && <span class="sweep-sum"><span>{t('sweepNow', {n: ton(multisig.balance, 4)})}</span><span>{t('sweepBack', {n: ton(back, 3)})}</span>
    {props.waitingOrders > 0 && <span class="warn">{t('sweepOther', {n: props.waitingOrders})}</span>}</span>;

  const submit = (e: Event) => {
    e.preventDefault();
    setTried(true);
    if (cells && (!short || extra)) review.open(cells, short);
  };

  if (failed) return <Failure text={failed.error} retry={failed.reload} />;
  if (source.some(x => !x.data)) return <Loading />;
  if (kind !== 'ton' && kind !== 'all' && !assets.length) return <div class="card dim center">{t('noAssets')}</div>;

  const amountField = <div>
    <div class="row"><span class="label" id="amount">{t('amount')}</span>
      {kind === 'jetton' && jetton && <span class="dim small">{t('available')}: {jettonAmount(jetton)}</span>}
      {kind === 'ton' && <span class="dim small">{t('available')}: {ton(multisig.balance, 4)} TON</span>}</div>
    <div class="join">
      <input type="text" inputmode="decimal" aria-labelledby="amount" placeholder="0" autocomplete="off" disabled={max}
        value={max ? (kind === 'ton' ? `${t('allTon')} ≈ ${ton(total, 3)}` : jetton ? jettonAmount(jetton) : '') : amount} onInput={e => setAmount(e.currentTarget.value)} />
      <button type="button" class={max ? 'primary' : ''} aria-pressed={max} onClick={() => setMax(!max)}>{t('max')}</button>
    </div>
    {kind === 'ton' && sweep}
  </div>;

  return <>
    <div class="review" hidden={!review.view}>{review.view}</div>
    <form class="card stack" onSubmit={submit} hidden={!!review.view}>
      {kind === 'jetton' && <label>{t('token')}
        <select style="margin-top:7px;font-weight:400" value={token} onChange={e => { setToken(e.currentTarget.value); setMax(false); }}>
          <option value="">—</option>
          {jettons.data!.map(x => <option key={id(x)} value={id(x)}>{x.symbol} · {jettonAmount(x)}{x.scam ? ` (${t('suspicious')})` : ''}</option>)}
        </select></label>}
      {kind === 'jetton' && jetton && <div class="small dim">{t('tokenContract')}<br /><Addr address={jetton.master} /></div>}
      {(kind === 'ton' || kind === 'jetton') && amountField}

      {kind === 'nft' && <div class="stack tight">
        <div class="row"><span class="label" style="margin:0">{t('chooseNft')}</span>
          <button type="button" class="plain small" onClick={() => setPicked(new Set(chosen.size ? [] : honest.slice(0, limit)))}>
            {t(chosen.size ? 'clear' : 'selectAll')}</button></div>
        <NftPicker nfts={nfts.data!} chosen={chosen} onChange={setPicked} limit={limit} />
        <span class="dim small">{t('selected', {n: chosen.size})}</span>
      </div>}

      {kind === 'all' && <div class="stack">
        <span class="label" style="margin:0">{t('willSend')}</span>
        <label class="check" style="align-items:center"><input type="checkbox" style="margin:0" checked={sendTon} onChange={e => setWithTon(e.currentTarget.checked)} />
          <TonIcon /><span class="grow"><strong>TON</strong>{sweep}</span>{sendTon && <b class="sum">≈ {ton(total, 3)}</b>}</label>
        {jettons.data!.map(x => <label class="check" style="align-items:center" key={id(x)}>
          <input type="checkbox" style="margin:0" checked={chosen.has(id(x))} disabled={!chosen.has(id(x)) && chosen.size >= limit}
            onChange={() => setPicked(toggled(chosen, id(x)))} />
          <Icon src={x.image} name={x.symbol} /><span style="min-width:0;overflow-wrap:anywhere"><strong>{jettonAmount(x)}</strong>
            <div class={'small ' + (x.scam ? 'warn' : 'dim')}>{x.scam ? t('suspicious') : x.name}</div></span></label>)}
        {nfts.data!.length > 0 && <NftPicker nfts={nfts.data!} chosen={chosen} onChange={setPicked} limit={limit} />}
        {honest.length > limit && <Note kind="warn">{t('split', {n: limit})}</Note>}
      </div>}

      <AddressField label={t('recipient')} known={known} onChange={setTarget} forbid={x => x.equals(multisig.address) ? 'e_self' : null} />
      <label>{t('comment')}
        <input type="text" value={comment} maxLength={400} onInput={e => setComment(e.currentTarget.value)}
          style="margin-top:7px;font-weight:400" autocomplete="off" />
        <span class="dim small" style="font-weight:400">{t('commentHint')}</span></label>

      {short > 0n && <Note kind="warn"><div class="stack tight"><span>{t('shortTon', {n: ton(short)})}</span>
        <Check checked={extra} onChange={setExtra}>{t('topUp', {n: ton(short)})}<div class="small" style="opacity:.8">{t('topUpHint')}</div></Check></div></Note>}
      {tried && problem && <Note kind="bad">{t(problem)}</Note>}
      <button class="primary" type="submit" disabled={!target || updating || (short > 0n && !extra)}>{t(updating ? 'updating' : 'review')}</button>
    </form>
  </>;
}

export function EditSigners(props: FormProps & {onCancel: () => void}) {
  const {multisig} = props;
  const review = useReview(props);
  const [kept, setKept] = useState(multisig.signers);
  const [fresh, setFresh] = useState<{key: number; address: Address | null}[]>([]);
  const [threshold, setThreshold] = useState(multisig.threshold);
  const [error, setError] = useState<'e_same' | 'e_duplicate' | 'e_address' | null>(null);
  const total = kept.length + fresh.length;
  const limit = Math.min(threshold, total);

  const submit = (e: Event) => {
    e.preventDefault();
    if (fresh.some(x => !x.address)) return setError('e_address');
    const signers = [...kept, ...fresh.map(x => x.address!)];
    if (new Set(signers.map(x => x.toRawString())).size !== signers.length) return setError('e_duplicate');
    const same = limit === multisig.threshold && signers.length === multisig.signers.length
      && signers.every((x, i) => x.equals(multisig.signers[i]));
    if (same) return setError('e_same');
    setError(null);
    // The contract replaces the whole list, so the proposers have to be sent again.
    review.open([paramsAction(limit, signers, multisig.proposers)]);
  };

  return <>
    <div class="review" hidden={!review.view}>{review.view}</div>
    <form class="card stack" onSubmit={submit} hidden={!!review.view}>
      <h2>{t('editSigners')}</h2>
      <Note kind="bad"><strong>⚠ {t('dangerTitle')}</strong>{t('dangerText')}</Note>
      <ul class="list">
        {kept.map(x => <li key={x.toRawString()} class="row"><Addr address={x} wallet />
          <button type="button" disabled={total < 2} onClick={() => setKept(kept.filter(y => y !== x))}>{t('remove')}</button></li>)}
        {fresh.map(({key}) => <li key={key} class="stack tight">
          <AddressField label={t('addSigner')} forbid={x => x.equals(multisig.address) ? 'e_self' : null}
            onChange={target => setFresh(list => list.map(y => y.key === key ? {key, address: target?.address ?? null} : y))} />
          <button type="button" onClick={() => setFresh(fresh.filter(y => y.key !== key))}>{t('remove')}</button></li>)}
      </ul>
      <button type="button" disabled={total >= 255} onClick={() => setFresh([...fresh, {key: Date.now(), address: null}])}>+ {t('addSigner')}</button>
      <div><span class="label">{t('newThreshold')}</span>
        <div class="stepper">
          <button type="button" aria-label="−" disabled={limit <= 1} onClick={() => setThreshold(limit - 1)}>−</button>
          <output>{limit}</output>
          <button type="button" aria-label="+" disabled={limit >= total} onClick={() => setThreshold(limit + 1)}>+</button>
          <span class="dim">{t('ofTotal', {n: total})}</span>
        </div></div>
      {error && <Note kind="bad">{t(error)}</Note>}
      <div class="actions"><button type="button" onClick={props.onCancel}>{t('back')}</button>
        <button class="primary" type="submit">{t('review')}</button></div>
    </form>
  </>;
}
