import {useEffect, useRef, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {getAccounts, getMultisig} from './api';
import {errorText, t, type Key} from './i18n';
import {CREATE_COMMENT, CREATE_VALUE, createBody, multisigData} from './multisig';
import {untilTrue} from './review';
import {read, remember, write} from './saved';
import {gpuFinder} from './gpu';
import {addressOf, difficulty, initOf, matches, MAX_ENDING, newState, prepare, type Wish} from './search';
import {Addr, AddressField, Check, Note, Ring} from './ui';
import {ton} from './units';
import {connect, send} from './wallet';

const DRAFT = 'multisig.create';
interface Draft extends Wish {signers: string[]; threshold: number; seqno: number | null; next: number}
const empty: Draft = {signers: ['', '', ''], threshold: 2, ending: '', separator: false, ignoreCase: false, seqno: null, next: 0};

function readDraft(): Draft {
  const x = {...empty, ...read<Partial<Draft>>(DRAFT, {})};
  const ok = Array.isArray(x.signers) && x.signers.every(y => typeof y === 'string') && Number.isInteger(x.threshold)
    && typeof x.ending === 'string' && x.ending.length <= MAX_ENDING && Number.isSafeInteger(x.next) && (x.seqno === null || Number.isSafeInteger(x.seqno));
  return ok ? x : empty;
}

const millions = (n: number) => n < 1e5 ? '<0.1' : (Math.round(n / 1e5) / 10).toLocaleString('en').replaceAll(',', ' ');
const duration = (s: number) => s < 90 ? t('seconds', {n: Math.max(1, Math.round(s))}) : s < 5400 ? t('minutes', {n: Math.round(s / 60)}) : t('hours', {n: Math.round(s / 3600)});
const BLOCK = 100_000;

export function Build({me, onDone}: {me: Address | null; onDone: (address: string) => void}) {
  const [draft, setDraft] = useState(readDraft);
  const [rows, setRows] = useState(() => draft.signers.map((text, key) => ({key, text, address: null as Address | null})));
  const [open, setOpen] = useState(!!draft.ending);
  const [run, setRun] = useState<{tried: number; speed: number} | null>(null);
  const [step, setStep] = useState<'' | 'wallet' | 'network' | 'slow'>('');
  const [error, setError] = useState('');
  const [exists, setExists] = useState(false);
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);
  useEffect(() => write(DRAFT, draft), [draft]);

  /** Any change of the wallet itself makes the found address wrong. */
  const change = (part: Partial<Draft>) => {
    stop.current();
    setError('');
    setDraft(old => ({...old, seqno: null, next: 0, ...part}));
  };
  const setList = (list: typeof rows, same = false) => {
    setRows(list);
    if (same) return;
    change({signers: list.map(x => x.text), threshold: Math.min(draft.threshold, Math.max(1, list.length))});
  };
  const nextKey = () => Math.max(0, ...rows.map(x => x.key)) + 1;
  /** Several addresses pasted at once fill several rows. */
  const paste = (index: number, e: ClipboardEvent) => {
    const parts = (e.clipboardData?.getData('text') ?? '').split(/[\s,;]+/).filter(Boolean);
    if (parts.length < 2) return;
    e.preventDefault();
    const start = nextKey();
    const rest = rows.filter((x, i) => i !== index && x.text.trim());
    setList([...rest, ...parts.map((text, i) => ({key: start + i, text, address: null}))].slice(0, 255));
  };

  const signers = rows.flatMap(x => x.address ? [x.address] : []);
  const threshold = Math.min(draft.threshold, rows.length);
  const twice = new Set(signers.map(String)).size !== signers.length;
  const ready = rows.length > 0 && signers.length === rows.length && !twice;
  const badEnding = !/^[A-Za-z0-9_-]*$/.test(draft.ending);

  const state = ready && draft.seqno !== null ? newState(signers, threshold, draft.seqno) : null;
  const address = state && addressOf(state);
  const text = address?.toString() ?? '';
  // The saved number was found for these signers. A domain may point elsewhere now, so the ending is checked again.
  const valid = !!address && matches(text, draft);
  useEffect(() => {
    let alive = true;
    setExists(false);
    if (address && valid) getAccounts([address]).then(x => { if (alive) setExists(!!x.get(address.toRawString())?.active); }, () => {});
    return () => { alive = false; };
  }, [text, valid]);

  const search = async (from: number) => {
    setError('');
    if (!draft.ending) return setDraft(old => ({...old, seqno: 0, next: 1}));
    const start = newState(signers, threshold, 0), job = prepare(start, draft);
    let alive = true, next = from, tried = 0, began = Date.now(), shown = 0;
    let end = () => {};
    stop.current = () => { alive = false; end(); setRun(null); stop.current = () => {}; };
    /** `done`: everything before this number has been tried, so a reload continues from here. */
    const progress = (done: number) => {
      if (Date.now() - shown < 500) return;
      shown = Date.now();
      setRun({tried, speed: tried / Math.max(1, shown - began) * 1000});
      setDraft(old => ({...old, next: done}));
    };
    const finish = (seqno: number) => {
      stop.current();
      setDraft(old => ({...old, seqno, next: seqno + 1}));
    };
    setRun({tried: 0, speed: 0});
    setDraft(old => ({...old, seqno: null}));

    try {
      const gpu = difficulty(draft) > 1e6 ? await gpuFinder(job) : null;
      if (!alive) return gpu?.stop();
      if (gpu) {
        end = gpu.stop;
        began = Date.now();
        while (alive) {
          const {count, found} = await gpu.find(next);
          if (!alive) return;
          if (found >= 0) {
            if (matches(addressOf({...start, nextSeqno: BigInt(found)}).toString(), draft)) return finish(found);
            throw Error('Graphics card mistake');
          }
          next += count;
          tried += count;
          progress(next);
        }
        return;
      }
    } catch (e) {
      // The processor continues from the same place.
      console.warn(e);
      end();
      if (!alive) return;
    }

    const threads = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
    const workers = Array.from({length: threads}, () => new Worker(new URL('./search.worker.ts', import.meta.url), {type: 'module'}));
    const busy = new Map<Worker, number>();
    end = () => workers.forEach(x => x.terminate());
    tried = 0;
    began = Date.now();
    const give = (worker: Worker) => { busy.set(worker, next); worker.postMessage({job, from: next, count: BLOCK}); next += BLOCK; };
    for (const worker of workers) {
      worker.onmessage = ({data}: MessageEvent<{found: number}>) => {
        if (!alive) return;
        if (data.found >= 0) return finish(data.found);
        tried += BLOCK;
        give(worker);
        progress(Math.min(...busy.values()));
      };
      worker.onerror = () => { stop.current(); setError(t('e_other')); };
      give(worker);
    }
  };

  const create = async () => {
    if (!me || !state || !address) return;
    setError('');
    setStep('wallet');
    try {
      await send(me, address, CREATE_VALUE, createBody(), initOf(state));
    } catch (e) {
      setError(errorText(e));
      return setStep('');
    }
    remember(text, true);
    setStep('network');
    const ok = await untilTrue(async () => multisigData(await getMultisig(address)).equals(multisigData(state)));
    if (!ok) return setStep('slow');
    write(DRAFT, empty);
    onDone(text);
  };

  const busy = step === 'wallet' || step === 'network';
  const average = difficulty(draft);
  const sample = draft.ending && <span class="sample">{draft.separator && <><i>(</i>_<i>/</i>-<i>)</i></>}{draft.ending}</span>;
  const warnings: Key[] = [];
  if (threshold === rows.length && rows.length > 1) warnings.push('warnAll');
  if (threshold === 1 && rows.length > 1) warnings.push('warnOne');
  if (rows.length === 1) warnings.push('warnSingle');

  return <div class="stack">
    <div class="stack tight"><h1>{t('createTitle')}</h1><p class="dim">{t('createText')}</p></div>
    <fieldset class="card stack" disabled={busy || !!run}>
      <h2>{t('signers')}</h2>
      {rows.map((row, i) => <div key={row.key} class="signer" onPaste={e => paste(i, e)}>
        <AddressField label={`${i + 1}`} initial={row.text}
          onText={text => { if (text !== row.text) setList(rows.map(x => x.key === row.key ? {...x, text} : x)); }}
          onChange={target => setRows(list => list.map(x => x.key === row.key ? {...x, address: target?.address ?? null} : x))} />
        <button type="button" class="close" aria-label={t('remove')} title={t('remove')} disabled={rows.length < 2}
          onClick={() => setList(rows.filter(x => x.key !== row.key))}>×</button></div>)}
      {twice && <Note kind="bad">{t('e_duplicate')}</Note>}
      <div class="actions">
        <button type="button" disabled={rows.length >= 255} onClick={() => setList([...rows, {key: nextKey(), text: '', address: null}])}>+ {t('addSigner')}</button>
        {me && !signers.some(x => x.equals(me)) && <button type="button" onClick={() => {
          const mine = {key: nextKey(), text: me.toString({bounceable: false}), address: null};
          const free = rows.findIndex(x => !x.text.trim());
          setList(free < 0 ? [...rows, mine] : rows.map((x, i) => i === free ? mine : x));
        }}>+ {t('addMine')}</button>}
      </div>
      <div><span class="label">{t('newThreshold')}</span><div class="stepper">
        <button type="button" aria-label="−" disabled={threshold <= 1} onClick={() => change({threshold: threshold - 1})}>−</button>
        <output>{threshold}</output>
        <button type="button" aria-label="+" disabled={threshold >= rows.length} onClick={() => change({threshold: threshold + 1})}>+</button>
        <span class="dim">{t('ofTotal', {n: rows.length})}</span></div></div>
      {warnings.map(x => <Note key={x} kind="warn">{t(x)}</Note>)}
      <details class="pick" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
        <summary><span>{t('nice')}</span>{sample && !open && <b class="addr">EQ…{sample}</b>}
          <svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg></summary>
        <div class="stack tight">
          <label>{t('ending')}
            <input type="text" class="ending" value={draft.ending} maxLength={MAX_ENDING} placeholder="TON" autocomplete="off" autocapitalize="off"
              spellcheck={false} aria-invalid={badEnding} onInput={e => change({ending: e.currentTarget.value.trim()})} /></label>
          <span class={'small ' + (badEnding ? 'bad' : 'dim')}>{t(badEnding ? 'e_ending' : 'endingHint')}</span>
          <Check checked={draft.separator} onChange={separator => change({separator})}>{t('separator').split(/([-_])/).map((x, i) => i % 2 ? <b key={i} class="symbol">{x}</b> : x)}</Check>
          <Check checked={draft.ignoreCase} onChange={ignoreCase => change({ignoreCase})}>{t('ignoreCase')}</Check>
          {average > 1e9 && !badEnding && <Note kind="warn">{t('longSearch')}</Note>}
        </div>
      </details>
    </fieldset>

    {run ? <div class="card stack"><div class="item running"><div class="spin" style="margin:0" /><span class="grow"><strong>{t('searching', {x: ''})}{sample}</strong>
      <span class="dim small">{t('tried', {n: millions(run.tried), m: millions(average), s: millions(run.speed)})}{run.speed > 0 && <><br />{t('usually', {x: duration(average / run.speed)})}</>}</span></span>
      <button onClick={() => stop.current()}>{t('stop')}</button></div></div>
      : !valid && <button class="primary" disabled={!ready || badEnding} onClick={() => search(draft.next)}>{t(draft.ending ? draft.next ? 'continueSearch' : 'findAddress' : 'showAddress')}</button>}

    {valid && address && !run && <div class="card stack">
      <div class="item"><Ring done={threshold} total={rows.length} size={64}><b>{threshold}/{rows.length}</b></Ring>
        <span class="grow"><span class="dim small">{t('newAddress')}</span><br /><Addr address={address} plain
          tail={draft.ending ? draft.ending.length + +draft.separator : undefined} /></span></div>
      <dl>
        <div><dt>{t('signers')}</dt><dd><ul class="plain-list">{signers.map(x => <li key={x.toRawString()}><Addr address={x} wallet tools={false} /></li>)}</ul></dd></div>
        <div><dt>{t('newThreshold')}</dt><dd>{threshold} {t('ofTotal', {n: rows.length})}</dd></div>
        <div><dt>{t('firstOrder')}</dt><dd>#{draft.seqno}</dd></div>
        <div><dt>{t('fromWallet')}</dt><dd><strong>{ton(CREATE_VALUE)} TON</strong><div class="dim small">{t('createCost')}</div></dd></div>
        <div><dt>{t('commentLabel')}</dt><dd>{CREATE_COMMENT}</dd></div>
      </dl>
      {step === 'slow' && <Note kind="warn">{t('waitLong')}</Note>}
      {error && <Note kind="bad">{error}</Note>}
      {exists ? <><Note kind="good">{t('already')}</Note><button class="primary" onClick={() => { remember(text); onDone(text); }}>{t('open')}</button></>
        : step === 'network' ? <Note><div class="item"><div class="spin" style="margin:0" /><span>{t('waiting')}</span></div></Note>
        : <div class="actions">
          {draft.ending && <button disabled={busy} onClick={() => search(draft.next)}>{t('another')}</button>}
          {me ? <button class="primary" disabled={busy} onClick={create}>{t(step === 'wallet' ? 'confirmInWallet' : 'createNow')}</button>
            : <button class="primary" onClick={connect}>{t('connect')}</button>}</div>}
    </div>}
    {!valid && error && <Note kind="bad">{error}</Note>}
    <p class="small dim center">{t('longer')} <a href="https://tarassudo.github.io/ton-vanity-address/" target="_blank" rel="noopener noreferrer">Vanity Wallet ↗</a></p>
  </div>;
}
