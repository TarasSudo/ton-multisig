import {useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {askForms, describe, getMultisig, getOrder, getResults, savedMultisig, savedNames, savedOrders, saveNames, type Multisig, type Order} from './api';
import {friendly} from './address';
import {date, errorText, timeLeft, t, type Key} from './i18n';
import {Actions, Lacking, lacking, lacksAll} from './items';
import {approveBody, APPROVE_VALUE, NOTE_VALUE, orderAddress, readOrder, tonLeft, tonNeeded} from './multisig';
import {addressesIn, untilTrue} from './review';
import {Share} from './share';
import {Thanks, tookPart} from './support';
import {Addr, Bubble, Check, Failure, isRisky, Loading, More, Note, Ring, SignerWarnings, useLoad} from './ui';
import {ton} from './units';
import {canNote, send} from './wallet';

export type Status = 'pending' | 'done' | 'sent' | 'failed' | 'expired' | 'outdated';

export function statusOf(order: Order, multisig: Multisig, results: Map<string, boolean> | null): Status {
  if (order.sent) {
    const ok = results?.get(order.address.toRawString());
    return ok === undefined ? 'sent' : ok ? 'done' : 'failed';
  }
  if (order.expiresAt * 1000 < Date.now()) return 'expired';
  // The contract compares the signer list and refuses fewer signatures than it needs now.
  const same = order.signers.length === multisig.signers.length && order.signers.every((x, i) => x.equals(multisig.signers[i]));
  return same && order.threshold >= multisig.threshold ? 'pending' : 'outdated';
}

const color: Record<Status, string> = {pending: 'warn', done: 'good', sent: '', failed: 'bad', expired: '', outdated: ''};
export const Badge = ({status}: {status: Status}) => <span class={'badge ' + color[status]}>{t(('st_' + status) as Key)}</span>;

/** Vanity multisigs may count orders from a number of up to 77 digits. */
export const shortId = (seqno: bigint) => {
  const text = seqno.toString();
  return '#' + (text.length > 14 ? text.slice(0, 5) + '…' + text.slice(-5) : text);
};

export function OrderPage({multisig, seqno, me, waitingOrders, onChange}: {
  multisig: Address; seqno: bigint; me: Address | null; waitingOrders: number; onChange: () => void;
}) {
  const at = orderAddress(multisig, seqno);
  const load = useLoad(async () => {
    const [order, state] = await Promise.all([getOrder(multisig, at), getMultisig(multisig)]);
    if (!order) throw Error('noOrder');
    const actions = readOrder(order.body);
    const inside = addressesIn(actions);
    const [names, results] = await Promise.all([
      describe(...inside, !order.sent), // What was here an hour ago may have left with another order.
      order.sent ? getResults(multisig) : null, askForms(actions.flatMap(a => a.kind === 'ton' && !order.signers.some(x => x.equals(a.to)) ? [a.to] : [])),
    ]);
    saveNames(at, ...inside);
    return {order, state, names, results, fresh: true};
  }, [at.toRawString()], 20_000, () => {
    // Shown at once after a reload. Signing waits for the network.
    const state = savedMultisig(multisig), list = savedOrders(multisig);
    const order = list?.list.find(x => x.address.equals(at));
    if (!state || !order) return null;
    const names = savedNames(at);
    return readOrder(order.body).some(a => isRisky(a, multisig, names)) ? null : {order, state, names, results: list!.results, fresh: false};
  });
  const [step, setStep] = useState<'' | 'wallet' | 'network' | 'slow'>('');
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const [anyway, setAnyway] = useState(false);

  if (!load.data) return load.error ? <Failure text={load.error} retry={load.reload} /> : <Loading />;
  const {order, state, names, results, fresh} = load.data;
  const status = statusOf(order, state, results);
  const pending = status === 'pending';
  const actions = readOrder(order.body);
  const index = me ? order.signers.findIndex(x => x.equals(me)) : -1;
  const mine = index >= 0 && order.approvals[index];
  const last = order.approvalsNum + 1 >= order.threshold;
  const have = state.balance + order.balance;
  const missing = tonNeeded(actions) - have;
  const blocked = pending && last && missing > 0n;
  const left = tonLeft(have, actions);
  const risky = actions.some(a => isRisky(a, multisig, names));
  const params = actions.find(a => a.kind === 'params');
  // Signed earlier and watched until the last signature came.
  if (pending && mine) tookPart(order.address);
  const lacks = pending && fresh ? lacking(actions, multisig, names) : [];

  const [before, after] = t('approveNote', {n: ton(NOTE_VALUE), link: '{link}'}).split('{link}');

  const sign = async () => {
    setError('');
    setStep('wallet');
    try {
      await send(me!, order.address, APPROVE_VALUE, approveBody(index), undefined, multisig);
    } catch (e) {
      setError(errorText(e));
      return setStep('');
    }
    setStep('network');
    const ok = await untilTrue(async () => !!(await getOrder(multisig, at))?.approvals[index]);
    if (ok) tookPart(order.address);
    setStep(ok ? '' : 'slow');
    load.reload();
    onChange();
  };

  const people = <ul class="list signers">{order.signers.map((x, i) => {
        const on = order.approvals[i], text = t(on ? 'signed' : pending ? 'waitingSign' : 'notSigned');
        return <li key={i} class="item">
          <span class="grow"><Addr address={x} wallet edit />{i === index && <span class="badge me">{t('you')}</span>}</span>
          <span class={'state' + (on ? ' on' : pending ? ' wait' : '')} title={text}><span>{text}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d={on ? 'M7.5 12.5l3 3 6-6.5' : pending ? 'M12 7v5l3 2' : 'M8 12h8'} /></svg></span>
        </li>;
      })}</ul>;

  const need = Math.max(1, order.threshold - order.approvalsNum);
  const soon = order.expiresAt * 1000 - Date.now() < 48 * 3_600_000;

  // Wide screens: the state on the left, what is sent and the button on the right. Phones: one after another.
  return <div class="order-page">
    <div class="stack"><div class="card stack head"><div class="order-head"><Ring done={order.approvalsNum} total={order.threshold} size={76} waiting={pending}><b>{order.approvalsNum}/{order.threshold}</b></Ring>
      <div class="stack tight"><h1 title={'#' + seqno}>{t('order')} {shortId(seqno)}</h1>
        <div class="chips">{pending ? <span class="badge warn">{t('needMore', {n: need})}</span> : <Badge status={status} />}
          {pending && <span class={'small ' + (soon ? 'warn' : 'dim')} title={date(order.expiresAt)}>{t('expiresIn', {n: timeLeft(order.expiresAt)})}</span>}</div></div>
      {pending && <Share text={`${t('shareText')} ${shortId(seqno)}`} />}</div>
      {order.signers.length > 5 ? <More label={t('signers')}>{people}</More> : people}
    <More><dl>
      <div><dt>{t('expires')}</dt><dd>{date(order.expiresAt)}</dd></div>
      <div><dt>{t('orderAddress')}</dt><dd><Addr address={order.address} /></dd></div>
      {seqno.toString().length > 14 && <div><dt>{t('order')}</dt><dd class="addr">#{seqno.toString()}</dd></div>}
    </dl></More>
    </div>
    {load.error && !fresh && <Failure text={load.error} retry={load.reload} />}
    {status === 'failed' && <Note kind="bad">{t('failedText')}</Note>}
    {status === 'outdated' && <Note kind="warn">{t('outdatedText')}</Note>}
    {status === 'expired' && <Note>{t('expiredText')}</Note>}
    </div>

    <div class="stack">{lacks.length > 0 && <Lacking list={lacks} all={lacksAll(lacks, actions)} />}<div class="stack tight">
      <Actions actions={actions} multisig={state} names={names} pending={pending} tonLeft={left} /></div>
    {status === 'done' && <Thanks order={order.address} />}

    {pending && index >= 0 && !mine && params?.kind === 'params' && <SignerWarnings threshold={params.threshold} signers={params.signers}
      me={me} orders={Math.max(0, waitingOrders - 1)} checked={checked} onCheck={setChecked} />}
    {pending && (mine ? <Bubble key="signed" id={at + 'signed'} kind="good">{t('youSigned')}</Bubble>
      : index < 0 ? <Bubble key="connect" id={at + 'connect'}>{t('needSigner')}</Bubble>
      : step === 'network' ? <Note><div class="item"><div class="spin" style="margin:0" /><span>{t('waiting')}</span></div></Note>
      : <div class="card stack sign">
        {blocked ? <Note kind="bad">{t('shortFinal', {n: ton(missing + 10_000_000n, 2)})}</Note> : last && <div class="final"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z" /></svg><strong>{t('lastSignature')}</strong></div>}
        {risky && <Check checked={checked} onChange={setChecked}>{t('confirmUnknown')}</Check>}
        {lacks.length > 0 && <Check checked={anyway} onChange={setAnyway}>{t('lackSign')}</Check>}
        {step === 'slow' && <Note kind="warn">{t('waitLong')}</Note>}
        {error && <Note kind="bad">{error}</Note>}
        <button class="primary" onClick={sign} disabled={!fresh || step === 'wallet' || blocked || ((risky || !!params) && !checked) || (lacks.length > 0 && !anyway)}>
          {t(!fresh ? 'updating' : step === 'wallet' ? 'confirmInWallet' : 'approve')}</button>
        <More label={t('approveCost')}><p class="dim small">{t('approveMore')}{canNote() && <> {before}<a href={'#/' + friendly(multisig, false)}>{t('multisigWord')}</a>{after}</>}</p></More>
      </div>)}
    </div>
  </div>;
}
