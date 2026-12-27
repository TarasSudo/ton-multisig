import {getLang} from './i18n';
import {Ring} from './ui';

type Text = [en: string, uk: string];
const CREATE = '#/create';

const steps: {title: Text; text: Text; link?: {url: string; text: Text}}[] = [
  {title: ['Create the multisig', 'Створіть мультисиг'],
    text: ['Collect the ordinary TON addresses of all signers and decide how many must agree. 2 of 3 suits most people: one lost wallet does not lock the funds. You can also pick up to 6 last characters of the address.',
      'Зберіть звичайні адреси TON усіх підписантів і вирішіть, скільки з них мають погодитися. Більшості підходить 2 з 3: якщо один гаманець загублено, кошти не заблокуються. Можна вибрати й до 6 останніх символів адреси.'],
    link: {url: CREATE, text: ['Go to creation', 'Перейти до створення']}},
  {title: ['Connect your wallet', 'Підключіть гаманець'],
    text: ['Press “Connect wallet” and choose Keeper (Tonkeeper) or My Wallet (MyTonWallet) under “View all wallets”. Multisigs that list your wallet appear on the first page under “Not approved”. Approve the ones you know.',
      'Натисніть «Підключити гаманець» і виберіть Keeper (Tonkeeper) або My Wallet (MyTonWallet) у розділі «View all wallets». Мультисиги, куди вписано ваш гаманець, зʼявляться на головній у «Не затверджені». Затвердьте ті, які знаєте.']},
  {title: ['Top it up', 'Поповніть його'],
    text: ['Send TON, tokens or NFTs to the multisig address as to any wallet. Start with a small amount and try to withdraw it before sending more.',
      'Надсилайте TON, жетони чи NFT на адресу мультисига, як на звичайний гаманець. Почніть з малої суми й спробуйте її вивести, перш ніж надсилати більше.']},
  {title: ['Create an order', 'Створіть заявку'],
    text: ['Press “New order”, choose what to send and to whom. Check the amount and the whole address, then confirm in your wallet. Your signature is counted at once.',
      'Натисніть «Нова заявка», виберіть, що й кому надіслати. Перевірте суму й усю адресу, потім підтвердьте у гаманці. Ваш підпис зарахується одразу.']},
  {title: ['Collect signatures', 'Зберіть підписи'],
    text: ['Send the link to the order to the other signers. Each connects their own wallet, checks the contents and presses “Sign the order”.',
      'Надішліть посилання на заявку іншим підписантам. Кожен підключає свій гаманець, перевіряє вміст і натискає «Підписати заявку».']},
  {title: ['It runs by itself', 'Далі все станеться саме'],
    text: ['The last needed signature runs the order right away. The status changes to “Executed”.',
      'Останній потрібний підпис одразу виконує заявку. Статус зміниться на «Виконано».']},
];

const costs: {what: Text; sum: string; text: Text}[] = [
  {what: ['New order', 'Нова заявка'], sum: '0.2 TON',
    text: ['From your wallet. After the order runs, about 0.198 stays on the multisig.', 'З вашого гаманця. Після виконання приблизно 0.198 лишається на мультисигу.']},
  {what: ['Signature', 'Підпис'], sum: '0.1 TON',
    text: ['From the signer’s wallet. Almost all of it returns.', 'З гаманця підписанта. Майже все повертається.']},
  {what: ['Each token', 'Кожен жетон'], sum: '0.1 TON', text: ['From the multisig. The change returns.', 'З мультисига. Решта повертається.']},
  {what: ['Each NFT', 'Кожен NFT'], sum: '0.05 TON', text: ['From the multisig. The change returns.', 'З мультисига. Решта повертається.']},
];

const rules: Text[] = [
  ['Keep the signers’ wallets on different devices or with different people.', 'Тримайте гаманці підписантів на різних пристроях або в різних людей.'],
  ['Compare the whole address, not only the first and last letters.', 'Звіряйте всю адресу, а не лише перші й останні літери.'],
  ['Do not sign an order marked “Unknown action” unless you know exactly what it is.', 'Не підписуйте заявку з позначкою «Невідома дія», якщо точно не знаєте, що це.'],
  ['Nobody needs your seed phrase to use a multisig. Never type it on any site.', 'Для мультисига ваша seed-фраза нікому не потрібна. Ніколи не вводьте її на жодному сайті.'],
];

