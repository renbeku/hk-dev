// Тексты писем на трёх языках (выбор языка: lang.js). Каждое письмо: { subject, text } без обращения и подписи, их добавляет letter.
import { serviceText, whenLong } from './lang.js';

const lines = (...l) => l.filter(Boolean).join('\n');

const ru = {
  letter: (text, site) => `Здравствуйте!\n\n${text}\n\nHealKap · ${site}\nЭто автоматическое письмо, отвечать на него не нужно.\n`,
  notice: (n) => ({ subject: n.title.toLowerCase(), text: `${n.title}.\n${n.body}\n\nПодробности в приложении HealKap.` }),
  remind: (a) => ({ subject: 'напоминание о записи', text: a.lab ? lines(`Напоминаем: вы записаны на анализы, ${a.doctor}, ${whenLong(a.at, a.tz, 'ru')}.`, a.address && `Адрес: ${a.address}.`, 'Список анализов и подготовка к ним есть в приложении (Записи).') : lines(`Напоминаем: вы записаны к ${a.doctor} на ${whenLong(a.at, a.tz, 'ru')}.`, a.service && `Услуга: ${a.service}.`, a.address && `Адрес: ${a.address}.`) +
    (a.lab ? '' : '\n\nЕсли планы изменились, отмените или перенесите запись в приложении: так время освободится для других.') }),
  booked: (a) => ({ subject: a.lab ? 'вы записаны на анализы' : 'вы записаны на приём', text: a.lab ? lines(`Вы записаны на анализы, ${a.doctor}, ${whenLong(a.at, a.tz, 'ru')}.`, a.address && `Адрес: ${a.address}.`, 'Список анализов и подготовка к ним есть в приложении (Записи). Там же запись можно отменить. За сутки пришлём напоминание.') : lines(`Вы записаны к ${a.doctor || 'врачу'} на ${whenLong(a.at, a.tz, 'ru')}.`, a.clinic && `Медцентр: ${a.clinic}.`, a.service && `Услуга: ${a.service}.`, a.address && `Адрес: ${a.address}.`) +
    (a.lab ? '' : `\n\nЗа сутки до приёма пришлём напоминание. Отменить${a.clinic ? '' : ' или перенести'} запись можно в приложении (Записи).`) }),
  where: (d) => `Устройство: ${d.device || 'устройство'}\nIP: ${d.ip}\nВремя: ${whenLong(new Date(), undefined, 'ru')}`,
  newDevice: (d) => ({ subject: 'вход с нового устройства', text: `В ваш аккаунт вошли с нового устройства.\n\n${ru.where(d)}\n\n` +
    'Если это были вы, ничего делать не нужно.\nЕсли нет, сразу смените пароль в приложении (Настройки → Пароль и безопасность) и завершите другие сеансы.' }),
  notYou: 'Если это были не вы, восстановите пароль по почте на странице входа и напишите в поддержку HealKap.',
  pwChanged: (d) => ({ subject: 'пароль изменён', text: `Пароль вашего аккаунта изменён в приложении. Остальные сеансы завершены.\n\n${ru.where(d)}\n\n${ru.notYou}` }),
  pwReset: (d) => ({ subject: 'пароль восстановлен', text: `Пароль вашего аккаунта задан заново по ссылке из письма. Все сеансы завершены, войдите с новым паролем.\n\n${ru.where(d)}\n\n${ru.notYou}` }),
  emailChanged: (mask) => ({ subject: 'почта аккаунта изменена', text: `Почта для входа и восстановления пароля изменена на ${mask}.\n\nЕсли вы этого не делали, срочно напишите в поддержку HealKap.` }),
  loginCode: (code, min) => ({ subject: 'код для входа', text: `Ваш код: ${code}\n\nВведите его там, где запросили вход или регистрацию. Код действует ${min} минут.\nНикому его не сообщайте, сотрудники HealKap код не спрашивают.\n\nЕсли код запросили не вы, ничего делать не нужно.` }),
  confirmCode: (code, min) => ({ subject: 'код подтверждения', text: `Ваш код: ${code}\n\nИм подтверждается важное действие в вашем аккаунте. Код действует ${min} минут.\nНикому его не сообщайте, сотрудники HealKap код не спрашивают.\n\nЕсли вы ничего не подтверждали, в вашем аккаунте кто-то есть: завершите другие сеансы в настройках и напишите в поддержку HealKap.` }),
  newPasskey: (d) => ({ subject: 'добавлен ключ для входа', text: `В ваш аккаунт добавлен новый ключ. Теперь с ним можно войти без кода из письма.\n\n${ru.where(d)}\n\nЕсли это были не вы, удалите ключ в настройках, завершите другие сеансы и напишите в поддержку HealKap.` }),
  resetLink: (login, link) => ({ subject: 'восстановление пароля', text: `Здравствуйте!\n\nПоступил запрос (возможно, от вас) на смену пароля аккаунта HealKap @${login}.\nЧтобы задать новый пароль, откройте ссылку в течение 30 минут:\n\n${link}\n\nЕсли это были не вы, ничего не делайте: пароль останется прежним.\n` }),
  important: (text) => ({ subject: 'важное сообщение', text: (text || 'Вам пришло сообщение с вложением.') + '\n\nСообщение также в приложении HealKap, в чате «HealKap».' }),
};

