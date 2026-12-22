/* Собрано build.py из i18n.js — не править.
   HealKap — локализация интерфейса по языку системы устройства.
   Переводится только интерфейс; пользовательский контент (посты, сообщения, отзывы, имена) остаётся как есть. */
(function () {
  'use strict';
  const LANGS = ["af","ar","az","be","bg","cs","de","el","en","es","fr","he","hy","it","ka","kk","nl","pl","pt","ro","sq","sr","tr","uk","uz"];
  const sys = ((navigator.languages && navigator.languages[0]) || navigator.language || 'ru').toLowerCase().split('-')[0];
  let saved = null; try { saved = localStorage.getItem('hk_lang'); } catch (_) {}
  const okSaved = saved === 'ru' || (saved && LANGS.includes(saved));
  window.HK_AUTO_EN = false;
  /* язык: выбор пользователя (кнопка на экране входа или в настройках), иначе язык системы телефона; неизвестный — English */
  const pick = okSaved ? saved : sys;
  const LANG = pick === 'ru' ? 'ru' : (LANGS.includes(pick) ? pick : 'en');
  window.HK_LANG = LANG;
  document.documentElement.lang = LANG;
  if (LANG === 'ru') return;
  // Словарь языка грузится следующим скриптом (до app.js) и вызывает эту функцию.
  window.__hkI18n = function (KEYS, T) {
  delete window.__hkI18n;
  const IDX = new Map(KEYS.map((k, i) => [k, i]));
  const LOC = LANG;
  const esc = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const fill = (i, args) => T[i].replace(/\{(\d)\}/g, (_, n) => args[n - 1] ?? '');
  /* шаблоны с {1},{2} */
  const PAT = [];
  KEYS.forEach((k, i) => {
    if (!/\{\d\}/.test(k)) return;
    const re = new RegExp('^' + esc(k).replace(/\\?\{(\d)\\?\}/g, '(.+?)').replace(/\{(\d)\}/g, '(.+?)') + '$');
    PAT.push([re, i]);
  });
  const ki = k => IDX.get(k);
  const NF = (unit, display, n) => { try { return new Intl.NumberFormat(LOC, { style: 'unit', unit, unitDisplay: display }).format(n); } catch (e) { return n + ' ' + unit; } };
  const MON_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MON_ABBR = ['янв', 'февр', 'марта', 'апр', 'мая', 'июня', 'июля', 'авг', 'сент', 'окт', 'нояб', 'дек'];
  const mAny = s => { s = s.toLowerCase().replace('.', ''); let i = MON_GEN.indexOf(s); if (i < 0) i = MON_ABBR.indexOf(s); if (i < 0) i = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'].indexOf(s.slice(0, 3)); return i; };
  const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const wdName = (i, style) => new Intl.DateTimeFormat(LOC, { weekday: style }).format(new Date(2024, 0, 1 + i));
  const dm = (d, m, long) => new Intl.DateTimeFormat(LOC, { day: 'numeric', month: long ? 'long' : 'short' }).format(new Date(2026, m, d));
  const COUNTRY = { 'Армения': 'AM', 'Россия': 'RU', 'Казахстан': 'KZ', 'Беларусь': 'BY', 'Грузия': 'GE', 'Эстония': 'EE', 'Азербайджан': 'AZ', 'Узбекистан': 'UZ', 'Украина': 'UA', 'Германия': 'DE', 'Нидерланды': 'NL', 'Франция': 'FR', 'США': 'US', 'ОАЭ': 'AE', 'Турция': 'TR' };
  let DN = null; try { DN = new Intl.DisplayNames([LOC], { type: 'region' }); } catch (e) {}
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const low = s => s.charAt(0).toLowerCase() + s.slice(1);

  /* транслитерация имён для языков не на кириллице */
  const CYR_LANGS = ['uk', 'be', 'bg', 'sr', 'kk'];
  const TL = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya' };
  const BRAND = { 'Медпрайм': 'Medprime', 'Дента Люкс': 'Denta Lux', 'КардиоМед': 'KardioMed', 'Натали Фарм': 'Natali Pharm', 'Эребуни': 'Erebuni', 'Здоровье': 'Zdorovie' };
  const translit = w => BRAND[w] || w.replace(/[А-Яа-яЁё]/g, ch => { const l = ch.toLowerCase(), t = TL[l]; return ch === l ? t : cap(t); });
  const NAMEW = /^([А-ЯЁ][А-Яа-яЁё\-]*\.?|\d+[А-Яа-яЁёA-Za-z]*|область|край|им\.|и)$/;
  const nameLike = s => { const ws = s.split(/\s+/); return ws.length <= 6 && /^[А-ЯЁ]/.test(s) && ws.every(w => NAMEW.test(w)); };
  function tr(str) {
    const m0 = /^(\s*)([\s\S]*?)(\s*)$/.exec(str);
    const lead = m0[1], core = m0[2].replace(/[\u00a0\u202f]/g, ' '), tail = m0[3];
    const coreRaw = m0[2];
    if (!core || !/[А-Яа-яЁё]/.test(core)) return str;
    const r = tc(core);
    return r === core && core === coreRaw ? str : lead + r + tail;
  }
  function tc(s) {
    let i = IDX.get(s);
    if (i !== undefined) return T[i];
    if (/^[\d.,]+ (КБ|МБ|ГБ)$/.test(s)) return s.replace('КБ', 'KB').replace('МБ', 'MB').replace('ГБ', 'GB');
    /* страны */
    if (DN && COUNTRY[s]) { try { return DN.of(COUNTRY[s]); } catch (e) {} }
    /* ведущие эмодзи / значки / разделители */
    let m = /^([^A-Za-zА-Яа-яЁё0-9]+)([\s\S]+)$/.exec(s);
    if (m) { const r = tc(m[2]); return r === m[2] ? s : m[1] + r; }
    if (/…$/.test(s) && s.length > 8) {
      const pre = s.slice(0, -1);
      const k = KEYS.findIndex(x => x.length > pre.length && x.startsWith(pre));
      if (k >= 0) { const t = T[k]; return t.length > pre.length ? t.slice(0, pre.length).trimEnd() + '…' : t; }
    }
    if ((m = /^г\.\s*(.+)$/.exec(s))) return tc(m[1]);
    if ((m = /^(\d{4}) г\.$/.exec(s))) return m[1];
    /* строчная форма ключа (например «стоматолог») */
    i = IDX.get(cap(s));
    if (i !== undefined && s === low(s)) return low(T[i]);
    /* время и даты */
    if ((m = /^(Сегодня|Вчера)([, ]+)(\d{1,2}:\d{2})$/.exec(s))) return T[ki(m[1])] + m[2] + m[3];
    if ((m = /^(\d+) дн\. назад$/.exec(s))) return new Intl.RelativeTimeFormat(LOC, { numeric: 'always', style: 'short' }).format(-m[1], 'day');
    if ((m = /^(\d+) (ч|мин|дн\.)$/.exec(s))) return NF({ 'ч': 'hour', 'мин': 'minute', 'дн.': 'day' }[m[2]], 'narrow', +m[1]);
    if ((m = /^(Пн|Вт|Ср|Чт|Пт|Сб|Вс)$/i.exec(s))) return wdName(WD.indexOf(m[1].toLowerCase()), 'short');
    if ((m = /^(Пн|Вт|Ср|Чт|Пт|Сб|Вс), (\d{1,2}) ([а-я]+?)(,| ·) ?(\d{1,2}:\d{2})$/i.exec(s)) && mAny(m[3]) >= 0)
      return wdName(WD.indexOf(m[1].toLowerCase()), 'short') + ', ' + dm(+m[2], mAny(m[3]), true) + (m[4] === ',' ? ', ' : ' · ') + m[5];
    if ((m = /^(Пн|Вт|Ср|Чт|Пт|Сб|Вс), (\d{1,2}) ([а-я]+)$/i.exec(s)) && mAny(m[3]) >= 0)
      return wdName(WD.indexOf(m[1].toLowerCase()), 'short') + ', ' + dm(+m[2], mAny(m[3]), true);
    if ((m = /^(\d{1,2}) ([а-я]+\.?)(?: (\d{4}))?(?:,? (\d{1,2}:\d{2}))?$/.exec(s)) && mAny(m[2]) >= 0)
      return dm(+m[1], mAny(m[2]), false) + (m[3] ? ' ' + m[3] : '') + (m[4] ? ' ' + m[4] : '');
    /* числовые формы с русскими склонениями */
    if ((m = /^стаж (\d+) (?:лет|года|год)$/.exec(s))) return fill(ki('стаж {1}'), [NF('year', 'long', +m[1])]);
    if ((m = /^(\d+) (?:лет|года|год)$/.exec(s))) return fill(ki('возраст {1}'), [NF('year', 'long', +m[1])]);
    if ((m = /^(\d+) (?:товар|товара|товаров)$/.exec(s))) return fill(ki('Товаров: {1}'), [m[1]]);
    if ((m = /^(\d+) (?:заказ|заказа|заказов)$/.exec(s))) return fill(ki('Заказов: {1}'), [m[1]]);
    if ((m = /^(\d+) (?:предстоящая|предстоящие|предстоящих)$/.exec(s))) return fill(ki('Предстоящих: {1}'), [m[1]]);
    if ((m = /^([\d.,\s]+) отзыв(?:ов|а)?$/.exec(s))) return fill(ki('Отзывов: {1}'), [m[1]]);
    if ((m = /^рейтинг (.+)$/.exec(s))) return T[ki('рейтинг')] + ' ' + m[1];
    /* шаблоны */
    for (const [re, k] of PAT) {
      m = re.exec(s);
      if (m) return fill(k, m.slice(1).map(a => tc(a)));
    }
    /* составные строки: «Стоматолог, стаж 9 лет · Ереван» */
    if (/( · |, )/.test(s)) {
      const parts = s.split(/( · |, )/);
      let changed = false;
      const out = parts.map((p, j) => { if (j % 2) return p; const r = tc(p); if (r !== p) changed = true; return r; });
      if (changed) return out.join('');
    }
    if (s !== low(s) || !/^[а-я]/.test(s)) { /* продолжить */ }
    if (/^[а-я]/.test(s)) { const r = tc(cap(s)); if (r !== cap(s)) return low(r); }
    if (CYR_LANGS.indexOf(LANG) < 0 && nameLike(s)) return translit(s);
    return s;
  }

  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT']);
  function node(n) {
    if (n.nodeType === 3) {
      const p = n.parentNode;
      if (p && (SKIP.has(p.nodeName) || (p.closest && p.closest('[data-no-i18n]')))) return;
      const v = n.nodeValue, r = tr(v);
      if (r !== v) n.nodeValue = r;
    } else if (n.nodeType === 1) {
      if (SKIP.has(n.nodeName) && n.nodeName !== 'INPUT' && n.nodeName !== 'TEXTAREA') return;
      for (const a of ATTRS) if (n.hasAttribute(a)) { const v = n.getAttribute(a), r = tr(v); if (r !== v) n.setAttribute(a, r); }
      n.childNodes.forEach(node);
    }
  }
  const run = () => { node(document.body); document.title = tr(document.title); };
  new MutationObserver(ms => {
    for (const m of ms) {
      if (m.type === 'childList') m.addedNodes.forEach(node);
      else if (m.type === 'characterData') node(m.target);
      else if (m.type === 'attributes') { const v = m.target.getAttribute(m.attributeName), r = v && tr(v); if (r && r !== v) m.target.setAttribute(m.attributeName, r); }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  if (document.body) run(); else document.addEventListener('DOMContentLoaded', run);
  window.HK_T = tr;
  };
  document.write('<script src="i18n-' + LANG + '.js"><\/script>');
})();
