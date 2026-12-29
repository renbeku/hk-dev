// Уведомления, push и письма на языке человека. В базе уведомление хранится по-русски, перевод подставляется при показе и отправке:
// человек сменил язык, и прежние уведомления тоже на новом. Языки те же, что у юридических документов и кабинета: ru, en, hy;
// у остальных языков приложения английский. Новый русский текст в notify(…) нужно добавить сюда: это проверяет test/lang.test.js.
import { TZ } from './zone.js';
import DATA_WORDS from '../../clinic/words-dict.mjs';   // специальности и названия приёма: одна таблица с кабинетом медцентра

export const langOf = (code) => (!code || code === 'ru' ? 'ru' : code === 'hy' ? 'hy' : 'en');
/** Язык пользователя из базы. */
export const userLang = async (db, userId) => langOf((await db.query('SELECT lang FROM users WHERE id = $1', [userId])).rows[0]?.lang);

const DATA_WORD = new Map(DATA_WORDS.map(([ru, ...to]) => [ru, to]));
/** Название приёма, которое подставило приложение: «Консультация: терапевт», «Первичный приём». Своё название услуги не меняется. */
export function serviceText(s, lang) {
  if (lang === 'ru' || !s) return s;
  const word = (w) => DATA_WORD.get(w)?.[lang === 'en' ? 0 : 1] ?? w, m = /^Консультация: (.+)$/.exec(s);
  if (!m) return word(s);
  const spec = word(m[1][0].toUpperCase() + m[1].slice(1));
  return `${word('Консультация')}${lang === 'hy' ? '՝' : ':'} ${/^\p{L}\p{Lu}/u.test(spec) ? spec : spec[0].toLowerCase() + spec.slice(1)}`;
}

