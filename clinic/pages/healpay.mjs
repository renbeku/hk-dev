// HealPay: всё о HealKoin. Раздел есть у всех сотрудников, прав не требует. Своих монет у медцентра нет.
import { draw, get, html, loading } from '../core.mjs';
import { center, tr } from '../i18n.mjs';

export default async function (el, { alive }) {
  draw(el, loading);
  const { coins } = await get('/public/config');
  if (!alive()) return;
  draw(el, html`<h1>HealPay</h1>
    ${!coins && html`<section class="card"><h2>HealKoin ещё не запущен</h2><p>Монеты пока не начисляются.</p></section>`}
    <section class="card"><h2>Что такое HealKoin</h2><p>Это бонусные монеты HealKap. Их нельзя купить, передать другому или вывести деньгами.</p></section>
    <section class="card"><h2>Как получить монеты</h2><p>${center ? tr('Монеты получают пациенты и врачи. Медцентрам они пока не начисляются.') : tr('Учреждениям монеты пока не начисляются.')}</p></section>
    <section class="card"><h2>На что потратить</h2><p>Пока не на что: варианты ещё обсуждаются.</p></section>`);
}