const en = {
  letter: (text, site) => `Hello!\n\n${text}\n\nHealKap · ${site}\nThis is an automatic email, please do not reply.\n`,
  notice: (n) => ({ subject: n.title, text: `${n.title}.\n${n.body}\n\nSee the HealKap app for details.` }),
  remind: (a) => ({ subject: 'appointment reminder', text: a.lab ? lines(`This is a reminder of your visit for tests at ${a.doctor} on ${whenLong(a.at, a.tz, 'en')}.`, a.address && `Address: ${a.address}.`, 'The list of tests and how to prepare are in the app (Appointments).') : lines(`This is a reminder of your appointment with ${a.doctor} on ${whenLong(a.at, a.tz, 'en')}.`, a.service && `Service: ${serviceText(a.service, 'en')}.`, a.address && `Address: ${a.address}.`) +
    (a.lab ? '' : '\n\nIf your plans have changed, cancel or reschedule the appointment in the app so that others can use the time.') }),
  booked: (a) => ({ subject: 'your appointment is booked', text: a.lab ? lines(`You are booked for tests at ${a.doctor} on ${whenLong(a.at, a.tz, 'en')}.`, a.address && `Address: ${a.address}.`, 'The list of tests and how to prepare are in the app (Appointments). You can cancel there too. We will send a reminder the day before.') : lines(`You have an appointment with ${a.doctor || 'the doctor'} on ${whenLong(a.at, a.tz, 'en')}.`, a.clinic && `Medical center: ${a.clinic}.`, a.service && `Service: ${serviceText(a.service, 'en')}.`, a.address && `Address: ${a.address}.`) +
    (a.lab ? '' : `\n\nWe will send a reminder the day before. You can cancel${a.clinic ? '' : ' or reschedule'} the appointment in the app (Appointments).`) }),
  where: (d) => `Device: ${d.device || 'unknown'}\nIP: ${d.ip}\nTime: ${whenLong(new Date(), undefined, 'en')}`,
  newDevice: (d) => ({ subject: 'sign in from a new device', text: `Someone signed in to your account from a new device.\n\n${en.where(d)}\n\n` +
    'If this was you, there is nothing to do.\nIf not, change your password in the app right away (Settings → Password & security) and end the other sessions.' }),
  notYou: 'If this was not you, recover your password by email on the sign in page and write to HealKap support.',
  pwChanged: (d) => ({ subject: 'password changed', text: `Your account password was changed in the app. All other sessions have been ended.\n\n${en.where(d)}\n\n${en.notYou}` }),
  pwReset: (d) => ({ subject: 'password reset', text: `Your account password was reset using the link from the email. All sessions have been ended, sign in with the new password.\n\n${en.where(d)}\n\n${en.notYou}` }),
  emailChanged: (mask) => ({ subject: 'account email changed', text: `The email for signing in and password recovery was changed to ${mask}.\n\nIf you did not do this, write to HealKap support right away.` }),
  loginCode: (code, min) => ({ subject: 'your sign in code', text: `Your code: ${code}\n\nEnter it where you asked to sign in or register. The code is valid for ${min} minutes.\nDo not share it with anyone, HealKap staff never ask for the code.\n\nIf you did not request it, there is nothing to do.` }),
  confirmCode: (code, min) => ({ subject: 'confirmation code', text: `Your code: ${code}\n\nIt confirms an important action in your account. The code is valid for ${min} minutes.\nDo not share it with anyone, HealKap staff never ask for the code.\n\nIf you were not confirming anything, someone else is in your account: end the other sessions in Settings and write to HealKap support.` }),
  newPasskey: (d) => ({ subject: 'sign in key added', text: `A new key was added to your account. It can now be used to sign in without an email code.\n\n${en.where(d)}\n\nIf this was not you, delete the key in Settings, end the other sessions and write to HealKap support.` }),
  resetLink: (login, link) => ({ subject: 'password recovery', text: `Hello!\n\nWe received a request (possibly from you) to change the password of the HealKap account @${login}.\nTo set a new password, open this link within 30 minutes:\n\n${link}\n\nIf this was not you, do nothing: your password will stay the same.\n` }),
  important: (text) => ({ subject: 'important message', text: (text || 'You have received a message with an attachment.') + '\n\nThe message is also in the HealKap app, in the “HealKap” chat.' }),
};