const LOCALE = { ru: 'ru-RU', en: 'en-GB', hy: 'hy-AM' };
/** «24 декабря в 14:30» на языке человека (для писем). */
export const whenLong = (d, tz = TZ, lang = 'ru') => new Date(d).toLocaleString(LOCALE[lang], { timeZone: tz, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

const TITLE = [
  // Записи на приём
  ['Новая запись', 'New appointment', 'Նոր գրանցում'],
  ['Новая запись из приложения', 'New appointment from the app', 'Նոր գրանցում հավելվածից'],
  ['Запись отменена врачом', 'Appointment cancelled by the doctor', 'Բժիշկը չեղարկել է ձեր գրանցումը'],
  ['Запись отменена медцентром', 'Appointment cancelled by the medical center', 'Բժշկական կենտրոնը չեղարկել է գրանցումը'],
  ['Пациент отменил запись', 'The patient cancelled the appointment', 'Պացիենտը չեղարկել է գրանցումը'],
  ['Врач отменил запись', 'The doctor cancelled the appointment', 'Բժիշկը չեղարկել է գրանցումը'],
  ['HealKap отменил запись', 'HealKap cancelled the appointment', 'HealKap-ը չեղարկել է գրանցումը'],
  ['HealKap записал вас на приём', 'HealKap booked an appointment for you', 'HealKap-ը գրանցել է ձեզ ընդունելության'],
  ['HealKap записал пациента', 'HealKap booked a patient', 'HealKap-ը գրանցել է պացիենտի'],
  ['Врач больше не принимает в HealKap, запись отменена', 'The doctor no longer sees patients on HealKap, appointment cancelled', 'Բժիշկն այլևս չի ընդունում HealKap-ում, գրանցումը չեղարկված է'],
  ['Медцентр больше не принимает в HealKap, запись отменена', 'The medical center no longer sees patients on HealKap, appointment cancelled', 'Բժշկական կենտրոնն այլևս չի ընդունում HealKap-ում, գրանցումը չեղարկված է'],
  ['Лаборатория больше не принимает в HealKap, запись отменена', 'The laboratory no longer sees patients on HealKap, appointment cancelled', 'Լաբորատորիան այլևս չի ընդունում HealKap-ում, գրանցումը չեղարկված է'],
  ['Лаборатория временно недоступна в HealKap', 'The laboratory is temporarily unavailable on HealKap', 'Լաբորատորիան ժամանակավորապես հասանելի չէ HealKap-ում'],
  ['Аккаунт врача удалён, запись отменена', 'The doctor’s account was deleted, appointment cancelled', 'Բժշկի հաշիվը ջնջված է, գրանցումը չեղարկված է'],
  ['Аккаунт пациента удалён, запись отменена', 'The patient’s account was deleted, appointment cancelled', 'Պացիենտի հաշիվը ջնջված է, գրանցումը չեղարկված է'],
  ['Врач недоступен, запись отменена', 'The doctor is unavailable, appointment cancelled', 'Բժիշկը հասանելի չէ, գրանցումը չեղարկված է'],
  ['Медцентр недоступен, запись отменена', 'The medical center is unavailable, appointment cancelled', 'Բժշկական կենտրոնը հասանելի չէ, գրանցումը չեղարկված է'],
  ['Аккаунт заблокирован, запись отменена', 'Account blocked, appointment cancelled', 'Հաշիվն արգելափակված է, գրանցումը չեղարկված է'],
  ['Врач временно недоступен в HealKap', 'The doctor is temporarily unavailable on HealKap', 'Բժիշկը ժամանակավորապես հասանելի չէ HealKap-ում'],
  ['Медцентр временно недоступен в HealKap', 'The medical center is temporarily unavailable on HealKap', 'Բժշկական կենտրոնը ժամանակավորապես հասանելի չէ HealKap-ում'],
  ['Аккаунт пациента временно недоступен', 'The patient’s account is temporarily unavailable', 'Պացիենտի հաշիվը ժամանակավորապես հասանելի չէ'],
  ['Запись остаётся в силе', 'The appointment still stands', 'Գրանցումը մնում է ուժի մեջ'],
  ['Запись перенесена', 'Appointment rescheduled', 'Գրանցումը տեղափոխվել է'],
  ['Запись передана другому врачу', 'Appointment moved to another doctor', 'Գրանցումը փոխանցվել է այլ բժշկի'],
  ['Запись подтверждена', 'Appointment confirmed', 'Գրանցումը հաստատված է'],
  // Результаты анализов: без названий анализов и имени лаборатории
  ['Результат готов', 'Your result is ready', 'Արդյունքը պատրաստ է'],
  ['Лаборатория прислала исправленный результат', 'The laboratory sent a corrected result', 'Լաբորատորիան ուղարկել է ուղղված արդյունք'],
  ['Лаборатория отозвала результат', 'The laboratory withdrew a result', 'Լաբորատորիան հետ է կանչել արդյունքը'],
  ['Освободилось время для записи', 'A time slot is available', 'Գրանցման համար ժամ է ազատվել'],
  ['Есть время для пациента из листа ожидания', 'A slot is available for a patient on the waiting list', 'Սպասման ցուցակի պացիենտի համար ազատ ժամ կա'],
  ['Врач просит перенести запись', 'The doctor asks to reschedule an appointment', 'Բժիշկը խնդրում է տեղափոխել գրանցումը'],
  ['Врач закрыл время для записи', 'The doctor closed a time slot', 'Բժիշկը փակել է գրանցման ժամը'],
  ['Врач закрыл день для записи', 'The doctor closed a day for booking', 'Բժիշկը փակել է գրանցման օրը'],
  ['Медцентр изменил ваш график', 'The medical center changed your schedule', 'Բժշկական կենտրոնը փոխել է ձեր գրաֆիկը'],
  ['Медцентр оставил прежнее время записи', 'The medical center kept the original time', 'Բժշկական կենտրոնը թողել է նախկին ժամը'],
  // Аккаунт и профиль
  ['Регистрация одобрена', 'Registration approved', 'Հաշվի գրանցումը հաստատված է'],
  ['Регистрация отклонена', 'Registration declined', 'Հաշվի գրանցումը մերժված է'],
  ['Аккаунт заблокирован', 'Account blocked', 'Հաշիվն արգելափակված է'],
  ['Аккаунт разблокирован', 'Account unblocked', 'Հաշիվն ապաարգելափակված է'],
  ['Аккаунт открыт', 'Your account is open', 'Ձեր հաշիվը բացված է'],
  ['Доступ закрыт', 'Access closed', 'Հասանելիությունը փակված է'],
  ['Доступ возвращён', 'Access restored', 'Հասանելիությունը վերականգնված է'],
  ['Устройство отключено от переписки', 'Device disconnected from chats', 'Սարքն անջատվել է նամակագրությունից'],
  ['Создан новый ключ переписки', 'New chat key created', 'Ստեղծվել է նամակագրության նոր բանալի'],
  ['Двухфакторная защита выключена', 'Two-factor protection is off', 'Երկգործոն պաշտպանությունն անջատված է'],
  ['Профиль проверен HealKap', 'Profile verified by HealKap', 'Պրոֆիլը ստուգված է HealKap-ի կողմից'],
  ['Отметка «Проверено» снята', 'The “Verified” mark was removed', '«Ստուգված է» նշանը հանվել է'],
  ['Изменения одобрены', 'Changes approved', 'Փոփոխությունները հաստատված են'],
  ['Изменения отклонены', 'Changes declined', 'Փոփոխությունները մերժված են'],
  ['Данные обновлены', 'Details updated', 'Տվյալները թարմացված են'],
  ['Пробный период закончился', 'Your trial has ended', 'Փորձաշրջանն ավարտվել է'],
  ['Пробный период скоро закончится', 'Your trial ends soon', 'Փորձաշրջանը շուտով կավարտվի'],
  ['Тариф изменён', 'Plan changed', 'Սակագինը փոխվել է'],
  ['Начислены HealKoin', 'You received HealKoin', 'Ձեզ հաշվեգրվել են HealKoin'],
  ['Баланс HealKoin изменён', 'Your HealKoin balance changed', 'Ձեր HealKoin մնացորդը փոխվել է'],
  ['Диплом одобрен', 'Diploma approved', 'Դիպլոմը հաստատված է'],
  ['Диплом отклонён', 'Diploma declined', 'Դիպլոմը մերժված է'],
  ['Добавлен ключ для входа', 'Sign in key added', 'Ավելացվել է մուտքի բանալի'],
  // Кабинет медцентра
  ['Сотрудник подключился к кабинету', 'A staff member connected to the workspace', 'Աշխատակիցը միացել է աշխատատարածքին'],
  ['Сотрудник ждёт ключ', 'A staff member is waiting for a key', 'Աշխատակիցը սպասում է բանալու'],
  ['Подключено новое устройство', 'New device connected', 'Նոր սարք է միացվել'],
  ['Новая запись ждёт подтверждения', 'A new appointment is waiting for confirmation', 'Նոր գրանցումը սպասում է հաստատման'],
  ['HealKap записал пациента, подтвердите запись', 'HealKap booked a patient, please confirm the appointment', 'HealKap-ը գրանցել է պացիենտի, հաստատեք գրանցումը'],
  ['HealKap отправил вашу запись в медцентр', 'HealKap sent your appointment to the medical center', 'HealKap-ն ուղարկել է ձեր գրանցումը բժշկական կենտրոն'],
  ['Медцентр не подтвердил вашу запись', 'The medical center did not confirm your appointment', 'Բժշկական կենտրոնը չի հաստատել ձեր գրանցումը'],
  ['Запись отменена: её не подтвердили вовремя', 'Appointment cancelled: it was not confirmed in time', 'Գրանցումը չեղարկվել է․ այն ժամանակին չի հաստատվել'],
  ['Новое устройство ждёт подтверждения', 'A new device is waiting for approval', 'Նոր սարքը սպասում է հաստատման'],
  ['Вход с нового адреса', 'Sign in from a new address', 'Մուտք նոր հասցեից'],
  ['Вход по коду закрыт на время', 'Code sign in is paused', 'Կոդով մուտքը ժամանակավորապես փակվել է'],
  ['Обновите программу на компьютере', 'Update the computer program', 'Թարմացրեք համակարգչի ծրագիրը'],
  ['Услуги без врача скрыты', 'Services without a doctor are hidden', 'Առանց բժշկի ծառայությունները թաքցված են'],
  ['Цены изменены по плану', 'Scheduled prices are now in effect', 'Գները փոխվել են ըստ պլանի'],
  // Место работы
  ['Врач указал ваш медцентр местом работы', 'A doctor listed your medical center as a workplace', 'Բժիշկը նշել է ձեր բժշկական կենտրոնը որպես աշխատավայր'],
  ['Медцентр приглашает вас в свои врачи', 'A medical center invites you to join its doctors', 'Բժշկական կենտրոնը հրավիրում է ձեզ աշխատելու որպես բժիշկ'],
  ['Медцентр подтвердил место работы', 'The medical center confirmed your workplace', 'Բժշկական կենտրոնը հաստատել է աշխատավայրը'],
  ['Врач принял приглашение', 'The doctor accepted the invitation', 'Բժիշկն ընդունել է հրավերը'],
  ['Медцентр отклонил место работы', 'The medical center declined your workplace', 'Բժշկական կենտրոնը մերժել է աշխատավայրը'],
  ['Врач отклонил приглашение', 'The doctor declined the invitation', 'Բժիշկը մերժել է հրավերը'],
  ['Врач больше не работает в вашем медцентре', 'The doctor no longer works at your medical center', 'Բժիշկն այլևս չի աշխատում ձեր բժշկական կենտրոնում'],
  ['Медцентр убрал вас из своих врачей', 'The medical center removed you from its doctors', 'Բժշկական կենտրոնը հեռացրել է ձեզ իր բժիշկների ցանկից'],
  ['Место работы подтверждено', 'Workplace confirmed', 'Աշխատավայրը հաստատված է'],
  ['Врач добавлен в медцентр', 'Doctor added to the medical center', 'Բժիշկն ավելացվել է բժշկական կենտրոնում'],
  ['HealKap не подтвердил место работы', 'HealKap did not confirm the workplace', 'HealKap-ը չի հաստատել աշխատավայրը'],
  // Отзывы, комментарии, посты
  ['Отзыв опубликован', 'Review published', 'Կարծիքը հրապարակված է'],
  ['Новый отзыв', 'New review', 'Նոր կարծիք'],
  ['Отзыв не прошёл проверку', 'Review not approved', 'Կարծիքը չի անցել ստուգումը'],
  ['Ответ на ваш комментарий', 'Reply to your comment', 'Պատասխան ձեր մեկնաբանությանը'],
  ['Новый комментарий к вашему посту', 'New comment on your post', 'Նոր մեկնաբանություն ձեր գրառմանը'],
  ['Ваш пост понравился', 'Your post was liked', 'Ձեր գրառումը հավանել են'],
  ['HealKap скрыл комментарий', 'Comment hidden by HealKap', 'HealKap-ը թաքցրել է մեկնաբանությունը'],
  ['Пост опубликован в ленте', 'Post published in the feed', 'Գրառումը հրապարակված է լրահոսում'],
  ['Пост не прошёл проверку', 'Post not approved', 'Գրառումը չի անցել ստուգումը'],
  ['HealKap снял пост', 'Post removed by HealKap', 'HealKap-ը հանել է գրառումը'],
  ['Пост снова в ленте', 'The post is back in the feed', 'Գրառումը կրկին լրահոսում է'],
  // Поздравления от медцентра (greetings.js)
  ['Вас поздравляют в HealKap', 'You have a greeting in HealKap', 'Ձեզ շնորհավորում են HealKap-ում'],
  ['С днём рождения!', 'Happy birthday!', 'Շնորհավոր ծննդյան օրը։'],
  ['С Новым годом!', 'Happy New Year!', 'Շնորհավոր Նոր տարի։'],
  ['С 8 Марта!', 'Happy International Women’s Day!', 'Շնորհավոր մարտի 8։'],
  ['С Всемирным днём здоровья!', 'Happy World Health Day!', 'Շնորհավոր Առողջության համաշխարհային օրը։'],
  // Маркетплейс
  ['Новый заказ HK-{1}', 'New order HK-{1}', 'Նոր պատվեր HK-{1}'],
  ['Заказ HK-{1} отменён покупателем', 'Order HK-{1} cancelled by the buyer', 'Գնորդը չեղարկել է HK-{1} պատվերը'],
  ['Заказ HK-{1} отменён продавцом', 'Order HK-{1} cancelled by the seller', 'Վաճառողը չեղարկել է HK-{1} պատվերը'],
  ['Заказ HK-{1} принят продавцом', 'Order HK-{1} accepted by the seller', 'Վաճառողն ընդունել է HK-{1} պատվերը'],
  ['Заказ HK-{1} отправлен', 'Order HK-{1} shipped', 'HK-{1} պատվերն ուղարկված է'],
  ['Заказ HK-{1} готов к получению', 'Order HK-{1} is ready for pickup', 'HK-{1} պատվերը պատրաստ է ստացման'],
  ['Заказ HK-{1} выполнен', 'Order HK-{1} completed', 'HK-{1} պատվերը կատարված է'],
  ['Товар опубликован', 'Product published', 'Ապրանքը հրապարակված է'],
  ['Товар не прошёл проверку', 'Product not approved', 'Ապրանքը չի անցել ստուգումը'],
  ['Изменения товара одобрены', 'Product changes approved', 'Ապրանքի փոփոխությունները հաստատված են'],
  ['Изменения товара отклонены', 'Product changes declined', 'Ապրանքի փոփոխությունները մերժված են'],
  ['HealKap удалил товар', 'Product deleted by HealKap', 'HealKap-ը ջնջել է ապրանքը'],
  ['HealKap снял товар', 'Product removed by HealKap', 'HealKap-ը հանել է ապրանքը'],
  ['Цены ваших товаров переведены в другую валюту', 'The prices of your products were converted to another currency', 'Ձեր ապրանքների գները փոխարկվել են այլ արժույթի'],
  ['Товар снова в продаже', 'Product is back on sale', 'Ապրանքը կրկին վաճառքում է'],
  ['Ваши товары удалены из HealMarket', 'Your products were removed from HealMarket', 'Ձեր ապրանքները հեռացվել են HealMarket-ից'],
  ['Товары убраны из корзины и избранного', 'Products removed from your cart and favourites', 'Ապրանքները հեռացվել են զամբյուղից և ընտրվածներից'],
];

// Тексты уведомлений: вид, русский, английский, армянский. Вид нужен, чтобы не принять за наш текст то, что написал человек.
// {1} — имя, название или причина, как есть; {p} — название тарифа (Free, Light, Pro одинаковы на всех языках).
const REASON = ['Причина: {1}', 'Reason: {1}', 'Պատճառը՝ {1}'];
const BODY = [
  [/^result_ready$/, 'Откройте его в разделе «Мои записи».', 'Open it in “My appointments”.', 'Բացեք այն «Իմ գրանցումները» բաժնում։'],
  [/^result_stopped$/, 'Причина указана в разделе «Мои записи».', 'The reason is in “My appointments”.', 'Պատճառը նշված է «Իմ գրանցումները» բաժնում։'],
  [/^(registration_rejected|account_blocked|profile_rejected|comment_hidden|post_rejected|order_)/, ...REASON],
  [/^review_rejected$/, 'Причина: {1}. Напишите отзыв заново.', 'Reason: {1}. Please write the review again.', 'Պատճառը՝ {1}։ Գրեք կարծիքը նորից։'],
  [/^product_removed$/, 'Теперь там продают только медцентры. Завершите оставшиеся заказы покупателей. Удалено товаров: {1}.', 'Only medical centers sell there now. Please complete the remaining customer orders. Products removed: {1}.', 'Այժմ այնտեղ վաճառում են միայն բժշկական կենտրոնները։ Ավարտեք գնորդների մնացած պատվերները։ Հեռացված ապրանքներ՝ {1}։'],
  [/^product_removed$/, 'Теперь там продают только медцентры. Удалено товаров: {1}.', 'Only medical centers sell there now. Products removed: {1}.', 'Այժմ այնտեղ վաճառում են միայն բժշկական կենտրոնները։ Հեռացված ապրանքներ՝ {1}։'],
  [/^product_gone$/, 'Теперь в HealMarket продают только медцентры. Убраны: {1} и ещё {2}.', 'Only medical centers sell in HealMarket now. Removed: {1} and {2} more.', 'Այժմ HealMarket-ում վաճառում են միայն բժշկական կենտրոնները։ Հեռացվել են՝ {1} և ևս {2}։'],
  [/^product_gone$/, 'Теперь в HealMarket продают только медцентры. Убраны: {1}.', 'Only medical centers sell in HealMarket now. Removed: {1}.', 'Այժմ HealMarket-ում վաճառում են միայն բժշկական կենտրոնները։ Հեռացվել են՝ {1}։'],
  [/^review_published$/, 'Спасибо! Ваш отзыв прошёл проверку и виден всем.', 'Thank you! Your review passed the check and is visible to everyone.', 'Շնորհակալություն։ Ձեր կարծիքն անցել է ստուգումը և տեսանելի է բոլորին։'],
  [/^registration_approved$/, 'Добро пожаловать в HealKap! Ваш профиль проверен и виден пациентам.', 'Welcome to HealKap! Your profile is verified and visible to patients.', 'Բարի գալուստ HealKap։ Ձեր պրոֆիլը ստուգված է և տեսանելի է պացիենտներին։'],
  [/^account_open$/, 'Теперь вы можете писать, звонить и записываться на приём.', 'You can now write, call and book appointments.', 'Այժմ կարող եք գրել, զանգահարել և գրանցվել ընդունելության։'],
  [/^account_closed$/, 'Вы можете читать, но не писать и не записываться. Причина: {1}', 'You can read, but not write or book. Reason: {1}', 'Դուք կարող եք կարդալ, բայց ոչ գրել կամ գրանցվել։ Պատճառը՝ {1}'],
  [/^account_returned$/, 'Вы снова можете пользоваться HealKap.', 'You can use HealKap again.', 'Դուք կրկին կարող եք օգտվել HealKap-ից։'],
  [/^account_unblocked$/, 'Вы снова можете пользоваться HealKap.', 'You can use HealKap again.', 'Դուք կրկին կարող եք օգտվել HealKap-ից։'],
  [/^account_e2ee_cut$/, 'Ключ переписки сменился. Если это были не вы, смените пароль и завершите чужие сеансы в настройках.', 'The chat key has changed. If this was not you, change your password and end unknown sessions in Settings.', 'Նամակագրության բանալին փոխվել է։ Եթե դա դուք չէիք, փոխեք գաղտնաբառը և ավարտեք օտար սեանսները կարգավորումներում։'],
  [/^account_e2ee_reset$/, 'На остальных ваших устройствах переписка закрылась. Если это были не вы, смените пароль и завершите чужие сеансы в настройках.', 'Chats have closed on your other devices. If this was not you, change your password and end unknown sessions in Settings.', 'Ձեր մյուս սարքերում նամակագրությունը փակվել է։ Եթե դա դուք չէիք, փոխեք գաղտնաբառը և ավարտեք օտար սեանսները կարգավորումներում։'],
  [/^account_passkey$/, '{1}. Если это были не вы, удалите ключ в настройках.', '{1}. If this was not you, delete the key in Settings.', '{1}։ Եթե դա դուք չէիք, ջնջեք բանալին կարգավորումներում։'],
  [/^twofa_reset$/, 'Администрация HealKap сбросила защиту по вашей просьбе. Включите её снова в разделе «Пароль и безопасность».', 'The HealKap administration reset the protection at your request. Turn it on again in “Password & security”.', 'HealKap-ի ադմինիստրացիան անջատել է պաշտպանությունը ձեր խնդրանքով։ Կրկին միացրեք այն «Գաղտնաբառ և անվտանգություն» բաժնում։'],
  [/^verified$/, 'Рядом с вашим именем теперь стоит отметка «Проверено».', 'Your name now has the “Verified” mark next to it.', 'Ձեր անվան կողքին այժմ կա «Ստուգված է» նշանը։'],
  [/^unverified$/, 'Если есть вопросы, напишите в поддержку HealKap.', 'If you have questions, write to HealKap support.', 'Հարցերի դեպքում գրեք HealKap-ի աջակցությանը։'],
  [/^profile_approved$/, 'HealKap проверил и применил новые данные и фото.', 'HealKap checked and applied your new details and photo.', 'HealKap-ը ստուգել և կիրառել է նոր տվյալները և լուսանկարը։'],
  [/^profile_approved$/, 'HealKap проверил и применил новое фото.', 'HealKap checked and applied your new photo.', 'HealKap-ը ստուգել և կիրառել է նոր լուսանկարը։'],
  [/^profile_approved$/, 'HealKap проверил и применил новые данные.', 'HealKap checked and applied your new details.', 'HealKap-ը ստուգել և կիրառել է նոր տվյալները։'],
  [/^profile_approved$/, 'Администрация HealKap обновила данные вашего профиля.', 'The HealKap administration updated your profile details.', 'HealKap-ի ադմինիստրացիան թարմացրել է ձեր պրոֆիլի տվյալները։'],
  [/^coin_invite$/, 'За приглашение: {1}', 'For an invitation: {1}', 'Հրավերի համար՝ {1}'],
  [/^coin_welcome$/, 'За регистрацию по приглашению: {1}', 'For signing up by invitation: {1}', 'Հրավերով գրանցվելու համար՝ {1}'],
  [/^coin_adjust$/, 'Изменение: {1}. Причина: {2}', 'Change: {1}. Reason: {2}', 'Փոփոխություն՝ {1}։ Պատճառը՝ {2}'],
  [/^plan_changed$/, 'Теперь у вас «{p}». Ваши данные сохранены.', 'You are now on “{p}”. Your data is saved.', 'Այժմ ձեզ մոտ «{p}» է։ Ձեր տվյալները պահպանված են։'],
  [/^plan_changed$/, '«{p}» действует до {1}.', '“{p}” is active until {1}.', '«{p}»-ը գործում է մինչև {1}։'],
  [/^plan_changed$/, 'Ваш тариф: «{p}» с {1}.', 'Your plan: “{p}” from {1}.', 'Ձեր սակագինը՝ «{p}», սկսած {1}։'],
  [/^plan_changed$/, 'Ваш тариф: «{p}».', 'Your plan: “{p}”.', 'Ձեր սակագինը՝ «{p}»։'],
  [/^diploma_approved$/, '«{1}» теперь виден пациентам на вашей странице.', '“{1}” is now visible to patients on your page.', '«{1}» այժմ տեսանելի է պացիենտներին ձեր էջում։'],
  [/^(diploma_rejected|product_rejected|product_deleted)$/, '«{1}». Причина: {2}', '“{1}”. Reason: {2}', '«{1}»։ Պատճառը՝ {2}'],
  [/^clinic_prices$/, 'Новые цены уже действуют в записях. На странице медцентра они появятся после проверки.', 'The new prices already apply to appointments. They will appear on the medical center page after a check.', 'Նոր գներն արդեն գործում են գրանցումներում։ Բժշկական կենտրոնի էջում դրանք կհայտնվեն ստուգումից հետո։'],
  [/^clinic_services$/, '{1}. Всего услуг: {2}. Врач, который их оказывал, больше не работает в медцентре. Назначьте другого в разделе «Услуги и цены».', '{1}. Services in total: {2}. The doctor who provided them no longer works at the medical center. Assign another one in “Services and prices”.', '{1}։ Ընդհանուր ծառայություններ՝ {2}։ Դրանք մատուցող բժիշկն այլևս չի աշխատում բժշկական կենտրոնում։ Նշանակեք մեկ ուրիշին «Ծառայություններ և գներ» բաժնում։'],
  [/^workplace_(request|invite)$/, '{1}. Подтвердите или отклоните в разделе «Моя страница».', '{1}. Confirm or decline in “My page”.', '{1}։ Հաստատեք կամ մերժեք «Իմ էջը» բաժնում։'],
  [/^workplace_accepted$/, '{1}. Осталась проверка HealKap.', '{1}. The HealKap check is the last step.', '{1}։ Մնացել է HealKap-ի ստուգումը։'],
  [/^workplace_approved$/, '{1} теперь на вашей странице, а вы на странице медцентра.', '{1} is now on your page, and you are on the medical center page.', '{1} այժմ ձեր էջում է, իսկ դուք՝ բժշկական կենտրոնի էջում։'],
  [/^workplace_approved$/, '{1} теперь на странице медцентра.', '{1} is now on the medical center page.', '{1} այժմ բժշկական կենտրոնի էջում է։'],
  [/^workplace_rejected$/, '{1} и {2}. Причина: {3}', '{1} and {2}. Reason: {3}', '{1} և {2}։ Պատճառը՝ {3}'],
  [/^product_approved$/, '«{1}». В витрине новая версия.', '“{1}”. The new version is in the store.', '«{1}»։ Ցուցափեղկում նոր տարբերակն է։'],
  [/^product_approved$/, '«{1}» прошёл проверку и виден покупателям.', '“{1}” passed the check and is visible to buyers.', '«{1}» անցել է ստուգումը և տեսանելի է գնորդներին։'],
  [/^product_approved$/, '«{1}». Блокировка снята.', '“{1}”. The block has been lifted.', '«{1}»։ Արգելափակումը հանված է։'],
  [/^product_blocked$/, '«{1}». Причина: {2}. Исправьте товар, и он снова уйдёт на проверку.', '“{1}”. Reason: {2}. Fix the product and it will be checked again.', '«{1}»։ Պատճառը՝ {2}։ Ուղղեք ապրանքը, և այն կրկին կուղարկվի ստուգման։'],
  [/^appt_paused$/, '{1}. Запись пока в силе. Если время или врач изменятся, медцентр сообщит.', '{1}. The appointment still stands for now. The medical center will tell you if the time or doctor changes.', '{1}։ Գրանցումն առայժմ ուժի մեջ է։ Եթե ժամը կամ բժիշկը փոխվի, բժշկական կենտրոնը կտեղեկացնի։'],
  [/^appt_paused$/, '{1}. Запись пока в силе. Если доступ не вернётся за сутки до приёма, она отменится сама.', '{1}. The appointment still stands for now. If access is not restored a day before the visit, it will be cancelled automatically.', '{1}։ Գրանցումն առայժմ ուժի մեջ է։ Եթե հասանելիությունը չվերականգնվի ընդունելությունից մեկ օր առաջ, այն ինքնաբերաբար կչեղարկվի։'],
  [/^appt_paused$/, '{1}. Запись в силе. Перенесите её к другому врачу или отмените, если приёма не будет.', '{1}. The appointment still stands. Move it to another doctor, or cancel it if the visit will not take place.', '{1}։ Գրանցումն ուժի մեջ է։ Տեղափոխեք այն այլ բժշկի մոտ կամ չեղարկեք, եթե ընդունելություն չի լինի։'],
  [/^appt_paused$/, '{1}. Запись остаётся в силе.', '{1}. The appointment still stands.', '{1}։ Գրանցումը մնում է ուժի մեջ։'],
  [/^appt_paused$/, '{1}. Уточните приём в лаборатории.', '{1}. Please check the visit with the laboratory.', '{1}։ Ճշտեք այցը լաբորատորիայում։'],
  [/^appt_paused$/, '{1}. Уточните приём в медцентре.', '{1}. Please check the visit with the medical center.', '{1}։ Ճշտեք ընդունելությունը բժշկական կենտրոնում։'],
  [/^program_old$/, 'Откройте healk.site/clinic в браузере, войдите, выберите «Настройки» и нажмите «Скачать для Windows». Новую версию ставьте поверх, дальше программа сама сообщит об обновлениях.', 'Open healk.site/clinic in a browser, sign in, choose “Settings” and press “Download for Windows”. Install the new version over the old one, after that the program will tell you about updates itself.', 'Բրաուզերում բացեք healk.site/clinic, մուտք գործեք, ընտրեք «Կարգավորումներ» և սեղմեք «Ներբեռնել Windows-ի համար»։ Նոր տարբերակը տեղադրեք հնի վրա, այնուհետև ծրագիրն ինքը կտեղեկացնի թարմացումների մասին։'],
  [/^workplace_removed$/, '{1}. Отменено записей: {2}', '{1}. Appointments cancelled: {2}', '{1}։ Չեղարկված գրանցումներ՝ {2}'],
  [/^clinic_greeting$/, '{1}. Желаем вам крепкого здоровья, радости и добрых дней.', '{1}. We wish you good health, joy and happy days.', '{1}։ Մաղթում ենք ձեզ ամուր առողջություն, ուրախություն և բարի օրեր։'],
  [/^clinic_greeting$/, '{1}. Пусть новый год принесёт вам здоровье, спокойствие и радость.', '{1}. May the new year bring you health, peace and joy.', '{1}։ Թող նոր տարին ձեզ առողջություն, խաղաղություն և ուրախություն բերի։'],
  [/^clinic_greeting$/, '{1}. Желаем вам здоровья, тепла и весеннего настроения.', '{1}. We wish you health, warmth and a bright spring mood.', '{1}։ Մաղթում ենք ձեզ առողջություն, ջերմություն և գարնանային տրամադրություն։'],
  [/^clinic_greeting$/, '{1}. Берегите себя и своих близких. Желаем вам крепкого здоровья.', '{1}. Take care of yourself and your loved ones. We wish you good health.', '{1}։ Հոգ տարեք ձեր և ձեր հարազատների մասին։ Մաղթում ենք ձեզ ամուր առողջություն։'],
  // Имя не указано: вместо него стоит наше слово.
  [/^appt_/, 'Пациент · {1}', 'Patient · {1}', 'Պացիենտ · {1}'],
  [/^appt_/, 'Врач · {1}', 'Doctor · {1}', 'Բժիշկ · {1}'],
  [/^(comment_reply|post_comment)$/, 'Пользователь: {1}', 'User: {1}', 'Օգտատեր՝ {1}'],
  [/^post_like$/, 'Пользователь и ещё {1}', 'User and {1} more', 'Օգտատեր և ևս {1}'],
  [/^post_like$/, 'Пользователь', 'User', 'Օգտատեր'],
  [/^post_like$/, '{1} и ещё {2}', '{1} and {2} more', '{1} և ևս {2}'],
];
const WORDS = { 'Входящий видеозвонок': ['Incoming video call', 'Մուտքային տեսազանգ'], 'Входящий звонок': ['Incoming call', 'Մուտքային զանգ'] };

const col = (lang) => (lang === 'en' ? 0 : 1);
const compile = ([ru, ...to]) => ({ ru, to, re: new RegExp('^' + ru.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w\}/g, '([^]+?)') + '$'), keys: [...ru.matchAll(/\{(\w)\}/g)].map((m) => m[1]) });
const TITLES = TITLE.map(compile), BODIES = BODY.map(([kind, ...r]) => ({ kind, ...compile(r) }));

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const SHORT = /(\d{1,2}) (янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)[а-я]*\.?, (\d\d:\d\d)/g;
/** «24 дек., 14:30» → «24 Dec, 14:30»; «01.02.2027» → «1 February 2027». */
const dates = (s, lang) => s.replace(SHORT, (_, d, m, t) => `${new Intl.DateTimeFormat(LOCALE[lang], { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, MONTHS.indexOf(m), +d))}, ${t}`);
const day = (s, lang) => { const m = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(s); return m ? new Intl.DateTimeFormat(LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(+m[3], m[2] - 1, +m[1])) : s; };

