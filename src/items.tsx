// Contents of an order on the screen. Ordinary transfers to one recipient share a card, so the recipient is read once.
// Anything unusual keeps a card of its own with its warnings.
import type {ComponentChildren} from 'preact';
import type {Address} from '@ton/core';
import type {Multisig, Names} from './api';
import {t} from './i18n';
import type {Action} from './multisig';
import {ActionView, Addr, Explorer, Field, Icon, isRisky, jettonAmount, More, Note, plain, Recipient, TonIcon} from './ui';
import {ton} from './units';

export interface Lack {name: string; /** Tokens: what the order needs and what is there */ need?: string; have?: string}
/** Tokens and NFTs that the order sends but the multisig does not hold now. Their transfers would fail and still cost fees. */
export function lacking(actions: Action[], multisig: Address, names: Names): Lack[] {
  const list: Lack[] = [], need = new Map<string, bigint>(), seen = new Set<string>();
  for (const a of actions) {
    if (a.kind === 'jetton') need.set(a.wallet.toRawString(), (need.get(a.wallet.toRawString()) ?? 0n) + a.amount);
    if (a.kind !== 'nft' || seen.has(a.item.toRawString())) continue;
    seen.add(a.item.toRawString());
    const nft = names.nfts.get(a.item.toRawString());
    if (nft && !nft.owner?.equals(multisig)) list.push({name: nft.name});
  }
  // Several transfers of one token are counted together.
  for (const [wallet, sum] of need) {
    const jetton = names.jettons.get(wallet);
    if (jetton?.owner.equals(multisig) && jetton.balance < sum) list.push({name: jetton.symbol, need: jettonAmount(jetton, sum), have: jettonAmount(jetton)});
  }
  return list;
}

/** True when every transfer of the order lacks its token or NFT. */
export const lacksAll = (list: Lack[], actions: Action[]) => actions.every(a => a.kind === 'nft' || a.kind === 'jetton')
  && list.length === new Set(actions.map(a => a.kind === 'nft' ? a.item.toRawString() : a.kind === 'jetton' ? a.wallet.toRawString() : '')).size;

export const Lacking = ({list, all}: {list: Lack[]; /** Nothing else is in the order */ all: boolean}) => <Note kind="bad"><strong>{t('lackTitle')}</strong>
  <ul class="lack">{list.map((x, i) => <li key={i}>{x.need ? t('lackToken', {need: x.need, have: x.have!}) : x.name}</li>)}</ul>
  <span>{t(all ? 'lackAll' : 'lackSome')}</span></Note>;

type Simple = Exclude<Action, {kind: 'params' | 'unknown'}>;

/** null: the action needs its own card. Actions with the same text can share one. */
export function groupKey(a: Action, multisig: Address, names: Names, pending: boolean): string | null {
  if (a.kind === 'params' || a.kind === 'unknown' || a.comment === null || isRisky(a, multisig, names)) return null;
  let change = '';
  if (a.kind !== 'ton') {
    const jetton = a.kind === 'jetton' ? names.jettons.get(a.wallet.toRawString()) : undefined;
    const nft = a.kind === 'nft' ? names.nfts.get(a.item.toRawString()) : undefined;
    if (jetton?.scam || nft?.scam || a.gas > 500_000_000n || a.forward > 1_000_000n) return null;
    if (pending && nft && !nft.owner?.equals(multisig)) return null;
    if (pending && a.kind === 'jetton' && jetton && jetton.balance < a.amount) return null;
    if (a.change && !a.change.equals(multisig)) {
      if (!a.change.equals(a.to)) return null;
      change = 'to';
    }
  }
  return JSON.stringify([a.to.toRawString(), a.comment, !!a.optional, a.kind === 'ton' ? 'any' : change]);
}

/** Groups in the order of their first action. TON joins the group of the same recipient whatever happens to the change. */
export function groupActions(actions: Action[], multisig: Address, names: Names, pending: boolean): Action[][] {
  const groups: {key: string | null; list: Action[]}[] = [];
  const same = (a: string, b: string) => {
    const x = JSON.parse(a), y = JSON.parse(b);
    return x[0] === y[0] && x[1] === y[1] && x[2] === y[2] && (x[3] === y[3] || x[3] === 'any' || y[3] === 'any');
  };
  for (const a of actions) {
    const key = groupKey(a, multisig, names, pending);
    const group = key === null ? undefined : groups.find(g => g.key !== null && same(g.key, key));
    if (!group) groups.push({key, list: [a]});
    else {
      group.list.push(a);
      if (JSON.parse(group.key!)[3] === 'any') group.key = key;
    }
  }
  return groups.map(g => g.list);
}

