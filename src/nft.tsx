// One NFT of the multisig: what it is, who sent it where, and the way to send it on.
import {useEffect, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {describe, getNftHistory, getTelegramName, telegramName, type About, type Move} from './api';
import {getLang, t, type Key} from './i18n';
import {Addr, CopyAddress, Explorer, Failure, Field, Icon, Loading, More, Note, useLoad} from './ui';

interface Owner {address: Address; time: number | null; comment: string}

/** Every transfer names two addresses, but the sender is the owner before it. So each owner is listed once. */
export function ownersOf(moves: Move[]): Owner[] {
  return moves.flatMap((x, i) => {
    const older = moves[i + 1];
    const owner = {address: x.to, time: x.time, comment: x.comment};
    // The oldest known transfer, or a gap in the data: the sender gets a line of its own.
    return older?.to.equals(x.from) ? [owner] : [owner, {address: x.from, time: null, comment: ''}];
  });
}

const FEW = 5;

/** Days, as people count them: by the calendar, not by 24 hours. */
export function daysAgo(time: number, now = new Date()): number {
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86_400_000;
  return Math.max(0, day(now) - day(new Date(time * 1000)));
}

/** A Telegram name leads to the profile, another domain is only shown. */
function Name({address, info}: {address: Address; info: About}) {
  const known = telegramName(info.domain);
  const [found, setFound] = useState('');
  useEffect(() => {
    let alive = true;
    if (info.kind === 'telegram' && !known) void getTelegramName(address).then(x => { if (alive) setFound(x); });
    return () => { alive = false; };
  }, [address.toRawString()]);
  const name = known || found;
  return name ? <a class="badge name" href={'https://t.me/' + name} target="_blank" rel="noopener noreferrer">@{name}</a>
    : info.domain ? <span class="badge name">{info.domain}</span> : null;
}

/** The words instead of the address: a press copies it, the globe opens it. */
const ThisMultisig = ({address}: {address: Address}) => <span class="addr-line">
  <CopyAddress text={address.toString()}><strong>{t('thisMultisig')}</strong></CopyAddress><Explorer text={address.toString()} /></span>;

function Owners({moves, about, multisig, me}: {moves: Move[]; about: Map<string, About>; multisig: Address; me: Address | null}) {
  const [all, setAll] = useState(false);
  const owners = ownersOf(moves), locale = getLang() === 'uk' ? 'uk-UA' : 'en-GB';
  const date = (time: number) => new Date(time * 1000).toLocaleString(locale, {dateStyle: 'medium', timeStyle: 'short'});
  const ago = new Intl.RelativeTimeFormat(locale, {numeric: 'auto'});
  return <><ol class="owners">{owners.slice(0, all ? undefined : FEW).map((x, i, shown) => {
    const here = x.address.equals(multisig), info = here ? undefined : about.get(x.address.toRawString());
    return <li key={i} class={i ? '' : 'now'}><div class="body">
      <div class="owner">{here ? <ThisMultisig address={multisig} /> : <Addr address={x.address} wallet />}
        <span class="tags">{me?.equals(x.address) && <span class="badge me">{t('you')}</span>}
        {info?.kind && <span class={'badge kind ' + info.kind}>{t(('k_' + info.kind) as Key)}</span>}
        {!i && <span class="badge good">{t('ownerNow')}</span>}</span></div>
      <div class="row small dim"><span class="when">{x.time !== null && <span>{date(x.time)}</span>}{info && <Name address={x.address} info={info} />}</span>
        {x.time !== null && <span class="ago">{ago.format(-daysAgo(x.time), 'day')}</span>}</div>
      {x.comment && <div class="small said">{x.comment}</div>}</div>
      {i < shown.length - 1 && <svg class="up" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 7l4-4 4 4" /></svg>}
    </li>;
  })}</ol>
    {owners.length > FEW && <button class="plain small" onClick={() => setAll(!all)}>{t(all ? 'showLess' : 'showAll', {n: owners.length})}</button>}</>;
}

export function NftPage({multisig, item, me, onSend}: {multisig: Address; item: Address; me: Address | null; onSend: () => void}) {
  const raw = item.toRawString();
  const nft = useLoad(async () => (await describe([], [item], true)).nfts.get(raw) ?? null, [raw]);
  const history = useLoad(() => getNftHistory(item), [raw]);
  const owned = !!nft.data?.owner?.equals(multisig);
  return <div class="stack">
    {nft.error ? <Failure text={nft.error} retry={nft.reload} /> : nft.loading ? <Loading /> : !nft.data ? <Note kind="warn">{t('noNft')}</Note>
      : <div class="card stack nft-page"><div class="about">
        <Icon src={nft.data.image} name={nft.data.name} square />
        <div class="title"><h2>{nft.data.name}</h2><span class="dim">{nft.data.collection}</span></div>
        <div class="side">
          {nft.data.owner && <div class="owned"><span class="dim small">{t('ownerLabel')}</span>
            {owned ? <ThisMultisig address={multisig} /> : <><Addr address={nft.data.owner} /><span class="badge warn">{t('nftGone')}</span></>}</div>}
          {nft.data.scam && <Note kind="bad">{t('fakeNft')}</Note>}
          {owned && <button class="primary" onClick={onSend}>{t(nft.data.gift ? 'sendGift' : 'sendNft')} →</button>}
          <More><dl>
            <Field name={t(nft.data.gift ? 'giftAddress' : 'nftAddress')}><Addr address={item} /></Field>
            {nft.data.collectionAddress && <Field name={t('collectionAddress')}><Addr address={nft.data.collectionAddress} /></Field>}
          </dl></More></div></div></div>}
    <div class="card stack"><h2>{t('owners')}</h2>
      {history.error ? <Failure text={history.error} retry={history.reload} /> : !history.data ? <Loading />
        : !history.data.moves.length ? <p class="dim">{t('noHistory')}</p>
          : <Owners moves={history.data.moves} about={history.data.about} multisig={multisig} me={me} />}
    </div>
  </div>;
}
