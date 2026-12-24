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
  /* В Chrome нет названий дат и единиц для четырёх наших языков: Intl молча берёт язык системы.
     С русской системой перевод возвращал русский текст и страница переводила его по кругу. Поэтому слова здесь.
     wd с понедельника; mon полностью и коротко; year принимает число. Где Intl язык знает, работает он. */
  const LOCAL = {
    hy: { wdl: ['երկուշաբթի', 'երեքշաբթի', 'չորեքշաբթի', 'հինգշաբթի', 'ուրբաթ', 'շաբաթ', 'կիրակի'], wd: ['երկ', 'երք', 'չրք', 'հնգ', 'ուրբ', 'շբթ', 'կիր'], mon: ['հունվարի', 'փետրվարի', 'մարտի', 'ապրիլի', 'մայիսի', 'հունիսի', 'հուլիսի', 'օգոստոսի', 'սեպտեմբերի', 'հոկտեմբերի', 'նոյեմբերի', 'դեկտեմբերի'], sh: ['հնվ', 'փտվ', 'մրտ', 'ապր', 'մյս', 'հնս', 'հլս', 'օգս', 'սեպ', 'հոկ', 'նոյ', 'դեկ'],
      year: () => 'տարի', hour: 'ժ', minute: 'ր', day: 'օր', ago: n => n + ' օր առաջ',
      land: { AM: 'Հայաստան', RU: 'Ռուսաստան', KZ: 'Ղազախստան', BY: 'Բելառուս', GE: 'Վրաստան', EE: 'Էստոնիա', AZ: 'Ադրբեջան', UZ: 'Ուզբեկստան', UA: 'Ուկրաինա', DE: 'Գերմանիա', NL: 'Նիդեռլանդներ', FR: 'Ֆրանսիա', US: 'ԱՄՆ', AE: 'ԱՄԷ', TR: 'Թուրքիա' },
      place: { 'Гюмри': 'Գյումրի', 'Ванадзор': 'Վանաձոր', 'Вагаршапат': 'Վաղարշապատ', 'Абовян': 'Աբովյան', 'Капан': 'Կապան', 'Раздан': 'Հրազդան', 'Армавир': 'Արմավիր', 'Гавар': 'Գավառ', 'Артик': 'Արթիկ', 'Чаренцаван': 'Չարենցավան', 'Севан': 'Սևան', 'Масис': 'Մասիս', 'Арташат': 'Արտաշատ', 'Иджеван': 'Իջևան', 'Горис': 'Գորիս', 'Аштарак': 'Աշտարակ', 'Дилижан': 'Դիլիջան', 'Джермук': 'Ջերմուկ', 'Арагацотн': 'Արագածոտն', 'Арарат': 'Արարատ', 'Гегаркуник': 'Գեղարքունիք', 'Котайк': 'Կոտայք', 'Лори': 'Լոռի', 'Ширак': 'Շիրակ', 'Сюник': 'Սյունիք', 'Тавуш': 'Տավուշ' } },
    be: { wdl: ['панядзелак', 'аўторак', 'серада', 'чацвер', 'пятніца', 'субота', 'нядзеля'], wd: ['пн', 'аў', 'ср', 'чц', 'пт', 'сб', 'нд'], mon: ['студзеня', 'лютага', 'сакавіка', 'красавіка', 'мая', 'чэрвеня', 'ліпеня', 'жніўня', 'верасня', 'кастрычніка', 'лістапада', 'снежня'], sh: ['сту', 'лют', 'сак', 'кра', 'мая', 'чэр', 'ліп', 'жні', 'вер', 'кас', 'ліс', 'сне'],
      year: n => n % 10 === 1 && n % 100 !== 11 ? 'год' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'гады' : 'гадоў', hour: 'гадз', minute: 'хв', day: 'сут', ago: n => n + ' дн. таму',
      land: { AM: 'Арменія', RU: 'Расія', KZ: 'Казахстан', BY: 'Беларусь', GE: 'Грузія', EE: 'Эстонія', AZ: 'Азербайджан', UZ: 'Узбекістан', UA: 'Украіна', DE: 'Германія', NL: 'Нідэрланды', FR: 'Францыя', US: 'ЗША', AE: 'ААЭ', TR: 'Турцыя' } },
    ka: { wdl: ['ორშაბათი', 'სამშაბათი', 'ოთხშაბათი', 'ხუთშაბათი', 'პარასკევი', 'შაბათი', 'კვირა'], wd: ['ორშ', 'სამ', 'ოთხ', 'ხუთ', 'პარ', 'შაბ', 'კვი'], mon: ['იანვარი', 'თებერვალი', 'მარტი', 'აპრილი', 'მაისი', 'ივნისი', 'ივლისი', 'აგვისტო', 'სექტემბერი', 'ოქტომბერი', 'ნოემბერი', 'დეკემბერი'], sh: ['იან', 'თებ', 'მარ', 'აპრ', 'მაი', 'ივნ', 'ივლ', 'აგვ', 'სექ', 'ოქტ', 'ნოე', 'დეკ'],
      year: () => 'წელი', hour: 'სთ', minute: 'წთ', day: 'დღე', ago: n => n + ' დღის წინ',
      land: { AM: 'სომხეთი', RU: 'რუსეთი', KZ: 'ყაზახეთი', BY: 'ბელარუსი', GE: 'საქართველო', EE: 'ესტონეთი', AZ: 'აზერბაიჯანი', UZ: 'უზბეკეთი', UA: 'უკრაინა', DE: 'გერმანია', NL: 'ნიდერლანდები', FR: 'საფრანგეთი', US: 'აშშ', AE: 'არაბთა გაერთიანებული საამიროები', TR: 'თურქეთი' } },
    az: { wdl: ['bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə', 'bazar'], wd: ['B.e.', 'Ç.a.', 'Ç.', 'C.a.', 'C.', 'Ş.', 'B.'], mon: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'], sh: ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avq', 'sen', 'okt', 'noy', 'dek'],
      year: () => 'il', hour: 'saat', minute: 'dəq', day: 'gün', ago: n => n + ' gün əvvəl',
      land: { AM: 'Ermənistan', RU: 'Rusiya', KZ: 'Qazaxıstan', BY: 'Belarus', GE: 'Gürcüstan', EE: 'Estoniya', AZ: 'Azərbaycan', UZ: 'Özbəkistan', UA: 'Ukrayna', DE: 'Almaniya', NL: 'Niderland', FR: 'Fransa', US: 'ABŞ', AE: 'BƏƏ', TR: 'Türkiyə' } },
    kk: { wdl: ['дүйсенбі', 'сейсенбі', 'сәрсенбі', 'бейсенбі', 'жұма', 'сенбі', 'жексенбі'], wd: ['дс', 'сс', 'ср', 'бс', 'жм', 'сб', 'жс'], mon: ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'], sh: ['қаң', 'ақп', 'нау', 'сәу', 'мам', 'мау', 'шіл', 'там', 'қыр', 'қаз', 'қар', 'жел'],
      year: () => 'жыл', hour: 'сағ', minute: 'мин', day: 'күн', ago: n => n + ' күн бұрын',
      land: { AM: 'Армения', RU: 'Ресей', KZ: 'Қазақстан', BY: 'Беларусь', GE: 'Грузия', EE: 'Эстония', AZ: 'Әзербайжан', UZ: 'Өзбекстан', UA: 'Украина', DE: 'Германия', NL: 'Нидерланд', FR: 'Франция', US: 'АҚШ', AE: 'БАӘ', TR: 'Түркия' } },
    uz: { wdl: ['dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba', 'yakshanba'], wd: ['du', 'se', 'cho', 'pay', 'ju', 'sha', 'yak'], mon: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'], sh: ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'],
      year: () => 'yil', hour: 'soat', minute: 'daq', day: 'kun', ago: n => n + ' kun oldin',
      land: { AM: 'Armaniston', RU: 'Rossiya', KZ: 'Qozogʻiston', BY: 'Belarus', GE: 'Gruziya', EE: 'Estoniya', AZ: 'Ozarbayjon', UZ: 'Oʻzbekiston', UA: 'Ukraina', DE: 'Germaniya', NL: 'Niderlandiya', FR: 'Fransiya', US: 'AQSh', AE: 'BAA', TR: 'Turkiya' } },
    sq: { wdl: ['e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë', 'e diel'], wd: ['hën', 'mar', 'mër', 'enj', 'pre', 'sht', 'die'], mon: ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'], sh: ['jan', 'shk', 'mar', 'pri', 'maj', 'qer', 'korr', 'gush', 'sht', 'tet', 'nën', 'dhj'],
      year: n => n === 1 ? 'vit' : 'vjet', hour: 'orë', minute: 'min', day: 'ditë', ago: n => n + ' ditë më parë',
      land: { AM: 'Armeni', RU: 'Rusi', KZ: 'Kazakistan', BY: 'Bjellorusi', GE: 'Gjeorgji', EE: 'Estoni', AZ: 'Azerbajxhan', UZ: 'Uzbekistan', UA: 'Ukrainë', DE: 'Gjermani', NL: 'Holandë', FR: 'Francë', US: 'SHBA', AE: 'Emiratet e Bashkuara Arabe', TR: 'Turqi' } },
  };
  /* Chrome называет казахский, узбекский и азербайджанский известными, но месяц пишет как «M01»: такой язык считаем неизвестным. */
  let known = false; try { known = Intl.DateTimeFormat.supportedLocalesOf(LANG).length > 0 && !/M0?1/.test(new Intl.DateTimeFormat(LANG, { month: 'long' }).format(new Date(2026, 0, 1))); } catch (e) {}
  const LOC = known ? LANG : 'en', OWN = known ? null : LOCAL[LANG];
  const esc = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const fill = (i, args) => T[i].replace(/\{(\d)\}/g, (_, n) => args[n - 1] ?? '');
  /* шаблоны с {1},{2} */
  const PAT = [];
  KEYS.forEach((k, i) => {
    if (!/\{\d\}/.test(k)) return;
    const arg = /^(с )?\{1\} (из|до) \{2\}$/.test(k) ? '([\\d:.]+)' : '(.+?)';   // «3 из 5», «с 9:00 до 18:00»: только числа и время, а не любая фраза с «из»
    const re = new RegExp('^' + esc(k).replace(/\\?\{(\d)\\?\}/g, arg).replace(/\{(\d)\}/g, arg) + '$');
    PAT.push([re, i, k.replace(/\{\d\}/g, '').length]);
  });
  PAT.sort((a, b) => b[2] - a[2]);   // сначала самый подробный шаблон
  const ki = k => IDX.get(k);
  const NF = (unit, display, n) => { if (OWN) return n + ' ' + (unit === 'year' ? OWN.year(n) : OWN[unit]); try { return new Intl.NumberFormat(LOC, { style: 'unit', unit, unitDisplay: display }).format(n); } catch (e) { return n + ' ' + unit; } };
  const MON_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MON_ABBR = ['янв', 'февр', 'марта', 'апр', 'мая', 'июня', 'июля', 'авг', 'сент', 'окт', 'нояб', 'дек'];
  const mAny = s => { s = s.toLowerCase().replace('.', ''); let i = MON_GEN.indexOf(s); if (i < 0) i = MON_ABBR.indexOf(s); if (i < 0) i = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'].indexOf(s.slice(0, 3)); return i; };
  const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const WDL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
  const wdName = (i, style) => OWN ? (style === 'long' ? OWN.wdl : OWN.wd)[i] : new Intl.DateTimeFormat(LOC, { weekday: style }).format(new Date(2024, 0, 1 + i));
  const dm = (d, m, long) => OWN ? d + ' ' + (long ? OWN.mon : OWN.sh)[m] : new Intl.DateTimeFormat(LOC, { day: 'numeric', month: long ? 'long' : 'short' }).format(new Date(2026, m, d));
  const COUNTRY = { 'Армения': 'AM', 'Россия': 'RU', 'Казахстан': 'KZ', 'Беларусь': 'BY', 'Грузия': 'GE', 'Эстония': 'EE', 'Азербайджан': 'AZ', 'Узбекистан': 'UZ', 'Украина': 'UA', 'Германия': 'DE', 'Нидерланды': 'NL', 'Франция': 'FR', 'США': 'US', 'ОАЭ': 'AE', 'Турция': 'TR' };
  let DN = null; if (OWN) DN = { of: c => OWN.land[c] }; else try { DN = new Intl.DisplayNames([LOC], { type: 'region' }); } catch (e) {}
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const low = s => s.charAt(0).toLowerCase() + s.slice(1);

  /* транслитерация имён для языков не на кириллице */
  const CYR_LANGS = ['uk', 'be', 'bg', 'sr', 'kk'];
  const TL = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya' };
  const BRAND = { 'Медпрайм': 'Medprime', 'Дента Люкс': 'Denta Lux', 'КардиоМед': 'KardioMed', 'Натали Фарм': 'Natali Pharm', 'Эребуни': 'Erebuni', 'Здоровье': 'Zdorovie',
    /* города, которые побуквенно выходят с ошибкой */ 'Мюнхен': 'Munich', 'Гамбург': 'Hamburg', 'Роттердам': 'Rotterdam', 'Утрехт': 'Utrecht', 'Париж': 'Paris', 'Лион': 'Lyon', 'Марсель': 'Marseille', 'Нью-Йорк': 'New York', 'Калифорния': 'California', 'Дубай': 'Dubai', 'Абу-Даби': 'Abu Dhabi', 'Шарджа': 'Sharjah', 'Стамбул': 'Istanbul', 'Гянджа': 'Ganja', 'Киев': 'Kyiv', 'Львов': 'Lviv', 'Одесса': 'Odesa', 'Харьюмаа': 'Harjumaa', 'Иджеван': 'Ijevan', 'Дилижан': 'Dilijan', 'Джермук': 'Jermuk', 'Вагаршапат': 'Vagharshapat', 'Раздан': 'Hrazdan', 'Аштарак': 'Ashtarak', 'Гегаркуник': 'Gegharkunik', 'Капан': 'Kapan' };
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
  /* whole: имя переводится само по себе; внутри составной строки сначала смотрим, понятны ли остальные части */
  function tc(s, whole = true) {
    let i = IDX.get(s);
    if (i !== undefined) return T[i];
    if (/^[\d.,]+ (КБ|МБ|ГБ)$/.test(s)) return s.replace('КБ', 'KB').replace('МБ', 'MB').replace('ГБ', 'GB');
    if (OWN && OWN.place && OWN.place[s]) return OWN.place[s];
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
    if (WDL.indexOf(low(s)) >= 0) { const r = wdName(WDL.indexOf(low(s)), 'long'); return s === low(s) ? r : cap(r); }
    /* подпись с двоеточием в отдельном блоке: «Адрес:» */
    if (/[^\s\d]:$/.test(s)) { const r = tc(s.slice(0, -1), false); if (r !== s.slice(0, -1)) return r + (LANG === 'hy' ? '՝' : ':'); }
    if ((m = /^(\d+) дн\. назад$/.exec(s))) return OWN ? OWN.ago(+m[1]) : new Intl.RelativeTimeFormat(LOC, { numeric: 'always', style: 'short' }).format(-m[1], 'day');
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
    if ((m = /^(\d+) (?:запись|записи|записей)$/.exec(s))) return fill(ki('Записей: {1}'), [m[1]]);
    if ((m = /^рейтинг (.+)$/.exec(s))) return T[ki('рейтинг')] + ' ' + m[1];
    /* шаблоны */
    for (const [re, k] of PAT) {
      m = re.exec(s);
      if (m) return fill(k, m.slice(1).map(a => tc(a)));
    }
    /* тот же ключ, но с точкой в конце */
    if (/[^.]\.$/.test(s) && (i = IDX.get(s.slice(0, -1))) !== undefined) return T[i] + (LANG === 'hy' ? '։' : '.');
    /* «Доставка: Ереван»: известная подпись и любое значение */
    if ((m = /^([^:.]{2,40}): (.+)$/.exec(s)) && IDX.has(m[1])) return T[IDX.get(m[1])] + (LANG === 'hy' ? '՝ ' : ': ') + tc(m[2]);
    /* составные строки: «Стоматолог, стаж 9 лет · Ереван» */
    if (/( · |, )/.test(s)) {
      const parts = s.split(/( · |, )/);
      let changed = false;
      const out = parts.map((p, j) => { if (j % 2) return p; const r = tc(p, false); if (r !== p) changed = true; return r; });
      /* имена пишем латиницей, только если понятно всё остальное: иначе вышла бы смесь «Nazvanie, имя или ник» */
      if (CYR_LANGS.indexOf(LANG) < 0 && out.every(p => !/[А-Яа-яЁё]/.test(p) || nameLike(p))) return out.map(translit).join('');
      if (changed) return out.join('');
    }
    if (s !== low(s) || !/^[а-я]/.test(s)) { /* продолжить */ }
    if (/^[а-я]/.test(s)) { const r = tc(cap(s)); if (r !== cap(s)) return low(r); }
    if (whole && CYR_LANGS.indexOf(LANG) < 0 && nameLike(s)) return translit(s);
    return s;
  }

  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT']);
  /* Свой же перевод второй раз не трогаем: наблюдатель видит и наши правки, и без этого возможен бесконечный круг. */
  const DONE = new WeakMap();
  const attr = (n, a) => {
    const v = n.getAttribute(a), d = DONE.get(n) || {};
    if (!v || d[a] === v) return;
    const r = tr(v);
    if (r !== v) { d[a] = r; DONE.set(n, d); n.setAttribute(a, r); }
  };
  function node(n) {
    if (n.nodeType === 3) {
      const p = n.parentNode;
      if (p && (SKIP.has(p.nodeName) || (p.closest && p.closest('[data-no-i18n]')))) return;
      const v = n.nodeValue;
      if (DONE.get(n) === v) return;
      const r = tr(v);
      if (r !== v) { DONE.set(n, r); n.nodeValue = r; }
    } else if (n.nodeType === 1) {
      if (SKIP.has(n.nodeName) && n.nodeName !== 'INPUT' && n.nodeName !== 'TEXTAREA') return;
      for (const a of ATTRS) attr(n, a);
      n.childNodes.forEach(node);
    }
  }
  const run = () => { node(document.body); document.title = tr(document.title); };
  new MutationObserver(ms => {
    for (const m of ms) {
      if (m.type === 'childList') m.addedNodes.forEach(node);
      else if (m.type === 'characterData') node(m.target);
      else if (m.type === 'attributes') attr(m.target, m.attributeName);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  if (document.body) run(); else document.addEventListener('DOMContentLoaded', run);
  window.HK_T = tr;
  };
  document.write('<script src="i18n-' + LANG + '.js"><\/script>');
})();