function Group({list, multisig, names, pending, tonLeft, open, alone}: Props & {list: Simple[]; alone: boolean}) {
  const first = list[0], onlyNft = list.every(a => a.kind === 'nft');
  const gas = list.reduce((sum, a) => a.kind === 'ton' ? sum : sum + a.gas, 0n);
  const changeToo = list.some(a => a.kind !== 'ton' && a.change && !a.change.equals(multisig.address));
  const row = (a: Simple, i: number) => {
    let icon: ComponentChildren, name: ComponentChildren, side = '', under = '', at: Address | null = null;
    // Before a new order is signed all addresses are written out. Later the page of the NFT has them.
    const brief = a.kind === 'nft' && !open;
    if (a.kind === 'ton') {
      icon = <TonIcon />;
      name = t(a.amount === null ? 'allBalance' : 'a_ton');
      side = a.amount !== null ? ton(a.amount) + ' TON' : pending ? '≈ ' + ton(tonLeft, 4) + ' TON' : '';
    } else if (a.kind === 'jetton') {
      const jetton = names.jettons.get(a.wallet.toRawString())!;
      icon = <Icon src={jetton.image} name={jetton.symbol} />;
      name = jetton.name || jetton.symbol;
      side = jettonAmount(jetton, a.amount);
      at = jetton.master;
    } else {
      const nft = names.nfts.get(a.item.toRawString())!;
      icon = <Icon src={nft.image} name={nft.name} square />;
      name = open ? nft.name : <a href={`#/${multisig.address}/nft/${a.item}`}>{nft.name}</a>;
      if (brief) under = nft.collection;
      else side = nft.collection;
      at = a.item;
    }
    return <li class="thing"><span class="pic">{icon}{list.length > 1 && <b class="num">{i + 1}</b>}</span><div class="grow">
      <div class="row"><strong class="cut">{name}</strong><span class={a.kind === 'nft' ? 'side dim small' : 'side sum'}>{side}</span></div>
      {at && !brief && <Addr address={at} />}{brief && <span class="dim small cut">{under}</span>}</div>
      {brief && at && <Explorer text={at.toString()} />}</li>;
  };
  const comment = first.comment && <Field name={t('commentLabel')}><span class="said">{plain(first.comment)}</span></Field>;
  const rest = <>{comment}{gas > 0n && <Field name={t('gas')}>{ton(gas)} TON</Field>}
    {changeToo && <Field name={t('gasTo')}>{t('sameRecipient')}</Field>}</>;
  return <div class="action stack group">
    <div><h3>{onlyNft ? t('a_nft') + (list.length > 1 ? ` × ${list.length}` : '') : t('sendItems', {n: list.length})}</h3></div>
    <dl><Recipient address={first.to!} wallet={list.every(a => a.kind !== 'ton' || !a.bounce)} multisig={multisig} /></dl>
    <ol class="list things">{list.map(row)}</ol>
    {open ? <dl>{rest}</dl> : (first.comment || gas > 0n) && <More><dl>{rest}</dl></More>}
    {first.optional && !alone && <div class="dim small">{t('optional')}</div>}
  </div>;
}

interface Props {multisig: Multisig; names: Names; pending: boolean; tonLeft: bigint; /** Everything is unfolded before signing a new order. */ open?: boolean}

export function Actions({actions, ...props}: Props & {actions: Action[]}) {
  return <>{groupActions(actions, props.multisig.address, props.names, props.pending).map((list, i) =>
    list.length > 1 || (list[0].kind === 'nft' && groupKey(list[0], props.multisig.address, props.names, props.pending) !== null)
      ? <Group key={i} {...props} alone={actions.length === 1} list={list as Simple[]} />
      : <ActionView key={i} {...props} alone={actions.length === 1} action={list[0]} />)}</>;
}
