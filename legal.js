/* HealKap: «Условия использования» и «Политика конфиденциальности».
   Тексты на русском, английском и армянском; на остальных языках показывается английский вариант.
   Открываются по кнопке с атрибутом data-legal="terms" или data-legal="privacy" (экран входа, настройки). */
(function () {
  'use strict';
  const DATE = { ru: 'Редакция от 20 декабря 2026 года', en: 'Version of 20 December 2026', hy: 'Խմբագրություն՝ 2026 թվականի դեկտեմբերի 20' };

  const TERMS = {
    ru: { t: 'Условия использования', s: [
      ['1. Общие положения', [
        'HealKap объединяет пациентов, врачей и медицинские центры: запись на приём, переписка, отзывы, публикации и маркетплейс товаров и чекапов.',
        'Регистрируясь в HealKap или пользуясь приложением, вы принимаете эти условия. Если вы с ними не согласны, не пользуйтесь приложением.']],
      ['2. Регистрация и аккаунт', [
        'Для регистрации обязательно указать номер телефона и адрес электронной почты. Это требование одинаково для всех: пациентов, врачей и медицинских центров. Аккаунт без телефона и почты создать нельзя, в том числе когда аккаунт создаёт администрация HealKap.',
        'Номер телефона и почта должны принадлежать вам и быть действующими. Один номер и одна почта могут быть привязаны только к одному аккаунту.',
        'Удалить номер телефона или почту из аккаунта нельзя. Их можно заменить на новые в разделе «Личные данные».',
        'Вы указываете о себе достоверные данные и сами отвечаете за сохранность логина и пароля. Ник аккаунта меняет только его владелец.']],
      ['3. Врачи и медицинские центры', [
        'Аккаунты врачей и медицинских центров проходят проверку администрацией HealKap. Врач подтверждает квалификацию документами, например дипломом.',
        'Врачи и медицинские центры отвечают за достоверность сведений о себе, об услугах и ценах.']],
      ['4. Медицинская помощь', [
        'HealKap не оказывает медицинских услуг. Услуги оказывают врачи и медицинские центры, и они отвечают за их качество.',
        'Материалы в приложении не заменяют очной консультации врача. В экстренной ситуации сразу звоните в службу экстренной помощи.']],
      ['5. Записи и заказы', [
        'Запись на приём и заказ в маркетплейсе оформляются между вами и врачом, медицинским центром или продавцом. Перенос и отмена проходят по их правилам, указанным в приложении.']],
      ['6. Правила поведения', [
        'Нельзя выдавать себя за другого человека, публиковать ложные сведения, оскорбления, спам и материалы, нарушающие закон или права других людей.',
        'Отзывы пишутся только о реальном опыте и не содержат чужих личных данных.']],
      ['7. Ограничение доступа', [
        'При нарушении этих условий администрация HealKap может скрыть материалы, ограничить или заблокировать аккаунт.']],
      ['8. Удаление аккаунта', [
        'Чтобы удалить аккаунт, отправьте заявку: «Настройки» → «Удалить аккаунт», или обратитесь в администрацию HealKap. Мы удалим аккаунт и связанные с ним данные, кроме тех, которые обязаны хранить по закону.']],
      ['9. Изменение условий', [
        'Мы можем обновлять эти условия. О существенных изменениях сообщим в приложении. Продолжая пользоваться HealKap после обновления, вы принимаете новую редакцию.']]
    ] },
    en: { t: 'Terms of Use', s: [
      ['1. General', [
        'HealKap brings patients, doctors and medical centers together: appointments, messaging, reviews, posts and a marketplace of products and checkups.',
        'By signing up for HealKap or using the app you accept these terms. If you do not agree with them, please do not use the app.']],
      ['2. Sign up and account', [
        'A phone number and an email address are required to sign up. This applies equally to everyone: patients, doctors and medical centers. An account cannot be created without a phone number and an email, including when the account is created by the HealKap administration.',
        'The phone number and email must belong to you and be valid. One phone number and one email can be linked to only one account.',
        'A phone number or email cannot be removed from an account. You can replace them with new ones in Personal details.',
        'You provide accurate information about yourself and are responsible for keeping your login and password safe. Only the account owner can change the account nickname.']],
      ['3. Doctors and medical centers', [
        'Doctor and medical center accounts are reviewed by the HealKap administration. A doctor confirms their qualification with documents such as a diploma.',
        'Doctors and medical centers are responsible for the accuracy of information about themselves, their services and prices.']],
      ['4. Medical care', [
        'HealKap does not provide medical services. Services are provided by doctors and medical centers, who are responsible for their quality.',
        'Content in the app does not replace an in person consultation with a doctor. In an emergency, call emergency services right away.']],
      ['5. Appointments and orders', [
        'An appointment or a marketplace order is made between you and the doctor, medical center or seller. Rescheduling and cancellation follow their rules shown in the app.']],
      ['6. Conduct', [
        'Do not impersonate other people or post false information, insults, spam or content that breaks the law or the rights of others.',
        'Reviews must describe real experience and must not contain other people\'s personal data.']],
      ['7. Restricting access', [
        'If these terms are broken, the HealKap administration may hide content, restrict or block the account.']],
      ['8. Deleting your account', [
        'To delete your account, send a request in Settings → Delete account, or contact the HealKap administration. We will delete the account and its data, except data we are required to keep by law.']],
      ['9. Changes to the terms', [
        'We may update these terms. We will notify you in the app about significant changes. By continuing to use HealKap after an update you accept the new version.']]
    ] },
    hy: { t: 'Օգտագործման պայմաններ', s: [
      ['1. Ընդհանուր դրույթներ', [
        'HealKap-ը միավորում է պացիենտներին, բժիշկներին և բժշկական կենտրոններին՝ ընդունելության գրանցում, նամակագրություն, կարծիքներ, հրապարակումներ և ապրանքների ու չեկափերի շուկա։',
        'Գրանցվելով HealKap-ում կամ օգտվելով հավելվածից՝ դուք ընդունում եք այս պայմանները։ Եթե համաձայն չեք, մի օգտվեք հավելվածից։']],
      ['2. Գրանցում և հաշիվ', [
        'Գրանցվելու համար պարտադիր է նշել հեռախոսահամար և էլ. փոստի հասցե։ Պահանջը նույնն է բոլորի համար՝ պացիենտների, բժիշկների և բժշկական կենտրոնների։ Առանց հեռախոսահամարի և էլ. փոստի հաշիվ ստեղծել հնարավոր չէ, այդ թվում, երբ հաշիվը ստեղծում է HealKap-ի ադմինիստրացիան։',
        'Հեռախոսահամարը և էլ. փոստը պետք է պատկանեն ձեզ և լինեն գործող։ Մեկ համարը և մեկ էլ. փոստը կարող են կապված լինել միայն մեկ հաշվի հետ։',
        'Հեռախոսահամարը կամ էլ. փոստը հաշվից հեռացնել հնարավոր չէ։ Դրանք կարելի է փոխարինել նորերով «Անձնական տվյալներ» բաժնում։',
        'Դուք ձեր մասին նշում եք հավաստի տվյալներ և ինքներդ եք պատասխանատու մուտքանվան և գաղտնաբառի պահպանության համար։ Հաշվի մականունը փոխում է միայն դրա տերը։']],
      ['3. Բժիշկներ և բժշկական կենտրոններ', [
        'Բժիշկների և բժշկական կենտրոնների հաշիվները ստուգվում են HealKap-ի ադմինիստրացիայի կողմից։ Բժիշկը որակավորումը հաստատում է փաստաթղթերով, օրինակ՝ դիպլոմով։',
        'Բժիշկները և բժշկական կենտրոնները պատասխանատու են իրենց, ծառայությունների և գների մասին տեղեկությունների հավաստիության համար։']],
      ['4. Բժշկական օգնություն', [
        'HealKap-ը բժշկական ծառայություններ չի մատուցում։ Ծառայությունները մատուցում են բժիշկները և բժշկական կենտրոնները, և նրանք են պատասխանատու դրանց որակի համար։',
        'Հավելվածի նյութերը չեն փոխարինում բժշկի առկա խորհրդատվությանը։ Արտակարգ իրավիճակում անմիջապես զանգահարեք շտապ օգնության ծառայություն։']],
      ['5. Գրանցումներ և պատվերներ', [
        'Ընդունելության գրանցումը և շուկայի պատվերը ձևակերպվում են ձեր և բժշկի, բժշկական կենտրոնի կամ վաճառողի միջև։ Տեղափոխումը և չեղարկումը կատարվում են նրանց կանոններով, որոնք նշված են հավելվածում։']],
      ['6. Վարքի կանոններ', [
        'Արգելվում է ներկայանալ այլ անձի անունից, հրապարակել կեղծ տեղեկություններ, վիրավորանքներ, սպամ և նյութեր, որոնք խախտում են օրենքը կամ այլ մարդկանց իրավունքները։',
        'Կարծիքները գրվում են միայն իրական փորձի մասին և չեն պարունակում այլ մարդկանց անձնական տվյալներ։']],
      ['7. Մուտքի սահմանափակում', [
        'Այս պայմանները խախտելու դեպքում HealKap-ի ադմինիստրացիան կարող է թաքցնել նյութերը, սահմանափակել կամ արգելափակել հաշիվը։']],
      ['8. Հաշվի հեռացում', [
        'Հաշիվը հեռացնելու համար ուղարկեք հայտ՝ «Կարգավորումներ» → «Ջնջել հաշիվը», կամ դիմեք HealKap-ի ադմինիստրացիային։ Մենք կհեռացնենք հաշիվը և դրա հետ կապված տվյալները, բացի նրանցից, որոնք պարտավոր ենք պահել օրենքով։']],
      ['9. Պայմանների փոփոխություն', [
        'Մենք կարող ենք թարմացնել այս պայմանները։ Էական փոփոխությունների մասին կտեղեկացնենք հավելվածում։ Թարմացումից հետո շարունակելով օգտվել HealKap-ից՝ դուք ընդունում եք նոր խմբագրությունը։']]
    ] }
  };

  const PRIVACY = {
    ru: { t: 'Политика конфиденциальности', s: [
      ['1. Какие данные мы собираем', [
        'Обязательно для всех ролей (пациент, врач, медицинский центр): номер телефона, адрес электронной почты, логин и пароль, имя или название, город.',
        'Пациенты также указывают дату рождения и пол. Врачи указывают специальность и загружают документы о квалификации. Медицинские центры указывают сведения об услугах и адресах.',
        'По желанию: фото профиля, публикации, отзывы. При пользовании приложением появляются записи на приём, заказы, сообщения, а также сведения об устройствах и входах для защиты аккаунта.']],
      ['2. Зачем нужны телефон и почта', [
        'Номер телефона и почта обязательны, потому что через них мы подтверждаем, что аккаунт принадлежит реальному человеку или организации, помогаем восстановить доступ, присылаем уведомления о записях и заказах и не допускаем повторных и поддельных аккаунтов.']],
      ['3. Как мы храним данные', [
        'Номер телефона и почта хранятся на сервере в зашифрованном виде. Ключа для их расшифровки на сервере нет. Для проверки, что номер или почта не заняты, хранится только необратимый отпечаток. В приложении показывается их частично скрытый вид.',
        'Пароль хранится только в виде необратимого хэша, его не видит никто, включая администрацию.',
        'Переписка защищена сквозным шифрованием: сообщения и вложения видите только вы и собеседник.']],
      ['4. Кто видит ваши данные', [
        'Профили врачей и медицинских центров публичны. Номер телефона и почта пациента не показываются в профиле и не публикуются.',
        'Врач или медицинский центр, к которому вы записались, видит сведения, нужные для приёма.',
        'Мы не продаём ваши данные. Передаём их третьим лицам только по требованию закона.']],
      ['5. Ваши права', [
        'Вы можете посмотреть и изменить свои данные в разделе «Личные данные». Телефон и почту можно заменить на новые, но не удалить.',
        'Вы можете завершить сеансы на других устройствах в настройках и попросить администрацию HealKap удалить аккаунт.']],
      ['6. Изменения политики', [
        'Мы можем обновлять эту политику. О существенных изменениях сообщим в приложении.']]
    ] },
    en: { t: 'Privacy Policy', s: [
      ['1. Data we collect', [
        'Required for all roles (patient, doctor, medical center): phone number, email address, login and password, name or organization name, city.',
        'Patients also provide date of birth and sex. Doctors provide their specialty and upload qualification documents. Medical centers provide details of their services and addresses.',
        'Optional: profile photo, posts, reviews. While you use the app, appointments, orders, messages and information about devices and sign ins are created to protect your account.']],
      ['2. Why phone and email are required', [
        'A phone number and email are required because we use them to confirm that the account belongs to a real person or organization, to help you regain access, to send notifications about appointments and orders, and to prevent duplicate and fake accounts.']],
      ['3. How we store data', [
        'Phone numbers and emails are stored on the server encrypted. The key to decrypt them is not kept on the server. To check that a phone number or email is not already taken, only an irreversible fingerprint is stored. The app shows them partly hidden.',
        'Passwords are stored only as an irreversible hash; nobody can see them, including the administration.',
        'Messages are protected by end to end encryption: only you and the other person can read messages and attachments.']],
      ['4. Who sees your data', [
        'Doctor and medical center profiles are public. A patient\'s phone number and email are not shown in the profile and are not published.',
        'The doctor or medical center you book with sees the information needed for the appointment.',
        'We do not sell your data. We share it with third parties only when required by law.']],
      ['5. Your rights', [
        'You can view and change your data in Personal details. Your phone number and email can be replaced with new ones but not removed.',
        'You can end sessions on other devices in Settings and ask the HealKap administration to delete your account.']],
      ['6. Changes to this policy', [
        'We may update this policy. We will notify you in the app about significant changes.']]
    ] },
    hy: { t: 'Գաղտնիության քաղաքականություն', s: [
      ['1. Ինչ տվյալներ ենք հավաքում', [
        'Պարտադիր է բոլոր դերերի համար (պացիենտ, բժիշկ, բժշկական կենտրոն)՝ հեռախոսահամար, էլ. փոստի հասցե, մուտքանուն և գաղտնաբառ, անուն կամ անվանում, քաղաք։',
        'Պացիենտները նշում են նաև ծննդյան ամսաթիվը և սեռը։ Բժիշկները նշում են մասնագիտությունը և վերբեռնում որակավորման փաստաթղթերը։ Բժշկական կենտրոնները նշում են ծառայությունների և հասցեների մասին տեղեկություններ։',
        'Ըստ ցանկության՝ պրոֆիլի լուսանկար, հրապարակումներ, կարծիքներ։ Հավելվածից օգտվելիս ստեղծվում են ընդունելության գրանցումներ, պատվերներ, հաղորդագրություններ, ինչպես նաև սարքերի և մուտքերի մասին տեղեկություններ՝ հաշիվը պաշտպանելու համար։']],
      ['2. Ինչու են պարտադիր հեռախոսը և էլ. փոստը', [
        'Հեռախոսահամարը և էլ. փոստը պարտադիր են, քանի որ դրանցով մենք հաստատում ենք, որ հաշիվը պատկանում է իրական անձի կամ կազմակերպության, օգնում ենք վերականգնել մուտքը, ուղարկում ենք ծանուցումներ գրանցումների և պատվերների մասին և թույլ չենք տալիս կրկնակի ու կեղծ հաշիվներ։']],
      ['3. Ինչպես ենք պահում տվյալները', [
        'Հեռախոսահամարը և էլ. փոստը սերվերում պահվում են գաղտնագրված։ Դրանք վերծանելու բանալին սերվերում չկա։ Ստուգելու համար, որ համարը կամ էլ. փոստը զբաղված չեն, պահվում է միայն անշրջելի հետք։ Հավելվածում դրանք ցուցադրվում են մասամբ թաքցված։',
        'Գաղտնաբառը պահվում է միայն անշրջելի հեշի տեսքով, այն ոչ ոք չի տեսնում, այդ թվում՝ ադմինիստրացիան։',
        'Նամակագրությունը պաշտպանված է ծայրից ծայր գաղտնագրմամբ՝ հաղորդագրությունները և կցորդները տեսնում եք միայն դուք և զրուցակիցը։']],
      ['4. Ով է տեսնում ձեր տվյալները', [
        'Բժիշկների և բժշկական կենտրոնների պրոֆիլները հրապարակային են։ Պացիենտի հեռախոսահամարը և էլ. փոստը պրոֆիլում չեն ցուցադրվում և չեն հրապարակվում։',
        'Բժիշկը կամ բժշկական կենտրոնը, որտեղ գրանցվել եք, տեսնում է ընդունելության համար անհրաժեշտ տեղեկությունները։',
        'Մենք չենք վաճառում ձեր տվյալները։ Երրորդ անձանց փոխանցում ենք միայն օրենքի պահանջով։']],
      ['5. Ձեր իրավունքները', [
        'Դուք կարող եք դիտել և փոխել ձեր տվյալները «Անձնական տվյալներ» բաժնում։ Հեռախոսահամարը և էլ. փոստը կարելի է փոխարինել նորերով, բայց ոչ հեռացնել։',
        'Կարգավորումներում կարող եք ավարտել այլ սարքերի աշխատաշրջանները և խնդրել HealKap-ի ադմինիստրացիային հեռացնել հաշիվը։']],
      ['6. Քաղաքականության փոփոխություն', [
        'Մենք կարող ենք թարմացնել այս քաղաքականությունը։ Էական փոփոխությունների մասին կտեղեկացնենք հավելվածում։']]
    ] }
  };

  const DOCS = { terms: TERMS, privacy: PRIVACY };
  const CLOSE = { ru: 'Закрыть', en: 'Close', hy: 'Փակել' };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lang = () => { const l = window.HK_LANG || 'ru'; return l === 'ru' || l === 'hy' ? l : 'en'; };

  let box = null, closeT = 0;
  function close() {
    if (!box || box.classList.contains('closing')) return;
    const b = box; b.classList.add('closing'); clearTimeout(closeT);
    closeT = setTimeout(() => { b.remove(); if (box === b) box = null; }, 280);
  }
  function open(kind) {
    const set = DOCS[kind]; if (!set) return;
    const L = lang(), d = set[L], X = esc(CLOSE[L]);
    if (box) box.remove();
    box = document.createElement('div');
    box.className = 'hk-legal'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    box.setAttribute('data-no-i18n', ''); box.lang = L;
    box.innerHTML = `<div class="lg-card">
      <div class="lg-head"><b>${esc(d.t)}</b><button class="lg-x" type="button" aria-label="${X}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>
      <div class="lg-body"><p class="lg-date">${esc(DATE[L])}</p>${d.s.map(([h, ps]) => `<h3>${esc(h)}</h3>${ps.map(p => `<p>${esc(p)}</p>`).join('')}`).join('')}</div>
      <div class="lg-foot"><button class="st-btn st-blue lg-ok" type="button">${X}</button></div>
    </div>`;
    document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box || e.target.closest('.lg-x,.lg-ok')) close(); });
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-legal]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); open(b.dataset.legal);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && box) close(); });
  window.hkLegal = open;
})();