const questions: {q: Text; a: Text}[] = [
  {q: ['Can I cancel an order?', 'Чи можна скасувати заявку?'],
    a: ['No, but it does nothing without enough signatures. It expires after 30 days.', 'Ні, але без потрібних підписів вона нічого не робить. Через 30 днів вона прострочиться.']},
  {q: ['What happens to the 0.2 TON of an order nobody signed?', 'Що буде з 0.2 TON заявки, яку ніхто не підписав?'],
    a: ['They stay inside the order contract. This site offers signing only until the order expires, so do not create orders you do not need.',
      'Вони лишаються в контракті заявки. Сайт дає підписувати лише до кінця строку, тож не створюйте зайвих заявок.']},
  {q: ['One signer lost their wallet. What now?', 'Один підписант втратив гаманець. Що робити?'],
    a: ['If enough signers remain, open “Signers” → “Change signers or threshold” and replace the lost address. If fewer remain than the threshold, the funds cannot be moved.',
      'Якщо підписантів лишилося достатньо, відкрийте «Підписанти» → «Змінити підписантів чи поріг» і замініть втрачену адресу. Якщо їх менше за поріг, кошти вивести неможливо.']},
  {q: ['Why did an order fail?', 'Чому заявка не виконалася?'],
    a: ['Usually the multisig had too little TON for the transfer and fees. Nothing was sent. Top it up and create a new order.',
      'Найчастіше на мультисигу замало TON для переказу й комісій. Нічого не надіслано. Поповніть його і створіть нову заявку.']},
  {q: ['Where does this site work and what does it store?', 'Де працює цей сайт і що він зберігає?'],
    a: ['Entirely in your browser, there is no server of its own. It reads public data from toncenter.com and keeps copies in this browser to open faster.',
      'Повністю у вашому браузері, власного сервера немає. Він читає публічні дані з toncenter.com і зберігає копії в цьому браузері, щоб відкриватися швидше.']},
  {q: ['What if this site disappears?', 'А якщо цей сайт зникне?'],
    a: ['The multisig lives in the TON network, not here. The official multisig.ton.org works with the same contract.',
      'Мультисиг живе в мережі TON, а не тут. З тим самим контрактом працює офіційний multisig.ton.org.']},
];

/** Site names inside a text become links. */
const linked = (text: string) => text.split(/((?:[a-z0-9-]+\.)+(?:org|com))/).map((x, i) => i % 2
  ? <a key={i} href={'https://' + x} target="_blank" rel="noopener noreferrer">{x}</a> : x);

export function Guide() {
  const p = (text: Text) => text[getLang() === 'uk' ? 1 : 0];
  return <div class="stack guide">
    <div class="stack tight"><h1>{p(['How to use a multisig', 'Як користуватися мультисигом'])}</h1>
      <p class="dim">{p(['A multisig is a wallet that obeys several people or devices. Money moves only when enough of them sign the same order.',
        'Мультисиг — це гаманець, яким керують кілька людей або пристроїв. Кошти рухаються, лише коли достатньо з них підпише ту саму заявку.'])}</p></div>
    <ol class="steps">{steps.map((x, i) => <li key={i}><Ring done={i + 1} total={steps.length} size={52}><b>{i + 1}</b></Ring>
      <div><h2>{p(x.title)}</h2><p>{p(x.text)}</p>
        {x.link && <a href={x.link.url}>{p(x.link.text)} →</a>}</div></li>)}</ol>
    <section class="card stack"><h2>{p(['What it costs', 'Скільки це коштує'])}</h2>
      <ul class="list">{costs.map(x => <li key={x.what[0]} class="item"><span class="grow"><strong>{p(x.what)}</strong>
        <span class="dim small">{p(x.text)}</span></span><b class="sum">{x.sum}</b></li>)}</ul></section>
    <section class="card stack"><h2>{p(['Stay safe', 'Бережіть кошти'])}</h2>
      <ul class="rules">{rules.map(x => <li key={x[0]}>{p(x)}</li>)}</ul></section>
    <section class="card"><h2>{p(['Questions', 'Запитання'])}</h2>
      {questions.map(x => <details key={x.q[0]}><summary>{p(x.q)}</summary><p>{linked(p(x.a))}</p></details>)}</section>
  </div>;
}
