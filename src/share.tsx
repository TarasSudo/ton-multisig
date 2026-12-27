// Sends the link of an order to the other signers.
import {useState} from 'preact/hooks';
import {copyText} from './clipboard';
import {t} from './i18n';
import {useMenu} from './ui';

const touch = () => matchMedia('(pointer: coarse)').matches;

export function Share({text}: {text: string}) {
  const {open, setOpen, box} = useMenu<HTMLSpanElement>();
  const [copied, setCopied] = useState(false);
  const press = async () => {
    // A phone has its own list of apps. It exists only on https.
    if (!open && touch() && typeof navigator.share === 'function') {
      try { return await navigator.share({title: text, url: location.href}); } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    setCopied(false);
    setOpen(!open);
  };
  const copy = async () => {
    await copyText(location.href);
    setCopied(true);
    setTimeout(() => setOpen(false), 1100);
  };
  const telegram = 'https://t.me/share/url?' + new URLSearchParams({url: location.href, text});
  return <span class="share" ref={box}>
    <button class="find" onClick={press} aria-expanded={open} aria-label={t('share')} title={t('share')}>
      <svg viewBox="0 0 24 24"><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg></button>
    {open && <span class="menu">
      <a href={telegram} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
        <svg viewBox="0 0 24 24"><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg>Telegram</a>
      <button onClick={copy}><svg viewBox="0 0 24 24">{copied ? <path d="M5 12.5l4.5 4.5L19 7.5" />
        : <path d="M9 9h11v11H9zM5 15H4V4h11v1" />}</svg><span role="status">{t(copied ? 'copied' : 'copyLink')}</span></button>
    </span>}
  </span>;
}