function apply(row, s, lang) {
  const m = row.re.exec(s); if (!m) return null;
  const args = Object.fromEntries(row.keys.map((k, i) => [k, k === 'p' ? m[i + 1] : day(m[i + 1], lang)]));
  return row.to[col(lang)].replace(/\{(\w)\}/g, (_, k) => args[k]);
}

// Уведомления, которые лежат в базе с прежними словами: людям показываем HealKap вместо «модератор».
const WAS = [
  [/^Комментарий скрыт модератором$/, 'HealKap скрыл комментарий'], [/^Пост снят модератором$/, 'HealKap снял пост'], [/^Товар снят модератором$/, 'HealKap снял товар'],
  [/^Место работы не подтверждено модератором$/, 'HealKap не подтвердил место работы'], [/^Модератор проверил и применил /, 'HealKap проверил и применил '],
  [/Осталась проверка модератором HealKap\.$/, 'Осталась проверка HealKap.'],
];
const fresh = (s) => WAS.reduce((a, [re, to]) => a.replace(re, to), s || '');
const OWN = /^(comment_hidden|post_|product_|workplace_|profile_approved)/;

/** Уведомление { kind, title, body } на языке человека. То, что написали люди (и сам HealKap, kind system), не переводится. */
export function localize(n, lang) {
  if (OWN.test(n.kind)) n = { ...n, title: fresh(n.title), body: fresh(n.body) };
  if (lang === 'ru' || n.kind === 'system') return n;
  let title = n.title, body = n.body || '';
  for (const r of TITLES) { const t = apply(r, title, lang); if (t !== null) { title = t; break; } }
  for (const r of BODIES) if (r.kind.test(n.kind)) { const t = apply(r, body, lang); if (t !== null) { body = t; break; } }
  if (n.kind.startsWith('appt_')) body = dates(body, lang).split(' · ').map((x, i) => (i > 1 ? serviceText(x, lang) : x)).join(' · ');   // «кто · когда · услуга»
  return { ...n, title, body };
}
// Уведомление одной строкой: «Имя: что случилось. Подробности». Без «(-а)»: род человека мы не знаем.
const LIKED = { ru: 'нравится ваш пост', en: 'liked your post', hy: 'հավանել է ձեր գրառումը' };
/**
 * Части строки «Уведомлений» из уже переведённого уведомления: who жирным, what и rest обычным.
 * who: null, когда событие от HealKap или имя нельзя отделить от текста: тогда жирным идёт заголовок.
 */
export function lineOf(n, lang) {
  const body = n.body || '', own = { who: null, what: n.title, rest: body };
  if (n.kind === 'post_like') return body ? { who: body, what: LIKED[lang], rest: '' } : own;
  if (!n.who) return own;
  const rest = body.startsWith(n.who) ? body.slice(n.who.length).replace(/^(\s·\s|:\s|[.։]\s?)/, '') : body;
  if (/^\s/.test(rest)) return own;   // «Med теперь на вашей странице»: имя внутри фразы
  const what = /^(HealKap|HK|SMS)/.test(n.title) || n.kind === 'clinic_greeting' ? n.title : n.title.charAt(0).toLowerCase() + n.title.slice(1);
  return { who: n.who, what, rest };
}
/** Наше слово в push о звонке. */
export const word = (ru, lang) => (lang === 'ru' ? ru : WORDS[ru]?.[col(lang)] || ru);
