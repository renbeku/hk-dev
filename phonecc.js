/* HealKap: коды стран для номера телефона — одна таблица для приложения и панели (в admin/ файл копирует build.py).
   Номер хранится в международном виде: «+», код страны и номер без нуля в начале (+37477123456).
   Та же таблица есть на сервере (server/src/lib.js, PHONE_CC) — тест проверяет, что они совпадают.
   Строка таблицы: [код страны ISO, телефонный код, сколько цифр в номере без кода: от, до]. */
(function () {
  'use strict';
  const LIST = [
    ['AM', '374', 8, 8], ['RU', '7', 10, 10], ['KZ', '7', 10, 10], ['GE', '995', 9, 9], ['BY', '375', 9, 9], ['UA', '380', 9, 9],
    ['AZ', '994', 9, 9], ['UZ', '998', 9, 9], ['KG', '996', 9, 9], ['TJ', '992', 9, 9], ['TM', '993', 8, 8], ['MD', '373', 8, 8],
    ['US', '1', 10, 10], ['CA', '1', 10, 10], ['GB', '44', 10, 10], ['DE', '49', 7, 12], ['FR', '33', 9, 9], ['IT', '39', 8, 11],
    ['ES', '34', 9, 9], ['PT', '351', 9, 9], ['NL', '31', 9, 9], ['BE', '32', 8, 9], ['CH', '41', 9, 9], ['AT', '43', 7, 12],
    ['PL', '48', 9, 9], ['CZ', '420', 9, 9], ['GR', '30', 10, 10], ['CY', '357', 8, 8], ['BG', '359', 8, 9], ['RO', '40', 9, 9],
    ['RS', '381', 8, 9], ['AL', '355', 8, 9], ['LV', '371', 8, 8], ['LT', '370', 8, 8], ['EE', '372', 7, 8], ['SE', '46', 7, 9],
    ['NO', '47', 8, 8], ['FI', '358', 6, 10], ['DK', '45', 8, 8], ['IE', '353', 7, 9], ['TR', '90', 10, 10], ['IR', '98', 10, 10],
    ['IL', '972', 8, 9], ['LB', '961', 7, 8], ['SY', '963', 9, 9], ['IQ', '964', 10, 10], ['AE', '971', 8, 9], ['SA', '966', 9, 9],
    ['EG', '20', 10, 10], ['IN', '91', 10, 10], ['CN', '86', 11, 11], ['AR', '54', 10, 11], ['BR', '55', 10, 11], ['AU', '61', 9, 9],
    ['ZA', '27', 9, 9]
  ];
  const BY = {}; LIST.forEach(r => { BY[r[0]] = r; });
  const lang = () => window.HK_LANG || document.documentElement.lang || 'ru';
  let dn = null, dnLang = '';
  const name = iso => {
    try { if (!dn || dnLang !== lang()) { dn = new Intl.DisplayNames([lang(), 'ru'], { type: 'region' }); dnLang = lang(); } return dn.of(iso) || iso; } catch (_) { return iso; }
  };
  const flag = iso => String.fromCodePoint(...[...iso].map(c => 0x1F1A5 + c.charCodeAt(0)));
  const label = iso => `${flag(iso)} ${name(iso)} +${BY[iso][1]}`;
  // Страна по номеру в международном виде: самый длинный подходящий код (у +7 и +1 — первая страна в таблице).
  const split = e164 => {
    const d = String(e164 || '').replace(/\D/g, ''); let best = null;
    for (const r of LIST) if (d.startsWith(r[1]) && (!best || r[1].length > best[1].length)) best = r;
    if (!best) return null;
    const nat = d.slice(best[1].length);
    return { iso: best[1] === '7' && /^[67]/.test(nat) ? 'KZ' : best[0], cc: best[1], nat };   // +7 6…/7… — Казахстан
  };
  const group = n => n.length === 10 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8)}` : n.length <= 4 ? n : n.length <= 7 ? n.slice(0, n.length - 4) + ' ' + n.slice(-4) : n.slice(0, n.length - 6) + ' ' + n.slice(-6, -3) + ' ' + n.slice(-3);
  const pretty = e164 => { const s = split(e164); return s ? `+${s.cc} ${group(s.nat)}` : String(e164 || ''); };
  /* Прочитать номер из формы. raw — как ввёл человек; iso — выбранная страна.
     Номер, начатый с «+», читается целиком (страна по коду); иначе к нему добавляется код выбранной страны.
     Возвращает { value: '+37477123456' } или { error: 'empty' | 'bad' }. */
  const read = (iso, raw) => {
    const s = String(raw || '').trim(); let d = s.replace(/\D/g, '');
    if (!d) return { error: 'empty' };
    let r;
    if (s.startsWith('+') || s.startsWith('00')) { if (s.startsWith('00')) d = d.slice(2); const sp = split(d); if (!sp) return { error: 'bad' }; r = BY[sp.iso]; d = sp.nat; }
    else { r = BY[iso] || BY.AM; if (d.length > r[3] && d.startsWith(r[1])) d = d.slice(r[1].length); }
    if (r[1] === '7' && d.length === 11 && d[0] === '8') d = d.slice(1);   // 8 916 … — как набирают в России и Казахстане
    if (r[1] === '375' && d.length === r[3] + 2 && d.startsWith('80')) d = d.slice(2);   // 8 029 … — в Беларуси
    if (d.length > r[2] && d.startsWith('0')) d = d.replace(/^0+/, '');   // местный ноль в начале (077…, 07…)
    if (d.length < r[2] || d.length > r[3]) return { error: 'bad' };
    return { value: '+' + r[1] + d };
  };
  const hint = iso => { const r = BY[iso] || BY.AM; return r[0] === 'AM' ? 'XX XXX XXX' : 'X'.repeat(r[2]).replace(/(X{3})(?=X)/g, '$1 ').trim(); };
  window.HK_PHONE = { LIST, BY, name, flag, label, split, pretty, read, hint };
})();
