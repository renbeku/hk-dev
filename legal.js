/* HealKap: «Условия использования» и «Политика конфиденциальности».
   Тексты на русском, английском и армянском; на остальных языках показывается английский вариант.
   Открываются по кнопке с атрибутом data-legal="terms" или data-legal="privacy" (экран входа, настройки). */
(function () {
  'use strict';
  // Редакция документов: сервер хранит её вместе с согласием. Меняется вместе с DATE при каждой правке текстов.
  const VERSION = '2027-01-05';
  const DATE = { ru: 'Редакция от 5 января 2027 года', en: 'Version of 5 January 2027', hy: 'Խմբագրություն՝ 2027 թվականի հունվարի 5' };

  const TERMS = {
    ru: { t: 'Условия использования', s: [
      ['1. Общие положения', [
        'HealKap объединяет пациентов, врачей и медицинские центры: запись на приём, переписка, отзывы, публикации и раздел HealMarket с товарами и чекапами.',
        'Регистрируясь в HealKap или пользуясь приложением, вы принимаете эти условия. Если вы с ними не согласны, не пользуйтесь приложением.']],
      ['2. Регистрация и аккаунт', [
        'Для регистрации нужны логин и адрес электронной почты, который мы подтверждаем кодом из письма. Войти можно по коду из письма, по ключу входа на вашем устройстве или по паролю, если он у вас есть. Почта обязательна для всех: пациентов, врачей и медицинских центров, в том числе когда аккаунт создаёт администрация HealKap. Почта должна принадлежать вам и быть действующей. На одну почту можно завести по одному аккаунту каждого вида: пациент, врач, медицинский центр.',
        'Пациент может зарегистрироваться с 16 лет, врач с 18 лет.',
        'Новый аккаунт может сначала работать только для просмотра: в нём нельзя записываться, писать, звонить, заказывать и оставлять отзывы, а другие люди не могут написать вам, позвонить или записать вас. Что осталось сделать, видно в «Ленте». Аккаунт пациента открывается сам, когда подтверждена почта, заполнена анкета, загружено фото и создан ключ входа. Если устройство не умеет создавать ключ, он не нужен. Открытый аккаунт не означает, что HealKap подтвердил личность человека.',
        'При регистрации номер телефона у пациентов и врачей не запрашивается. Медицинский центр может сам записать номер своего пациента в своём учёте. Всё общение проходит внутри HealKap: переписка, звонки в приложении, записи и уведомления.',
        'Медицинский центр может указать номер телефона для связи на своей странице. Этот номер публичный, его изменение проходит проверку HealKap. Номер для связи есть также на странице HealKap.',
        'Удалить почту из аккаунта нельзя, её можно заменить на новую в разделе «Изменить данные».',
        'Вы указываете о себе достоверные данные и сами отвечаете за сохранность своей почты, пароля и устройств, на которых создан ключ входа. Ник аккаунта меняет только его владелец.']],
      ['3. Врачи и медицинские центры', [
        'Аккаунты врачей и медицинских центров проходят проверку администрацией HealKap. Врач подтверждает квалификацию документами, например дипломом.',
        'До одобрения анкеты врачу может быть доступен только просмотр: принимать записи, писать и звонить нельзя. Если анкету отклонили, мы сообщим причину, анкету можно исправить и отправить снова.',
        'Врачи и медицинские центры отвечают за достоверность сведений о себе, об услугах и ценах.',
        'Медицинский центр может поздравлять своих пациентов с днём рождения и праздниками. Рекламы, цен и предложений в поздравлениях быть не должно. Пациент может отказаться от них в любой момент, и центр не вправе обходить отказ.']],
      ['4. Медицинская помощь', [
        'HealKap не оказывает медицинских услуг. Услуги оказывают врачи и медицинские центры, и они отвечают за их качество.',
        'Материалы в приложении не заменяют очной консультации врача. В экстренной ситуации сразу звоните в службу экстренной помощи.']],
      ['5. Записи и заказы', [
        'Запись на приём и заказ в HealMarket оформляются между вами и врачом, медицинским центром или продавцом. Перенос и отмена проходят по их правилам, указанным в приложении.']],
      ['6. Подписка врача и медицинского центра', [
        'Врач и медицинский центр могут выбрать подписку в разделе «Настройки» → «Подписка». Что входит в каждую подписку и цены указаны там же. Пациенты пользуются HealKap без подписки.',
        'Бесплатный пробный период даётся один раз на аккаунт. Его срок указан в приложении перед началом, карта для него не нужна, и деньги за него не списываются. Закончить его можно раньше в том же разделе.',
        'После пробного периода подписка сама становится «Free». Ваши данные сохраняются, а возможности, которые в неё не входят, закрываются, пока подписка снова не станет действующей.',
        'Оплата в приложении пока не подключена. Когда она появится, мы заранее опубликуем здесь порядок оплаты, продления и возврата.']],
      ['7. Правила поведения', [
        'Нельзя выдавать себя за другого человека, публиковать ложные сведения, оскорбления, спам и материалы, нарушающие закон или права других людей.',
        'Отзывы пишутся только о реальном опыте и не содержат чужих личных данных.',
        'Общение пациентов, врачей и медицинских центров ведётся внутри HealKap. Не публикуйте личные номера телефонов в сообщениях, отзывах и публикациях.',
        'Любой пользователь HealKap (пациент, врач, медицинский центр) может найти другой аккаунт по точному нику и написать ему. Переписка с врачом или медицинским центром, у которых есть страница, начинается сразу. С остальными первое сообщение приходит как запрос: пока получатель его не принял, отправитель может прислать только одно текстовое сообщение, без вложений и звонков, а имена скрыты, видны лишь ник и фото. После принятия запроса оба могут писать и звонить друг другу. В настройках можно выключить входящие звонки, тогда вам можно только писать; а в меню переписки можно выключить звонки от конкретного собеседника. Любого собеседника можно заблокировать и пожаловаться на него в HealKap.']],
      ['8. Ограничение доступа', [
        'При нарушении этих условий администрация HealKap может скрыть материалы, ограничить или заблокировать аккаунт. При ограничении остаётся только просмотр, а записи, переписка, звонки, заказы и отзывы закрываются. Причину мы показываем в приложении.']],
      ['9. Удаление аккаунта', [
        'Чтобы удалить аккаунт, отправьте заявку: «Настройки» → «Удалить аккаунт», или обратитесь в администрацию HealKap. Мы удалим аккаунт и связанные с ним данные, кроме тех, которые обязаны хранить по закону.']],
      ['10. Изменение условий', [
        'Мы можем обновлять эти условия. О существенных изменениях сообщим в приложении. Продолжая пользоваться HealKap после обновления, вы принимаете новую редакцию.']]
    ] },
    en: { t: 'Terms of Use', s: [
      ['1. General', [
        'HealKap brings patients, doctors and medical centers together: appointments, messaging, reviews, posts and the HealMarket section with products and checkups.',
        'By signing up for HealKap or using the app you accept these terms. If you do not agree with them, please do not use the app.']],
      ['2. Sign up and account', [
        'To sign up you need a login and an email address, which we confirm with a code sent to it. You can sign in with a code from the email, with a sign in key on your device, or with a password if you have one. Email is required for everyone: patients, doctors and medical centers, including when the account is created by the HealKap administration. The email must belong to you and be valid. One email can have one account of each kind: patient, doctor, medical center.',
        'A patient can sign up from the age of 16, a doctor from the age of 18.',
        'A new account may be view only at first: you cannot book, write, call, order or leave reviews in it, and other people cannot write to you, call you or book you. The feed shows what is left to do. A patient account opens by itself once the email is confirmed, the profile is completed, a photo is uploaded and a sign in key is created. If the device cannot create a key, it is not needed. An open account does not mean that HealKap has confirmed the identity of the person.',
        'Patients and doctors are not asked for a phone number at sign up. A medical center may enter the number of its patient in its own records. All communication happens inside HealKap: messages, in app calls, appointments and notifications.',
        'A medical center may add a contact phone number to its page. This number is public and changes to it are reviewed by HealKap. The HealKap page also has a contact number.',
        'An email cannot be removed from an account. You can replace it with a new one in Edit details.',
        'You provide accurate information about yourself and are responsible for keeping your email, your password and the devices with your sign in key safe. Only the account owner can change the account nickname.']],
      ['3. Doctors and medical centers', [
        'Doctor and medical center accounts are reviewed by the HealKap administration. A doctor confirms their qualification with documents such as a diploma.',
        'Until the application is approved, a doctor may have view only access and cannot take appointments, write or call. If the application is rejected, we give the reason, and it can be corrected and sent again.',
        'Doctors and medical centers are responsible for the accuracy of information about themselves, their services and prices.',
        'A medical center may send its patients greetings on their birthday and on holidays. Greetings must not contain advertising, prices or offers. A patient can refuse them at any time, and the center may not get around the refusal.']],
      ['4. Medical care', [
        'HealKap does not provide medical services. Services are provided by doctors and medical centers, who are responsible for their quality.',
        'Content in the app does not replace an in person consultation with a doctor. In an emergency, call emergency services right away.']],
      ['5. Appointments and orders', [
        'An appointment or a HealMarket order is made between you and the doctor, medical center or seller. Rescheduling and cancellation follow their rules shown in the app.']],
      ['6. Doctor and medical center subscription', [
        'A doctor or medical center can choose a subscription in Settings → Subscription. What each subscription includes and its prices are shown there. Patients use HealKap without a subscription.',
        'The free trial is given once per account. Its length is shown in the app before it starts, no card is needed and no money is charged for it. You can end it early in the same section.',
        'After the trial the subscription becomes “Free” automatically. Your data is kept, and features that are not included are closed until a subscription is active again.',
        'Payment in the app is not connected yet. Before it becomes available we will publish the rules for payment, renewal and refunds here.']],
      ['7. Conduct', [
        'Do not impersonate other people or post false information, insults, spam or content that breaks the law or the rights of others.',
        'Reviews must describe real experience and must not contain other people\'s personal data.',
        'Patients, doctors and medical centers communicate inside HealKap. Do not post personal phone numbers in messages, reviews or posts.',
        'Any HealKap user (patient, doctor, medical center) can find another account by its exact nick and message it. A chat with a doctor or medical center that has a page starts right away. With everyone else the first message arrives as a request: until the recipient accepts it, the sender can send only one text message, with no attachments or calls, and names are hidden, only the nick and photo are visible. Once the request is accepted, both can message and call each other. In Settings you can turn off incoming calls, so people can only message you, and in the chat menu you can turn off calls from a specific person. Anyone can be blocked and reported to HealKap.']],
      ['8. Restricting access', [
        'If these terms are broken, the HealKap administration may hide content, restrict or block the account. A restricted account is view only: appointments, messages, calls, orders and reviews are closed. We show the reason in the app.']],
      ['9. Deleting your account', [
        'To delete your account, send a request in Settings → Delete account, or contact the HealKap administration. We will delete the account and its data, except data we are required to keep by law.']],
      ['10. Changes to the terms', [
        'We may update these terms. We will notify you in the app about significant changes. By continuing to use HealKap after an update you accept the new version.']]
    ] },
    hy: { t: 'Օգտագործման պայմաններ', s: [
      ['1. Ընդհանուր դրույթներ', [
        'HealKap-ը միավորում է պացիենտներին, բժիշկներին և բժշկական կենտրոններին՝ ընդունելության գրանցում, նամակագրություն, կարծիքներ, հրապարակումներ և HealMarket բաժինը՝ ապրանքներով ու չեկափերով։',
        'Գրանցվելով HealKap-ում կամ օգտվելով հավելվածից՝ դուք ընդունում եք այս պայմանները։ Եթե համաձայն չեք, մի օգտվեք հավելվածից։']],
      ['2. Գրանցում և հաշիվ', [
        'Գրանցվելու համար անհրաժեշտ են մուտքանուն և էլ. փոստի հասցե, որը մենք հաստատում ենք նամակի կոդով։ Մուտք գործել կարելի է նամակի կոդով, ձեր սարքի մուտքի բանալիով կամ գաղտնաբառով, եթե այն ունեք։ Էլ. փոստը պարտադիր է բոլորի համար՝ պացիենտների, բժիշկների և բժշկական կենտրոնների, այդ թվում, երբ հաշիվը ստեղծում է HealKap-ի ադմինիստրացիան։ Էլ. փոստը պետք է պատկանի ձեզ և լինի գործող։ Մեկ էլ. փոստով կարելի է ունենալ յուրաքանչյուր տեսակի մեկ հաշիվ՝ պացիենտ, բժիշկ, բժշկական կենտրոն։',
        'Պացիենտը կարող է գրանցվել 16 տարեկանից, բժիշկը՝ 18 տարեկանից։',
        'Նոր հաշիվը սկզբում կարող է աշխատել միայն դիտման համար․ դրանում հնարավոր չէ գրանցվել ընդունելության, գրել, զանգահարել, պատվիրել և կարծիքներ թողնել, իսկ այլ մարդիկ չեն կարող գրել ձեզ, զանգահարել կամ գրանցել ձեզ։ Թե ինչ է մնացել անել, երևում է «Ժապավենում»։ Պացիենտի հաշիվը բացվում է ինքնուրույն, երբ էլ. փոստը հաստատված է, հարցաթերթը լրացված է, լուսանկարը վերբեռնված է և մուտքի բանալին ստեղծված է։ Եթե սարքը չի կարող բանալի ստեղծել, այն պետք չէ։ Բաց հաշիվը չի նշանակում, որ HealKap-ը հաստատել է մարդու ինքնությունը։',
        'Գրանցվելիս պացիենտներից և բժիշկներից հեռախոսահամար չի պահանջվում։ Բժշկական կենտրոնը կարող է ինքը գրանցել իր պացիենտի համարը իր հաշվառման մեջ։ Ամբողջ հաղորդակցությունը տեղի է ունենում HealKap-ի ներսում՝ նամակագրություն, զանգեր հավելվածում, գրանցումներ և ծանուցումներ։',
        'Բժշկական կենտրոնը կարող է իր էջում նշել կապի հեռախոսահամար։ Այդ համարը հրապարակային է, դրա փոփոխությունը ստուգում է HealKap-ը։ Կապի համար կա նաև HealKap-ի էջում։',
        'Էլ. փոստը հաշվից հեռացնել հնարավոր չէ, այն կարելի է փոխարինել նորով «Փոխել տվյալները» բաժնում։',
        'Դուք ձեր մասին նշում եք հավաստի տվյալներ և ինքներդ եք պատասխանատու ձեր էլ. փոստի, գաղտնաբառի և մուտքի բանալի ունեցող սարքերի պահպանության համար։ Հաշվի մականունը փոխում է միայն դրա տերը։']],
      ['3. Բժիշկներ և բժշկական կենտրոններ', [
        'Բժիշկների և բժշկական կենտրոնների հաշիվները ստուգվում են HealKap-ի ադմինիստրացիայի կողմից։ Բժիշկը որակավորումը հաստատում է փաստաթղթերով, օրինակ՝ դիպլոմով։',
        'Մինչև հարցաթերթի հաստատումը բժշկին կարող է հասանելի լինել միայն դիտումը․ գրանցումներ ընդունել, գրել և զանգահարել հնարավոր չէ։ Եթե հարցաթերթը մերժվել է, մենք կհայտնենք պատճառը, այն կարելի է ուղղել և նորից ուղարկել։',
        'Բժիշկները և բժշկական կենտրոնները պատասխանատու են իրենց, ծառայությունների և գների մասին տեղեկությունների հավաստիության համար։',
        'Բժշկական կենտրոնը կարող է շնորհավորել իր պացիենտներին ծննդյան օրվա և տոների առթիվ։ Շնորհավորանքներում չպետք է լինեն գովազդ, գներ և առաջարկներ։ Պացիենտը կարող է ցանկացած պահի հրաժարվել դրանցից, և կենտրոնն իրավունք չունի շրջանցելու հրաժարումը։']],
      ['4. Բժշկական օգնություն', [
        'HealKap-ը բժշկական ծառայություններ չի մատուցում։ Ծառայությունները մատուցում են բժիշկները և բժշկական կենտրոնները, և նրանք են պատասխանատու դրանց որակի համար։',
        'Հավելվածի նյութերը չեն փոխարինում բժշկի առկա խորհրդատվությանը։ Արտակարգ իրավիճակում անմիջապես զանգահարեք շտապ օգնության ծառայություն։']],
      ['5. Գրանցումներ և պատվերներ', [
        'Ընդունելության գրանցումը և HealMarket-ի պատվերը ձևակերպվում են ձեր և բժշկի, բժշկական կենտրոնի կամ վաճառողի միջև։ Տեղափոխումը և չեղարկումը կատարվում են նրանց կանոններով, որոնք նշված են հավելվածում։']],
      ['6. Բժշկի և բժշկական կենտրոնի բաժանորդագրություն', [
        'Բժիշկն ու բժշկական կենտրոնը կարող են ընտրել բաժանորդագրություն «Կարգավորումներ» → «Բաժանորդագրություն» բաժնում։ Այնտեղ նշված է, թե ինչ է ներառում յուրաքանչյուրը, և գները։ Պացիենտներն օգտվում են HealKap-ից առանց բաժանորդագրության։',
        'Անվճար փորձաշրջանը տրվում է մեկ անգամ մեկ հաշվի համար։ Դրա ժամկետը նշված է հավելվածում մինչև սկսելը, քարտ պետք չէ, և դրա համար գումար չի գանձվում։ Այն կարելի է ավելի շուտ ավարտել նույն բաժնում։',
        'Փորձաշրջանից հետո բաժանորդագրությունն ինքնաբերաբար դառնում է «Free»։ Ձեր տվյալները պահպանվում են, իսկ դրանում չներառված հնարավորությունները փակվում են, մինչև բաժանորդագրությունը կրկին գործի։',
        'Հավելվածում վճարումը դեռ միացված չէ։ Նախքան դրա հայտնվելը մենք այստեղ կհրապարակենք վճարման, երկարաձգման և վերադարձի կարգը։']],
      ['7. Վարքի կանոններ', [
        'Արգելվում է ներկայանալ այլ անձի անունից, հրապարակել կեղծ տեղեկություններ, վիրավորանքներ, սպամ և նյութեր, որոնք խախտում են օրենքը կամ այլ մարդկանց իրավունքները։',
        'Կարծիքները գրվում են միայն իրական փորձի մասին և չեն պարունակում այլ մարդկանց անձնական տվյալներ։',
        'Պացիենտները, բժիշկները և բժշկական կենտրոնները հաղորդակցվում են HealKap-ի ներսում։ Մի հրապարակեք անձնական հեռախոսահամարներ հաղորդագրություններում, կարծիքներում և հրապարակումներում։',
        'HealKap-ի ցանկացած օգտատեր (պացիենտ, բժիշկ, բժշկական կենտրոն) կարող է գտնել այլ հաշիվ ճշգրիտ մականունով և գրել նրան։ Էջ ունեցող բժշկի կամ բժշկական կենտրոնի հետ նամակագրությունը սկսվում է անմիջապես։ Մյուսների դեպքում առաջին հաղորդագրությունը գալիս է որպես հարցում. քանի դեռ ստացողը այն չի ընդունել, ուղարկողը կարող է ուղարկել միայն մեկ տեքստային հաղորդագրություն՝ առանց կցորդների և զանգերի, իսկ անունները թաքնված են, տեսանելի են միայն մականունը և լուսանկարը։ Հարցումն ընդունելուց հետո երկուսն էլ կարող են գրել և զանգահարել միմյանց։ Կարգավորումներում կարելի է անջատել մուտքային զանգերը, այդ դեպքում ձեզ կարելի է միայն գրել, իսկ նամակագրության ընտրացանկում կարելի է անջատել կոնկրետ զրուցակցի զանգերը։ Ցանկացած զրուցակցի կարելի է արգելափակել և բողոքել HealKap-ին։']],
      ['8. Մուտքի սահմանափակում', [
        'Այս պայմանները խախտելու դեպքում HealKap-ի ադմինիստրացիան կարող է թաքցնել նյութերը, սահմանափակել կամ արգելափակել հաշիվը։ Սահմանափակման դեպքում մնում է միայն դիտումը, իսկ գրանցումները, նամակագրությունը, զանգերը, պատվերները և կարծիքները փակվում են։ Պատճառը ցույց ենք տալիս հավելվածում։']],
      ['9. Հաշվի հեռացում', [
        'Հաշիվը հեռացնելու համար ուղարկեք հայտ՝ «Կարգավորումներ» → «Ջնջել հաշիվը», կամ դիմեք HealKap-ի ադմինիստրացիային։ Մենք կհեռացնենք հաշիվը և դրա հետ կապված տվյալները, բացի նրանցից, որոնք պարտավոր ենք պահել օրենքով։']],
      ['10. Պայմանների փոփոխություն', [
        'Մենք կարող ենք թարմացնել այս պայմանները։ Էական փոփոխությունների մասին կտեղեկացնենք հավելվածում։ Թարմացումից հետո շարունակելով օգտվել HealKap-ից՝ դուք ընդունում եք նոր խմբագրությունը։']]
    ] }
  };

  const PRIVACY = {
    ru: { t: 'Политика конфиденциальности', s: [
      ['1. Какие данные мы собираем', [
        'Обязательно для всех ролей (пациент, врач, медицинский центр): адрес электронной почты, логин, имя или название, город. Пароль есть не у всех: новые пациенты и врачи входят по коду из письма или по ключу.',
        'Если вы создали ключ входа, мы храним его открытую часть, название устройства, дату создания и последнего входа. Лицо, отпечаток и закрытая часть ключа остаются на вашем устройстве, HealKap их не получает. Ключ можно удалить в «Настройках»: он больше не откроет аккаунт, а запись о нём хранится до стирания аккаунта.',
        'При регистрации номер телефона у пациентов и врачей мы не запрашиваем. Номера, которые указывались в аккаунтах раньше, удалены с сервера. На странице медицинского центра есть публичный номер для связи, если центр его указал.',
        'Медицинский центр ведёт учёт своих пациентов в HealKap. Он может записать имя, телефон, дату рождения, пол, город и заметку, в том числе о человеке без аккаунта. Телефон, дата рождения, пол, город и заметка хранятся в зашифрованном виде.',
        'О своих сотрудниках медицинский центр хранит имя, должность, телефон, почту и фото. Телефон, почта и фото хранятся в зашифрованном виде. Фото видят только сотрудники этого центра и HealKap. Когда сотрудника увольняют, фото удаляется. Для входа сотрудника мы храним открытую часть его ключа входа или, если он выбрал приложение аутентификатор, секрет этого приложения в зашифрованном виде. Секрет удаляется, когда вход по коду отключают или сбрасывают и при увольнении.',
        'Медицинский центр может вести учёт всего персонала, в том числе людей без входа в HealKap: медсестёр, уборщиков, охраны. Он сам вносит имя, должность, филиал, отделение, даты приёма и увольнения, телефон, почту, оклад, начисления, выплаты и примечания к ним, и сам отвечает за то, чтобы вносить их законно и предупредить своих людей. Телефон, почта, все суммы и примечания хранятся в зашифрованном виде, ключ находится на сервере HealKap. Суммы видят владелец центра и управляющий в пределах своих филиалов, кроме окладов владельца, других управляющих и своего, сотрудникам HealKap они в панели не показываются. После увольнения карточка уходит в архив, телефон и почту владелец центра может стереть. Записи об окладах и выплатах остаются для учёта и стираются вместе с аккаунтом медицинского центра. В истории действий центра имя человека и вид действия, без сумм, остаются и после этого.',
        'Пациенты также указывают дату рождения и пол. Врачи указывают специальность и загружают документы о квалификации. Медицинские центры указывают сведения об услугах и адресах.',
        'По желанию: публикации, отзывы и фото профиля. Новому пациенту фото может понадобиться, чтобы открыть аккаунт полностью. До проверки администрацией HealKap другие люди новое фото не видят. При пользовании приложением появляются записи на приём, заказы, сообщения, а также сведения об устройствах и входах для защиты аккаунта. Корзина и избранные товары HealMarket хранятся в аккаунте, чтобы они были одинаковыми на всех ваших устройствах. Продавцы их не видят. Мы запоминаем язык, выбранный в приложении, чтобы присылать уведомления и письма на нём.',
        'Мы храним, когда подтверждена почта аккаунта и когда аккаунт открыт полностью, отметку, что устройство не умеет создавать ключ входа, а если администрация закрыла доступ, дату и причину.',
        'У врачей и медицинских центров мы храним, какая подписка действует, её историю и даты пробного периода. Данные банковских карт HealKap не собирает.',
        'Когда вы регистрируетесь и даёте согласие на обработку персональных данных, мы сохраняем его дату и время, редакцию этой политики и язык, на котором она была показана.']],
      ['2. Зачем нужна почта', [
        'Почта обязательна: по ней администрация HealKap связывается с вами по вопросам аккаунта, например при восстановлении доступа. На одну почту можно завести по одному аккаунту каждого вида: пациент, врач, медицинский центр. Это защищает от повторных и поддельных аккаунтов.',
        'На почту приходят письма о безопасности аккаунта (смена и восстановление пароля, код для входа или регистрации, вход с нового устройства, новый ключ переписки), о записях и заказах, об отзывах и решениях по проверкам, а также важные сообщения от HealKap. Текста личной переписки в письмах нет.',
        'Когда вы запрашиваете код из письма, мы около суток храним необратимые отпечатки введённой почты или логина, самого кода и IP адреса. Они нужны, чтобы код нельзя было подобрать и чтобы никто не рассылал письма от нашего имени.',
        'Телефон для этого не нужен: всё общение идёт внутри платформы, а уведомления приходят в приложение и на почту.']],
      ['3. Как мы храним данные', [
        'Почта аккаунта хранится на сервере в зашифрованном виде в двух копиях. Ключа от первой копии на сервере нет. Вторая зашифрована ключом сервера: она нужна, чтобы отправлять вам письма. Почта в анкете врача или медицинского центра и в заявке на изменение данных тоже зашифрована ключом сервера. Для проверки, что почта не занята, хранится необратимый отпечаток. В приложении показывается её частично скрытый вид.',
        'Пароль хранится только в виде необратимого хэша, его не видит никто, включая администрацию.',
        'Переписка защищена сквозным шифрованием: сообщения и вложения видите только вы и собеседник.',
        'Документы, приложенные к отзыву, хранятся в зашифрованном виде и стираются через 24 месяца после отправки. Сам отзыв остаётся.']],
      ['4. Кто видит ваши данные', [
        'Профили врачей и медицинских центров публичны. Почта пациентов и врачей не показывается в профиле и не публикуется. Полный адрес почты аккаунта видит владелец платформы, а почту из анкеты врача или медицинского центра и из заявки на изменение данных видят также администраторы, которые их проверяют.',
        'Врач или медицинский центр, к которому вы записались, видит сведения, нужные для приёма.',
        'Когда вы записываетесь к медицинскому центру, он видит ваше имя и ник. Дату рождения, пол и город из вашего аккаунта он видит, только если вы разрешили это при записи. Разрешение даётся каждому центру отдельно и для записи не обязательно, мы храним даты разрешения и отзыва, язык и редакцию этой политики. Отозвать его можно в настройках, в разделе «Конфиденциальность»: центр сразу перестанет видеть эти данные из аккаунта. То, что центр сам записал в своём учёте, остаётся у него. До 16 лет эти данные центру не передаются.',
        'Медицинский центр, к которому вы записывались, может поздравлять вас в приложении с днём рождения и праздниками. Отдельного разрешения мы для этого не спрашиваем. Для поздравления с днём рождения HealKap использует дату рождения из вашего аккаунта, а для поздравления с 8 Марта пол. Центр их при этом не видит, если вы не разрешили это при записи. Отказаться можно в любой момент кнопкой «Не получать» под поздравлением, тогда этот центр больше не сможет вас поздравлять. До 16 лет поздравления не приходят. Отказ хранится, пока вы его не отмените или пока аккаунт не стёрт. История отправленных поздравлений хранится без заранее заданного срока.',
        'Под постом в ленте все видят ваш комментарий, имя и фото, а у пациента показывается только имя без фамилии. Если вы поставили посту «Нравится», ваше имя увидит автор поста в уведомлении, остальные видят только число.',
        'Мы не продаём ваши данные. Письма отправляются через почтовый сервис Apple iCloud: он получает ваш адрес и текст письма. Уведомления доставляют службы Apple, Google и других производителей браузеров, их содержимое передаётся в зашифрованном виде. Программа для Windows узнаёт о новых версиях и скачивает их с GitHub: этот сервис видит IP адрес компьютера, данные кабинета ему не передаются. Приложение для Android узнаёт о новых версиях и скачивает их там же: GitHub видит IP адрес телефона, данные аккаунта ему не передаются. В остальных случаях передаём данные третьим лицам только по требованию закона.',
        'Другой пользователь может найти вас только по точному нику и видит лишь ник и фото. Ваше имя он увидит, только если вы примете его запрос на переписку. В настройках, в разделе «Конфиденциальность», можно запретить писать вам по нику и посмотреть список заблокированных.']],
      ['5. Ваши права', [
        'Вы можете посмотреть и изменить свои данные в разделе «Изменить данные». Почту можно заменить на новую, но не удалить.',
        'Вы можете завершить сеансы на других устройствах в настройках и отключить устройство от переписки: вход на нём закроется, а ключ переписки сменится. Вы также можете отправить заявку на удаление аккаунта. После её одобрения войти в аккаунт нельзя, 30 дней его можно восстановить через администрацию, затем он и связанные с ним данные стираются. Будущие записи на приём при удалении отменяются, об этом узнают врач и медицинский центр. Записи в учёте медицинского центра, к которому вы записывались, в том числе ваше имя и отметка об отправленном поздравлении, остаются у центра без связи с вашим аккаунтом. Если вы врач, у медицинского центра, где вы принимали, так же остаются приёмы, прошлые смены, оклады, начисления и выплаты с вашим именем, специальностью и датами работы. Приёмы стираются вместе с карточкой пациента или с аккаунтом центра, остальное вместе с аккаунтом центра. В истории действий центра ваше имя может остаться и после этого. Записи пациентов к вам без медицинского центра стираются вместе с вашим аккаунтом.',
        'Медицинский центр хранит вашу карточку без заранее заданного срока. Чтобы её стереть, обратитесь в медицинский центр: это делает его владелец. Если приёмов не было, карточка стирается полностью. Если приёмы были, центр закрывает её, больше не использует для поздравлений и рассылок и стирает, когда закончится срок хранения, установленный законом. До этого прошлые приёмы остаются в расписании центра. При закрытии или стирании карточки прекращается и ваше разрешение показывать центру данные аккаунта. Вместе с карточкой стираются записи к этому центру, в том числе из вашего приложения, и отметки о поздравлениях. В журнале действий центра остаётся номер карточки без вашего имени. В резервных копиях сервера стёртые данные остаются, пока копии не заменятся новыми. Если вы сами снова запишетесь в этот центр, закрытая карточка откроется вместе с прошлыми приёмами, а вместо стёртой создастся новая.',
        'В закрытом журнале действий хранятся записи о регистрации, входах и других действиях с аккаунтом: дата, IP адрес, логин и отметка о согласии. Они остаются и после стирания аккаунта.']],
      ['6. Изменения политики', [
        'Мы можем обновлять эту политику. О существенных изменениях сообщим в приложении.']]
    ] },
    en: { t: 'Privacy Policy', s: [
      ['1. Data we collect', [
        'Required for all roles (patient, doctor, medical center): email address, login, name or organization name, city. Not everyone has a password: new patients and doctors sign in with a code from the email or with a key.',
        'If you create a sign in key, we store its public part, the device name, and the dates of creation and last sign in. Your face, your fingerprint and the private part of the key stay on your device, HealKap never receives them. You can delete the key in Settings: it will no longer open the account, and its record is kept until the account is erased.',
        'We do not ask patients and doctors for a phone number at sign up. Numbers added to accounts earlier have been deleted from the server. A medical center has a public contact number on its page, if it added one.',
        'A medical center keeps records of its patients in HealKap. It can enter a name, phone number, date of birth, sex, city and a note, including for a person without an account. The phone number, date of birth, sex, city and note are stored encrypted.',
        'About its staff, a medical center keeps a name, position, phone number, email and photo. The phone number, email and photo are stored encrypted. The photo is visible only to that center’s staff and to HealKap. It is deleted when the person leaves the center. For staff sign in we store the public part of their sign in key or, if they chose an authenticator app, the secret of that app in encrypted form. The secret is deleted when code sign in is turned off or reset and when the person leaves the center.',
        'A medical center can keep records of all its personnel, including people without a HealKap sign in: nurses, cleaners, guards. The center itself enters the name, position, branch, department, hiring and leaving dates, phone number, email, salary, accruals, payouts and notes to them, and it is the center that is responsible for entering them lawfully and informing its people. The phone number, email, all amounts and notes are stored encrypted, the key is on the HealKap server. The amounts are visible to the center’s owner and to a manager within their own branches, except the salaries of the owner, of other managers and their own. HealKap staff do not see them in the panel. After a person leaves, the card goes to the archive and the center’s owner can erase the phone number and email. Salary and payout records stay for accounting and are erased together with the medical center’s account. The center’s activity history keeps the person’s name and the type of action, without amounts, even after that.',
        'Patients also provide date of birth and sex. Doctors provide their specialty and upload qualification documents. Medical centers provide details of their services and addresses.',
        'Optional: posts, reviews and a profile photo. A new patient may need a photo to open the account fully. Other people do not see a new photo until the HealKap administration has reviewed it. While you use the app, appointments, orders, messages and information about devices and sign ins are created to protect your account. The HealMarket cart and favourite products are stored in your account so that they are the same on all your devices. Sellers do not see them. We remember the language chosen in the app so that notifications and emails arrive in it.',
        'We store when the account email was confirmed and when the account was fully opened, a mark that the device cannot create a sign in key and, if the administration closed access, the date and the reason.',
        'For doctors and medical centers we keep the current subscription, its history and the trial dates. HealKap does not collect bank card details.',
        'When you sign up and agree to the processing of your personal data, we store the date and time of your consent, the version of this policy and the language it was shown in.']],
      ['2. Why email is required', [
        'Email is required: the HealKap administration uses it to contact you about your account, for example when you regain access. One email can have one account of each kind: patient, doctor, medical center. This protects against duplicate and fake accounts.',
        'We send emails about account security (password change and recovery, a code to sign in or register, sign in from a new device, a new chat key), appointments and orders, reviews and check results, and important messages from HealKap. Emails never contain the text of your private messages.',
        'When you request a code by email, we keep irreversible fingerprints of the email or login you entered, of the code itself and of the IP address for about a day. They prevent the code from being guessed and stop others from sending emails in our name.',
        'A phone number is not needed for this: all communication happens inside the platform, and notifications arrive in the app and by email.']],
      ['3. How we store data', [
        'The account email is stored on the server encrypted, in two copies. The key to the first copy is not kept on the server. The second copy is encrypted with a server key: it is needed to send you emails. The email in the sign up form of a doctor or medical center and in a request to change personal details is also encrypted with a server key. To check that an email is not already taken, an irreversible fingerprint is stored. The app shows it partly hidden.',
        'Passwords are stored only as an irreversible hash; nobody can see them, including the administration.',
        'Messages are protected by end to end encryption: only you and the other person can read messages and attachments.',
        'Documents attached to a review are stored encrypted and erased 24 months after they were sent. The review itself remains.']],
      ['4. Who sees your data', [
        'Doctor and medical center profiles are public. The email of patients and doctors is not shown in the profile and is not published. The full account email is visible to the platform owner; the email in a doctor or medical center sign up form and in a request to change personal details is also visible to the administrators who review them.',
        'The doctor or medical center you book with sees the information needed for the appointment.',
        'When you book with a medical center, it sees your name and nickname. It sees the date of birth, sex and city from your account only if you allowed this when booking. Permission is given to each center separately and is not required for booking, we store the dates of the permission and of its withdrawal, the language and the version of this policy. You can withdraw it in Settings, under Privacy: the center will immediately stop seeing this data from your account. What the center itself entered in its records stays with it. For people under 16 this data is not passed to the center.',
        'A medical center where you have booked can send you greetings in the app on your birthday and on holidays. We do not ask for separate permission for this. For a birthday greeting HealKap uses the date of birth from your account, and for a Women’s Day greeting your sex. The center does not see them unless you allowed this when booking. You can refuse at any time with the “Stop receiving” button under a greeting, and this center will no longer be able to send you greetings. Greetings are not sent to anyone under 16. Your refusal is kept until you withdraw it or your account is erased. The history of greetings sent is kept with no term set in advance.',
        'Under a post in the feed everyone sees your comment, name and photo; for a patient only the first name is shown. If you like a post, its author sees your name in a notification, and others see only the number of likes.',
        'We do not sell your data. Emails are sent through the Apple iCloud mail service, which receives your address and the text of the email. Notifications are delivered by the services of Apple, Google and other browser makers, and their content is sent encrypted. The Windows program checks for new versions and downloads them from GitHub: this service sees the IP address of the computer, no workspace data is sent to it. The Android app checks for new versions and downloads them from the same place: GitHub sees the IP address of the phone, no account data is sent to it. In all other cases we share data with third parties only when required by law.',
        'Another user can find you only by your exact nick and sees only your nick and photo. They see your name only if you accept their chat request. In Settings, under Privacy, you can turn off messages by nick and view the people you have blocked.']],
      ['5. Your rights', [
        'You can view and change your data in Edit details. Your email can be replaced with a new one but not removed.',
        'You can end sessions on other devices in Settings and disconnect a device from your chats: it is signed out and the chat key changes. You can also send a request to delete your account. Once it is approved you can no longer sign in; for 30 days the account can be restored through the administration, then it and its data are erased. Upcoming appointments are cancelled on deletion, and the doctor and the medical center are notified. Entries in the records of a medical center you booked with, including your name and the mark of a greeting sent, stay with the center without a link to your account. If you are a doctor, the medical center where you worked likewise keeps the appointments, past shifts, salaries, accruals and payouts with your name, specialty and dates of work. Appointments are erased together with the patient’s card or with the center’s account, the rest together with the center’s account. Your name may remain in the center’s activity history even after that. Appointments made with you outside a medical center are erased together with your account.',
        'A medical center keeps your card with no term set in advance. To have it erased, contact the medical center: its owner does this. If there were no visits, the card is erased completely. If there were visits, the center closes it, no longer uses it for greetings or mailings, and erases it when the retention period set by law ends. Until then past visits stay in the center’s schedule. When the card is closed or erased, your permission to show the center your account data also ends. Appointments with this center, including those in your app, and marks of greetings are erased together with the card. The center’s activity log keeps the card number without your name. Erased data stays in server backups until they are replaced by newer ones. If you book with this center again yourself, a closed card opens together with past visits, and a new card is created in place of an erased one.',
        'The closed activity log keeps records of sign up, sign ins and other account actions: date, IP address, login and the consent mark. They remain after the account is erased.']],
      ['6. Changes to this policy', [
        'We may update this policy. We will notify you in the app about significant changes.']]
    ] },
    hy: { t: 'Գաղտնիության քաղաքականություն', s: [
      ['1. Ինչ տվյալներ ենք հավաքում', [
        'Պարտադիր է բոլոր դերերի համար (պացիենտ, բժիշկ, բժշկական կենտրոն)՝ էլ. փոստի հասցե, մուտքանուն, անուն կամ անվանում, քաղաք։ Գաղտնաբառ ոչ բոլորն ունեն՝ նոր պացիենտներն ու բժիշկները մուտք են գործում նամակի կոդով կամ բանալիով։',
        'Եթե ստեղծել եք մուտքի բանալի, մենք պահում ենք դրա բաց մասը, սարքի անվանումը, ստեղծման և վերջին մուտքի ամսաթվերը։ Դեմքը, մատնահետքը և բանալու փակ մասը մնում են ձեր սարքում, HealKap-ը դրանք չի ստանում։ Բանալին կարելի է ջնջել «Կարգավորումներում»՝ այն այլևս չի բացի հաշիվը, իսկ դրա մասին գրառումը պահվում է մինչև հաշվի ջնջումը։',
        'Գրանցվելիս մենք պացիենտներից և բժիշկներից հեռախոսահամար չենք պահանջում։ Նախկինում հաշիվներում նշված համարները հեռացված են սերվերից։ Բժշկական կենտրոնի էջում կա հրապարակային կապի համար, եթե կենտրոնն այն նշել է։',
        'Բժշկական կենտրոնը HealKap-ում վարում է իր պացիենտների հաշվառումը։ Այն կարող է գրանցել անունը, հեռախոսահամարը, ծննդյան ամսաթիվը, սեռը, քաղաքը և նշում, այդ թվում՝ հաշիվ չունեցող անձի մասին։ Հեռախոսահամարը, ծննդյան ամսաթիվը, սեռը, քաղաքը և նշումը պահվում են գաղտնագրված։',
        'Իր աշխատակիցների մասին բժշկական կենտրոնը պահում է անունը, պաշտոնը, հեռախոսահամարը, էլ. փոստը և լուսանկարը։ Հեռախոսահամարը, էլ. փոստը և լուսանկարը պահվում են գաղտնագրված։ Լուսանկարը տեսնում են միայն այդ կենտրոնի աշխատակիցները և HealKap-ը։ Աշխատակցի ազատման դեպքում լուսանկարը ջնջվում է։ Աշխատակցի մուտքի համար մենք պահում ենք նրա մուտքի բանալու բաց մասը կամ, եթե նա ընտրել է նույնականացման հավելված, այդ հավելվածի գաղտնի բանալին՝ գաղտնագրված։ Այն ջնջվում է, երբ կոդով մուտքն անջատում կամ զրոյացնում են, ինչպես նաև աշխատակցի ազատման դեպքում։',
        'Բժշկական կենտրոնը կարող է վարել ամբողջ անձնակազմի հաշվառումը, այդ թվում՝ HealKap մուտք չունեցող մարդկանց՝ բուժքույրերի, հավաքարարների, պահակների։ Կենտրոնն ինքն է մուտքագրում անունը, պաշտոնը, մասնաճյուղը, բաժանմունքը, աշխատանքի ընդունման և ազատման օրերը, հեռախոսահամարը, էլ. փոստը, աշխատավարձը, հաշվարկները, վճարումները և դրանց նշումները, և ինքն է պատասխանատու, որ դրանք մուտքագրվեն օրինական կերպով, և որ իր մարդիկ տեղեկացված լինեն։ Հեռախոսահամարը, էլ. փոստը, բոլոր գումարները և նշումները պահվում են գաղտնագրված, բանալին HealKap-ի սերվերում է։ Գումարները տեսնում են կենտրոնի սեփականատերը և կառավարիչը՝ իր մասնաճյուղերի սահմաններում, բացի սեփականատիրոջ, մյուս կառավարիչների և իր սեփական աշխատավարձից։ HealKap-ի աշխատակիցներին դրանք վահանակում չեն ցուցադրվում։ Ազատումից հետո քարտը տեղափոխվում է արխիվ, իսկ հեռախոսահամարն ու էլ. փոստը կենտրոնի սեփականատերը կարող է ջնջել։ Աշխատավարձի և վճարումների գրառումները մնում են հաշվառման համար և ջնջվում են բժշկական կենտրոնի հաշվի հետ միասին։ Կենտրոնի գործողությունների պատմության մեջ անձի անունը և գործողության տեսակը, առանց գումարների, մնում են նաև դրանից հետո։',
        'Պացիենտները նշում են նաև ծննդյան ամսաթիվը և սեռը։ Բժիշկները նշում են մասնագիտությունը և վերբեռնում որակավորման փաստաթղթերը։ Բժշկական կենտրոնները նշում են ծառայությունների և հասցեների մասին տեղեկություններ։',
        'Ըստ ցանկության՝ հրապարակումներ, կարծիքներ և պրոֆիլի լուսանկար։ Նոր պացիենտին լուսանկարը կարող է անհրաժեշտ լինել հաշիվն ամբողջությամբ բացելու համար։ Մինչև HealKap-ի ադմինիստրացիայի ստուգումը այլ մարդիկ նոր լուսանկարը չեն տեսնում։ Հավելվածից օգտվելիս ստեղծվում են ընդունելության գրանցումներ, պատվերներ, հաղորդագրություններ, ինչպես նաև սարքերի և մուտքերի մասին տեղեկություններ՝ հաշիվը պաշտպանելու համար։ HealMarket-ի զամբյուղը և ընտրված ապրանքները պահվում են հաշվում, որպեսզի նույնը լինեն ձեր բոլոր սարքերում։ Վաճառողները դրանք չեն տեսնում։ Մենք հիշում ենք հավելվածում ընտրված լեզուն՝ ծանուցումներն ու նամակներն այդ լեզվով ուղարկելու համար։',
        'Մենք պահում ենք, թե երբ է հաստատվել հաշվի էլ. փոստը և երբ է հաշիվն ամբողջությամբ բացվել, նշում այն մասին, որ սարքը չի կարող մուտքի բանալի ստեղծել, իսկ եթե ադմինիստրացիան փակել է հասանելիությունը՝ ամսաթիվը և պատճառը։',
        'Բժիշկների և բժշկական կենտրոնների համար մենք պահում ենք գործող բաժանորդագրությունը, դրա պատմությունը և փորձաշրջանի ամսաթվերը։ Բանկային քարտերի տվյալներ HealKap-ը չի հավաքում։',
        'Երբ գրանցվում եք և տալիս անձնական տվյալների մշակման համաձայնություն, մենք պահպանում ենք դրա ամսաթիվն ու ժամը, այս քաղաքականության խմբագրությունը և այն լեզուն, որով այն ցուցադրվել է։']],
      ['2. Ինչու է պարտադիր էլ. փոստը', [
        'Էլ. փոստը պարտադիր է՝ դրանով HealKap-ի ադմինիստրացիան կապվում է ձեզ հետ հաշվի հարցերով, օրինակ՝ մուտքը վերականգնելիս։ Մեկ էլ. փոստով կարելի է ունենալ յուրաքանչյուր տեսակի մեկ հաշիվ՝ պացիենտ, բժիշկ, բժշկական կենտրոն։ Սա պաշտպանում է կրկնակի և կեղծ հաշիվներից։',
        'Էլ. փոստին ուղարկվում են նամակներ հաշվի անվտանգության (գաղտնաբառի փոփոխում և վերականգնում, մուտքի կամ գրանցման կոդ, մուտք նոր սարքից, նամակագրության նոր բանալի), գրանցումների և պատվերների, կարծիքների և ստուգումների արդյունքների մասին, ինչպես նաև HealKap-ի կարևոր հաղորդագրությունները։ Անձնական նամակագրության տեքստը նամակներում չկա։',
        'Երբ դուք պահանջում եք կոդ նամակով, մենք մոտ մեկ օր պահում ենք մուտքագրված էլ. փոստի կամ մուտքանունի, հենց կոդի և IP հասցեի անշրջելի հետքերը։ Դրանք պետք են, որպեսզի կոդը հնարավոր չլինի գուշակել, և ոչ ոք մեր անունից նամակներ չուղարկի։',
        'Դրա համար հեռախոս պետք չէ՝ ամբողջ հաղորդակցությունը տեղի է ունենում հարթակի ներսում, իսկ ծանուցումները գալիս են հավելվածում և էլ. փոստին։']],
      ['3. Ինչպես ենք պահում տվյալները', [
        'Հաշվի էլ. փոստը սերվերում պահվում է գաղտնագրված՝ երկու պատճենով։ Առաջին պատճենի բանալին սերվերում չկա։ Երկրորդը գաղտնագրված է սերվերի բանալիով՝ այն անհրաժեշտ է ձեզ նամակներ ուղարկելու համար։ Բժշկի կամ բժշկական կենտրոնի հարցաթերթում և տվյալների փոփոխման հայտում նշված էլ. փոստը նույնպես գաղտնագրված է սերվերի բանալիով։ Ստուգելու համար, որ էլ. փոստը զբաղված չէ, պահվում է անշրջելի հետք։ Հավելվածում այն ցուցադրվում է մասամբ թաքցված։',
        'Գաղտնաբառը պահվում է միայն անշրջելի հեշի տեսքով, այն ոչ ոք չի տեսնում, այդ թվում՝ ադմինիստրացիան։',
        'Նամակագրությունը պաշտպանված է ծայրից ծայր գաղտնագրմամբ՝ հաղորդագրությունները և կցորդները տեսնում եք միայն դուք և զրուցակիցը։',
        'Կարծիքին կցված փաստաթղթերը պահվում են գաղտնագրված և ջնջվում են ուղարկելուց 24 ամիս անց։ Կարծիքն ինքը մնում է։']],
      ['4. Ով է տեսնում ձեր տվյալները', [
        'Բժիշկների և բժշկական կենտրոնների պրոֆիլները հրապարակային են։ Պացիենտների և բժիշկների էլ. փոստը պրոֆիլում չի ցուցադրվում և չի հրապարակվում։ Հաշվի էլ. փոստի ամբողջական հասցեն տեսնում է հարթակի սեփականատերը, իսկ բժշկի կամ բժշկական կենտրոնի հարցաթերթում և տվյալների փոփոխման հայտում նշված էլ. փոստը տեսնում են նաև դրանք ստուգող ադմինիստրատորները։',
        'Բժիշկը կամ բժշկական կենտրոնը, որտեղ գրանցվել եք, տեսնում է ընդունելության համար անհրաժեշտ տեղեկությունները։',
        'Երբ դուք գրանցվում եք բժշկական կենտրոնի ընդունելության, այն տեսնում է ձեր անունը և մականունը։ Ծննդյան ամսաթիվը, սեռը և քաղաքը ձեր հաշվից այն տեսնում է միայն այն դեպքում, եթե դուք դա թույլատրել եք ընդունելության գրանցվելիս։ Թույլտվությունը տրվում է յուրաքանչյուր կենտրոնին առանձին և ընդունելության գրանցվելու համար պարտադիր չէ, մենք պահում ենք թույլտվության և հետկանչի ամսաթվերը, լեզուն և այս քաղաքականության խմբագրությունը։ Այն կարելի է հետ կանչել կարգավորումներում՝ «Գաղտնիություն» բաժնում․ կենտրոնն անմիջապես կդադարի տեսնել այդ տվյալները ձեր հաշվից։ Այն, ինչ կենտրոնն ինքն է գրանցել իր հաշվառման մեջ, մնում է նրա մոտ։ Մինչև 16 տարեկանների այս տվյալները կենտրոնին չեն փոխանցվում։',
        'Բժշկական կենտրոնը, որտեղ դուք գրանցվել եք ընդունելության, կարող է հավելվածում շնորհավորել ձեզ ծննդյան օրվա և տոների առթիվ։ Դրա համար առանձին թույլտվություն չենք խնդրում։ Ծննդյան օրվա շնորհավորանքի համար HealKap-ն օգտագործում է ձեր հաշվի ծննդյան ամսաթիվը, իսկ մարտի 8-ի շնորհավորանքի համար՝ սեռը։ Կենտրոնը դրանք չի տեսնում, եթե դուք դա չեք թույլատրել ընդունելության գրանցվելիս։ Ցանկացած պահի կարող եք հրաժարվել շնորհավորանքի տակ գտնվող «Չստանալ» կոճակով, և այդ կենտրոնն այլևս չի կարողանա շնորհավորել ձեզ։ Մինչև 16 տարեկանները շնորհավորանքներ չեն ստանում։ Ձեր հրաժարումը պահվում է, մինչև դուք այն չեղարկեք կամ հաշիվը ջնջվի։ Ուղարկված շնորհավորանքների պատմությունը պահվում է առանց նախապես սահմանված ժամկետի։',
        'Լրահոսի գրառման տակ բոլորը տեսնում են ձեր մեկնաբանությունը, անունը և լուսանկարը, պացիենտի դեպքում ցուցադրվում է միայն անունը՝ առանց ազգանվան։ Եթե հավանել եք գրառումը, ձեր անունը ծանուցման մեջ կտեսնի գրառման հեղինակը, մյուսները տեսնում են միայն թիվը։',
        'Մենք չենք վաճառում ձեր տվյալները։ Նամակներն ուղարկվում են Apple iCloud փոստային ծառայության միջոցով, որը ստանում է ձեր հասցեն և նամակի տեքստը։ Ծանուցումները առաքում են Apple-ի, Google-ի և բրաուզերների այլ արտադրողների ծառայությունները, դրանց բովանդակությունը փոխանցվում է գաղտնագրված։ Windows-ի ծրագիրը նոր տարբերակները ստուգում և ներբեռնում է GitHub-ից. այս ծառայությունը տեսնում է համակարգչի IP հասցեն, աշխատասենյակի տվյալները նրան չեն փոխանցվում։ Android-ի հավելվածը նոր տարբերակները ստուգում և ներբեռնում է նույն տեղից. GitHub-ը տեսնում է հեռախոսի IP հասցեն, հաշվի տվյալները նրան չեն փոխանցվում։ Մնացած դեպքերում տվյալները երրորդ անձանց փոխանցում ենք միայն օրենքի պահանջով։',
        'Այլ օգտատերը կարող է գտնել ձեզ միայն ճշգրիտ մականունով և տեսնում է միայն մականունը և լուսանկարը։ Ձեր անունը նա կտեսնի, միայն եթե ընդունեք նրա նամակագրության հարցումը։ Կարգավորումներում՝ «Գաղտնիություն» բաժնում, կարող եք արգելել գրել ձեզ մականունով և տեսնել արգելափակվածների ցանկը։']],
      ['5. Ձեր իրավունքները', [
        'Դուք կարող եք դիտել և փոխել ձեր տվյալները «Փոխել տվյալները» բաժնում։ Էլ. փոստը կարելի է փոխարինել նորով, բայց ոչ հեռացնել։',
        'Կարգավորումներում կարող եք ավարտել այլ սարքերի աշխատաշրջանները և անջատել սարքը նամակագրությունից՝ դրանից մուտքը կփակվի, իսկ նամակագրության բանալին կփոխվի։ Կարող եք նաև ուղարկել հաշիվը հեռացնելու հայտ։ Հայտի հաստատումից հետո հաշիվ մուտք գործել հնարավոր չէ, 30 օրվա ընթացքում այն կարելի է վերականգնել ադմինիստրացիայի միջոցով, ապա հաշիվը և դրա հետ կապված տվյալները ջնջվում են։ Առաջիկա գրանցումները ջնջման դեպքում չեղարկվում են, և բժիշկն ու բժշկական կենտրոնը տեղեկացվում են։ Այն բժշկական կենտրոնի հաշվառման գրառումները, որտեղ գրանցվել եք, այդ թվում՝ ձեր անունը և ուղարկված շնորհավորանքի նշումը, մնում են կենտրոնում՝ առանց ձեր հաշվի հետ կապի։ Եթե դուք բժիշկ եք, բժշկական կենտրոնում, որտեղ ընդունել եք, նույն կերպ մնում են ընդունելությունները, անցած հերթափոխերը, աշխատավարձերը, հաշվարկներն ու վճարումները՝ ձեր անունով, մասնագիտությամբ և աշխատանքի ամսաթվերով։ Ընդունելությունները ջնջվում են պացիենտի քարտի կամ կենտրոնի հաշվի հետ միասին, մնացածը՝ կենտրոնի հաշվի հետ միասին։ Կենտրոնի գործողությունների պատմության մեջ ձեր անունը կարող է մնալ նաև դրանից հետո։ Առանց բժշկական կենտրոնի ձեզ մոտ կատարված գրանցումները ջնջվում են ձեր հաշվի հետ միասին։',
        'Բժշկական կենտրոնը ձեր քարտը պահում է առանց նախապես սահմանված ժամկետի։ Այն ջնջելու համար դիմեք բժշկական կենտրոնին՝ դա անում է կենտրոնի սեփականատերը։ Եթե ընդունելություններ չեն եղել, քարտը ջնջվում է ամբողջությամբ։ Եթե ընդունելություններ եղել են, կենտրոնը փակում է այն, այլևս չի օգտագործում շնորհավորանքների և զանգվածային հաղորդագրությունների համար և ջնջում է, երբ ավարտվում է օրենքով սահմանված պահպանման ժամկետը։ Մինչ այդ անցած ընդունելությունները մնում են կենտրոնի ժամանակացույցում։ Քարտը փակելիս կամ ջնջելիս դադարում է նաև կենտրոնին հաշվի տվյալները ցույց տալու ձեր թույլտվությունը։ Քարտի հետ ջնջվում են այդ կենտրոնում ձեր գրանցումները, այդ թվում՝ ձեր հավելվածից, և շնորհավորանքների նշումները։ Կենտրոնի գործողությունների մատյանում մնում է քարտի համարը՝ առանց ձեր անվան։ Սերվերի պահուստային պատճեններում ջնջված տվյալները մնում են, մինչև պատճենները փոխարինվեն նորերով։ Եթե դուք ինքներդ նորից գրանցվեք այդ կենտրոն, փակված քարտը կբացվի անցած ընդունելությունների հետ միասին, իսկ ջնջվածի փոխարեն կստեղծվի նորը։',
        'Գործողությունների փակ մատյանում պահվում են գրանցման, մուտքերի և հաշվի հետ կապված այլ գործողությունների գրառումները՝ ամսաթիվը, IP հասցեն, մուտքանունը և համաձայնության նշումը։ Դրանք մնում են նաև հաշիվը ջնջվելուց հետո։']],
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
  window.HK_LEGAL = { version: VERSION, lang };
})();
