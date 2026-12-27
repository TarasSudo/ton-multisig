import {copyText} from './clipboard';
import {useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {describe, getMultisig, getOrder, getResults, type Multisig, type Order} from './api';
import {date, errorText, t, type Key} from './i18n';
import {approveBody, APPROVE_VALUE, orderAddress, readOrder, tonNeeded} from './multisig';
import {addressesIn, untilTrue} from './review';
import {ActionView, Addr, Check, Failure, isRisky, Loading, Note, Ring, SignerWarnings, useLoad} from './ui';
import {ton} from './units';
import {send} from './wallet';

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
    const order = await getOrder(multisig, at);
    if (!order) throw Error('noOrder');
    const [state, names, results] = [
      await getMultisig(multisig), await describe(...addressesIn(readOrder(order.body))),
      order.sent ? await getResults(multisig) : null,
    ];
    return {order, state, names, results};
  }, [at.toRawString()], 20_000);
  const [step, setStep] = useState<'' | 'wallet' | 'network' | 'slow'>('');
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!load.data) return load.error ? <Failure text={load.error} retry={load.reload} /> : <Loading />;
  const {order, state, names, results} = load.data;
  const status = statusOf(order, state, results);
  const pending = status === 'pending';
  const actions = readOrder(order.body);
  const index = me ? order.signers.findIndex(x => x.equals(me)) : -1;
  const mine = index >= 0 && order.approvals[index];
  const last = order.approvalsNum + 1 >= order.threshold;
  const have = state.balance + order.balance;
  const missing = tonNeeded(actions) - have;
  const blocked = pending && last && missing > 0n;
  const left = have - tonNeeded(actions);
  const risky = actions.some(a => isRisky(a, multisig, names));
  const params = actions.find(a => a.kind === 'params');

  const share = async () => {
    await copyText(location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const sign = async () => {
    setError('');
    setStep('wallet');
    try {
      await send(me!, order.address, APPROVE_VALUE, approveBody(index));
    } catch (e) {
      setError(errorText(e));
      return setStep('');
    }
    setStep('network');
    const ok = await untilTrue(async () => !!(await getOrder(multisig, at))?.approvals[index]);
    setStep(ok ? '' : 'slow');
    load.reload();
    onChange();
  };

  return <div class="stack">
    <div class="order-head"><Ring done={order.approvalsNum} total={order.threshold} size={92}><b>{order.approvalsNum}/{order.threshold}</b></Ring>
      <div class="stack tight"><h1 title={'#' + seqno}>{t('order')} {shortId(seqno)}</h1>
        <div class="chips"><Badge status={status} />{pending && <button class="chip" onClick={share}>{t(copied ? 'copied' : 'share')}</button>}</div></div></div>
    {status === 'failed' && <Note kind="bad">{t('failedText')}</Note>}
    {status === 'outdated' && <Note kind="warn">{t('outdatedText')}</Note>}
    {status === 'expired' && <Note>{t('expiredText')}</Note>}

    <div class="stack tight"><h3>{t('contents')}</h3>
      {actions.map((a, i) => <ActionView key={i} alone={actions.length === 1} action={a} multisig={state} names={names} pending={pending} tonLeft={left > 0n ? left : 0n} />)}</div>

    <div class="card stack">
      <h3>{t('signedCount', {n: order.approvalsNum, m: order.threshold})}</h3>
      <ul class="list">{order.signers.map((x, i) => <li key={i} class="item">
        <span class={'mark' + (order.approvals[i] ? ' on' : '')} role="img" aria-label={t(order.approvals[i] ? 'signed' : 'notSigned')}
          title={t(order.approvals[i] ? 'signed' : 'notSigned')}>{order.approvals[i] ? '✓' : '·'}</span>
        <span class="grow"><Addr address={x} wallet />{i === index && <span class="badge good">{t('you')}</span>}</span>
      </li>)}</ul>
    </div>

    {pending && index >= 0 && !mine && params?.kind === 'params' && <SignerWarnings threshold={params.threshold} signers={params.signers}
      me={me} orders={Math.max(0, waitingOrders - 1)} checked={checked} onCheck={setChecked} />}
    {pending && (mine ? <Note kind="good">{t('youSigned')}</Note>
      : index < 0 ? <Note>{t('needSigner')}</Note>
      : step === 'network' ? <Note><div class="item"><div class="spin" style="margin:0" /><span>{t('waiting')}</span></div></Note>
      : <div class="card stack">
        {blocked ? <Note kind="bad">{t('shortFinal', {n: ton(missing + 10_000_000n, 2)})}</Note> : last && <p>{t('lastSignature')}</p>}
        {risky && <Check checked={checked} onChange={setChecked}>{t('confirmUnknown')}</Check>}
        {step === 'slow' && <Note kind="warn">{t('waitLong')}</Note>}
        {error && <Note kind="bad">{error}</Note>}
        <button class="primary" onClick={sign} disabled={step === 'wallet' || blocked || ((risky || !!params) && !checked)}>
          {t(step === 'wallet' ? 'confirmInWallet' : 'approve')}</button>
        <p class="dim small">{t('approveCost')}</p>
      </div>)}

    <div class="card"><dl>
      <div><dt>{t('expires')}</dt><dd>{date(order.expiresAt)}</dd></div>
      <div><dt>{t('orderAddress')}</dt><dd><Addr address={order.address} /></dd></div>
      {seqno.toString().length > 14 && <div><dt>{t('order')}</dt><dd class="addr">#{seqno.toString()}</dd></div>}
    </dl></div>
  </div>;
}
