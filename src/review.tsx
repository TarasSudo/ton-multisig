import {useEffect, useState} from 'preact/hooks';
import type {Address, Cell} from '@ton/core';
import {describe, getEstimate, getMultisig, getOrder, type Multisig, type Names} from './api';
import {errorText, t} from './i18n';
import {Actions, Lacking, lacking, lacksAll} from './items';
import {
  newOrderBody, NOTE_VALUE, orderAddress, ORDER_LIFETIME, ORDER_VALUE, packOrder, readOrder, roleOf, SITE_COMMENT, tonLeft, type Action,
} from './multisig';
import {tookPart} from './support';
import {Check, isRisky, Loading, Note, SignerWarnings} from './ui';
import {ton} from './units';
import {canNote, send} from './wallet';

export const addressesIn = (actions: Action[]) => [
  actions.flatMap(a => a.kind === 'jetton' ? [a.wallet] : []),
  actions.flatMap(a => a.kind === 'nft' ? [a.item] : []),
] as const;

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Asks until the network shows the result. false after three minutes. */
export async function untilTrue(check: () => Promise<boolean>): Promise<boolean> {
  for (const end = Date.now() + 180_000; Date.now() < end; await wait(2500)) {
    if (await check().catch(() => false)) return true;
  }
  return false;
}

/** Orders without numbering need any unused id. The time in milliseconds is unique enough, and it is checked. */
async function freeSeqno(multisig: Multisig): Promise<bigint> {
  if (multisig.nextSeqno !== null) return multisig.nextSeqno;
  for (let id = BigInt(Date.now()); ; id++) {
    if (!await getOrder(multisig.address, orderAddress(multisig.address, id))) return id;
  }
}

interface Plan {state: Multisig; order: Cell; actions: Action[]; names: Names; seqno: bigint; expiresAt: number; value: bigint; estimate: bigint}

const sameState = (a: Multisig, b: Multisig) => a.nextSeqno === b.nextSeqno && a.threshold === b.threshold
  && a.signers.length === b.signers.length && a.signers.every((x, i) => x.equals(b.signers[i]))
  && a.proposers.length === b.proposers.length && a.proposers.every((x, i) => x.equals(b.proposers[i]));

export function Review({multisig, cells, topUp, me, waitingOrders, onBack, onDone}: {
  multisig: Address; cells: Cell[]; topUp: bigint; me: Address; waitingOrders: number;
  onBack: () => void; onDone: (seqno: bigint) => void;
}) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [step, setStep] = useState<'check' | 'wallet' | 'network' | 'slow'>('check');
  const [checked, setChecked] = useState(false);
  const [anyway, setAnyway] = useState(false);

  const prepare = async (fresh?: Multisig): Promise<Plan> => {
    const state = fresh ?? await getMultisig(multisig);
    const order = packOrder(cells);
    const actions = readOrder(order);
    const expiresAt = Math.floor(Date.now() / 1000) + ORDER_LIFETIME;
    const estimate = await getEstimate(multisig, order, expiresAt);
    const least = estimate * 3n / 2n;
    return {
      state, order, actions, expiresAt, estimate, names: await describe(...addressesIn(actions), true),
      seqno: await freeSeqno(state), value: (least > ORDER_VALUE ? least : ORDER_VALUE) + topUp,
    };
  };
  const start = () => {
    setError('');
    prepare().then(setPlan, e => setError(errorText(e)));
  };
  useEffect(start, []);

  if (error && !plan) return <div class="stack"><Note kind="bad">{error}</Note>
    <div class="actions"><button onClick={onBack}>{t('edit')}</button><button onClick={start}>{t('retry')}</button></div></div>;
  if (!plan) return <Loading />;
  const {state, actions, names, seqno, value, estimate} = plan;
  const role = roleOf(state, me);
  if (!role) return <Note kind="bad">{t('needRole')}</Note>;
  if (step === 'network' || step === 'slow') return <div class="card stack center">
    {step === 'network' ? <><div class="spin" /><p>{t('waiting')}</p></>
      : <><Note kind="warn">{t('waitLong')}</Note><button onClick={() => onDone(seqno)}>{t('orders')}</button></>}
  </div>;

  const risky = actions.some(a => isRisky(a, multisig, names));
  const params = actions.find(a => a.kind === 'params');
  const lacks = lacking(actions, multisig, names);
  const takesAll = actions.some(a => a.kind === 'ton' && a.amount === null);
  const left = tonLeft(state.balance + value - estimate, actions);
  const more = state.threshold - (role.signer ? 1 : 0);

  const sign = async () => {
    setError('');
    setNotice('');
    setStep('wallet');
    try {
      // Another signer may have created an order while this one was being checked.
      const fresh = await getMultisig(multisig);
      if (!sameState(fresh, state)) {
        setPlan(await prepare(fresh));
        setChecked(false);
        setNotice(t('changed'));
        return setStep('check');
      }
      await send(me, multisig, value, newOrderBody(plan.order, seqno, role, plan.expiresAt), undefined, multisig);
    } catch (e) {
      setError(errorText(e));
      return setStep('check');
    }
    setStep('network');
    const at = orderAddress(multisig, seqno);
    const found = await untilTrue(async () => !!(await getOrder(multisig, at))?.body.equals(plan.order));
    if (found) { tookPart(at); onDone(seqno); }
    else setStep('slow');
  };

  return <div class="stack">
    <div><h2>{t('reviewTitle')}</h2><p class="dim small">{t('reviewText')}</p></div>
    {notice && <Note kind="warn">{notice}</Note>}
    {lacks.length > 0 && <Lacking list={lacks} all={lacksAll(lacks, actions)} />}
    <Actions actions={actions} multisig={state} names={names} pending open tonLeft={left} />
    <div class="card"><dl>
      <div><dt>{t('order')}</dt><dd class="addr">#{seqno.toString()}</dd></div>
      <div><dt>{t('fromWallet')}</dt><dd><strong>{ton(value)} TON</strong>
        <div class="dim small">{t(takesAll ? 'fromWalletAll' : 'fromWalletText', {n: ton(value - estimate, 3)})}</div></dd></div>
      <div><dt>{t('signaturesAfter')}</dt><dd>{more <= 0 ? t('runsNow') : t(role.signer ? 'firstOfMany' : 'proposerSign', {n: more})}</dd></div>
      {canNote() && <div><dt>{t('commentLabel')}</dt><dd>{SITE_COMMENT}<div class="dim small">{t('noteText', {n: ton(NOTE_VALUE)})}</div></dd></div>}
    </dl></div>
    {params?.kind === 'params' && <SignerWarnings threshold={params.threshold} signers={params.signers} me={me}
      orders={waitingOrders} checked={checked} onCheck={setChecked} />}
    {risky && <Check checked={checked} onChange={setChecked}>{t('confirmUnknown')}</Check>}
    {lacks.length > 0 && <Check checked={anyway} onChange={setAnyway}>{t('lackSign')}</Check>}
    {error && <Note kind="bad">{error}</Note>}
    <div class="actions">
      <button onClick={onBack} disabled={step === 'wallet'}>{t('edit')}</button>
      <button class="primary" onClick={sign} disabled={step === 'wallet' || ((risky || !!params) && !checked) || (lacks.length > 0 && !anyway)}>
        {t(step === 'wallet' ? 'confirmInWallet' : 'signInWallet')}</button>
    </div>
  </div>;
}