const hy = {
  letter: (text, site) => `Բարև ձեզ։\n\n${text}\n\nHealKap · ${site}\nՍա ավտոմատ նամակ է, պատասխանել պետք չէ։\n`,
  notice: (n) => ({ subject: n.title, text: `${n.title}։\n${n.body}\n\nՄանրամասները՝ HealKap հավելվածում։` }),
  remind: (a) => ({ subject: 'գրանցման հիշեցում', text: a.lab ? lines(`Հիշեցնում ենք, որ գրանցված եք անալիզների համար։\nԼաբորատորիա՝ ${a.doctor}\nԺամանակը՝ ${whenLong(a.at, a.tz, 'hy')}`, a.address && `Հասցե՝ ${a.address}`, 'Անալիզների ցանկը և նախապատրաստումը հավելվածում են (Գրանցումներ)։') : lines(`Հիշեցնում ենք ձեր ընդունելության մասին։\nԲժիշկ՝ ${a.doctor}\nԺամանակը՝ ${whenLong(a.at, a.tz, 'hy')}`, a.service && `Ծառայություն՝ ${serviceText(a.service, 'hy')}`, a.address && `Հասցե՝ ${a.address}`) +
    (a.lab ? '' : '\n\nԵթե ձեր պլանները փոխվել են, չեղարկեք կամ տեղափոխեք գրանցումը հավելվածում, որպեսզի ժամն ազատվի ուրիշների համար։') }),
  booked: (a) => ({ subject: 'դուք գրանցված եք ընդունելության', text: a.lab ? lines(`Դուք գրանցված եք անալիզների համար։\nԼաբորատորիա՝ ${a.doctor}\nԺամանակը՝ ${whenLong(a.at, a.tz, 'hy')}`, a.address && `Հասցե՝ ${a.address}`, 'Անալիզների ցանկը և նախապատրաստումը հավելվածում են (Գրանցումներ)։ Այնտեղ կարող եք նաև չեղարկել գրանցումը։ Մեկ օր առաջ հիշեցում կուղարկենք։') : lines('Դուք գրանցված եք ընդունելության։', a.doctor && `Բժիշկ՝ ${a.doctor}`, `Ժամանակը՝ ${whenLong(a.at, a.tz, 'hy')}`, a.clinic && `Բժշկական կենտրոն՝ ${a.clinic}`, a.service && `Ծառայություն՝ ${serviceText(a.service, 'hy')}`, a.address && `Հասցե՝ ${a.address}`) +
    (a.lab ? '' : `\n\nԸնդունելությունից մեկ օր առաջ հիշեցում կուղարկենք։ Գրանցումը կարող եք չեղարկել${a.clinic ? '' : ' կամ տեղափոխել'} հավելվածում (Գրանցումներ)։`) }),
  where: (d) => `Սարք՝ ${d.device || 'անհայտ'}\nIP՝ ${d.ip}\nԺամանակը՝ ${whenLong(new Date(), undefined, 'hy')}`,
  newDevice: (d) => ({ subject: 'մուտք նոր սարքից', text: `Ձեր հաշիվ մուտք են գործել նոր սարքից։\n\n${hy.where(d)}\n\n` +
    'Եթե դա դուք էիք, ոչինչ անել պետք չէ։\nԵթե ոչ, անմիջապես փոխեք գաղտնաբառը հավելվածում (Կարգավորումներ → Գաղտնաբառ և անվտանգություն) և ավարտեք մյուս սեանսները։' }),
  notYou: 'Եթե դա դուք չէիք, վերականգնեք գաղտնաբառը էլ. փոստով մուտքի էջում և գրեք HealKap-ի աջակցությանը։',
  pwChanged: (d) => ({ subject: 'գաղտնաբառը փոխվել է', text: `Ձեր հաշվի գաղտնաբառը փոխվել է հավելվածում։ Մյուս սեանսներն ավարտված են։\n\n${hy.where(d)}\n\n${hy.notYou}` }),
  pwReset: (d) => ({ subject: 'գաղտնաբառը վերականգնվել է', text: `Ձեր հաշվի գաղտնաբառը նորից սահմանվել է նամակի հղումով։ Բոլոր սեանսներն ավարտված են, մուտք գործեք նոր գաղտնաբառով։\n\n${hy.where(d)}\n\n${hy.notYou}` }),
  emailChanged: (mask) => ({ subject: 'հաշվի էլ. փոստը փոխվել է', text: `Մուտքի և գաղտնաբառի վերականգնման էլ. փոստը փոխվել է՝ ${mask}\n\nԵթե դա դուք չեք արել, անմիջապես գրեք HealKap-ի աջակցությանը։` }),
  loginCode: (code, min) => ({ subject: 'մուտքի կոդ', text: `Ձեր կոդը՝ ${code}\n\nՄուտքագրեք այն այնտեղ, որտեղ պահանջել եք մուտք կամ գրանցում։ Կոդը գործում է ${min} րոպե։\nՈչ ոքի մի հայտնեք այն, HealKap-ի աշխատակիցները կոդը չեն հարցնում։\n\nԵթե կոդը դուք չեք պահանջել, ոչինչ անել պետք չէ։` }),
  confirmCode: (code, min) => ({ subject: 'հաստատման կոդ', text: `Ձեր կոդը՝ ${code}\n\nԱյն հաստատում է կարևոր գործողություն ձեր հաշվում։ Կոդը գործում է ${min} րոպե։\nՈչ ոքի մի հայտնեք այն, HealKap-ի աշխատակիցները կոդը չեն հարցնում։\n\nԵթե դուք ոչինչ չեք հաստատել, ձեր հաշվում ուրիշ մարդ կա. ավարտեք մյուս սեանսները կարգավորումներում և գրեք HealKap-ի աջակցությանը։` }),
  newPasskey: (d) => ({ subject: 'ավելացվել է մուտքի բանալի', text: `Ձեր հաշվին ավելացվել է նոր բանալի։ Այժմ դրանով կարելի է մուտք գործել առանց նամակի կոդի։\n\n${hy.where(d)}\n\nԵթե դա դուք չէիք, ջնջեք բանալին կարգավորումներում, ավարտեք մյուս սեանսները և գրեք HealKap-ի աջակցությանը։` }),
  resetLink: (login, link) => ({ subject: 'գաղտնաբառի վերականգնում', text: `Բարև ձեզ։\n\nՍտացվել է HealKap-ի @${login} հաշվի գաղտնաբառը փոխելու հարցում (հնարավոր է՝ ձեզնից)։\nՆոր գաղտնաբառ սահմանելու համար 30 րոպեի ընթացքում բացեք հղումը՝\n\n${link}\n\nԵթե դա դուք չէիք, ոչինչ մի արեք՝ գաղտնաբառը կմնա նույնը։\n` }),
  important: (text) => ({ subject: 'կարևոր հաղորդագրություն', text: (text || 'Դուք ստացել եք կցորդով հաղորդագրություն։') + '\n\nՀաղորդագրությունը նաև HealKap հավելվածում է՝ «HealKap» զրույցում։' }),
};

export const MAIL = { ru, en, hy };
