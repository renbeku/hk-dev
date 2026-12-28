// Стандартные слова, которые приходят в данных по-русски: специальности из справочника, города, название основного филиала.
// [русский, английский, армянский]. Чего здесь нет (своя специальность, своё название филиала), кабинет показывает как есть.
const ROWS = [
  // Специальности
  ["Терапевт", "General practitioner", "Թերապևտ"],
  ["Педиатр", "Pediatrician", "Մանկաբույժ"],
  ["Кардиолог", "Cardiologist", "Սրտաբան"],
  ["Невролог", "Neurologist", "Նյարդաբան"],
  ["Дерматолог", "Dermatologist", "Մաշկաբան"],
  ["Гинеколог", "Gynecologist", "Գինեկոլոգ"],
  ["Акушер-гинеколог", "Obstetrician gynecologist", "Մանկաբարձ գինեկոլոգ"],
  ["Уролог", "Urologist", "Ուրոլոգ"],
  ["Офтальмолог", "Ophthalmologist", "Աչքաբույժ"],
  ["Отоларинголог (ЛОР)", "ENT specialist", "Քիթ-կոկորդ-ականջաբան (ԼՕՌ)"],
  ["Стоматолог", "Dentist", "Ատամնաբույժ"],
  ["Эндокринолог", "Endocrinologist", "Էնդոկրինոլոգ"],
  ["Ортопед", "Orthopedist", "Օրթոպեդ"],
  ["Хирург", "Surgeon", "Վիրաբույժ"],
  ["Ортодонт", "Orthodontist", "Օրթոդոնտ"],
  ["Косметолог", "Cosmetologist", "Կոսմետոլոգ"],
  // Города и области
  ["Ереван", "Yerevan", "Երևան"],
  ["Москва", "Moscow", "Մոսկվա"],
  ["Санкт-Петербург", "Saint Petersburg", "Սանկտ Պետերբուրգ"],
  ["Рига", "Riga", "Ռիգա"],
  ["Гюмри", "Gyumri", "Գյումրի"],
  ["Ванадзор", "Vanadzor", "Վանաձոր"],
  ["Вагаршапат", "Vagharshapat", "Վաղարշապատ"],
  ["Абовян", "Abovyan", "Աբովյան"],
  ["Капан", "Kapan", "Կապան"],
  ["Раздан", "Hrazdan", "Հրազդան"],
  ["Армавир", "Armavir", "Արմավիր"],
  ["Гавар", "Gavar", "Գավառ"],
  ["Артик", "Artik", "Արթիկ"],
  ["Чаренцаван", "Charentsavan", "Չարենցավան"],
  ["Севан", "Sevan", "Սևան"],
  ["Масис", "Masis", "Մասիս"],
  ["Арташат", "Artashat", "Արտաշատ"],
  ["Иджеван", "Ijevan", "Իջևան"],
  ["Горис", "Goris", "Գորիս"],
  ["Аштарак", "Ashtarak", "Աշտարակ"],
  ["Дилижан", "Dilijan", "Դիլիջան"],
  ["Джермук", "Jermuk", "Ջերմուկ"],
  ["Арагацотн", "Aragatsotn", "Արագածոտն"],
  ["Арарат", "Ararat", "Արարատ"],
  ["Гегаркуник", "Gegharkunik", "Գեղարքունիք"],
  ["Котайк", "Kotayk", "Կոտայք"],
  ["Лори", "Lori", "Լոռի"],
  ["Ширак", "Shirak", "Շիրակ"],
  ["Сюник", "Syunik", "Սյունիք"],
  ["Тавуш", "Tavush", "Տավուշ"],
  // Названия приёма, которые подставляет приложение
  ["Консультация", "Consultation", "Խորհրդատվություն"],
  ["Первичный приём", "First visit", "Առաջին այց"],
  ["Приём", "Visit", "Ընդունելություն"],
  // Название основного филиала, пока медцентр не дал своё
  ["Основной филиал", "Main branch", "Հիմնական մասնաճյուղ"],
  ["Временный вход врача", "Temporary doctor sign in", "Բժշկի ժամանակավոր մուտք"],
  // Маркетплейс: категории товаров и правила публикации
  ["Уход за зубами", "Dental care", "Ատամների խնամք"],
  ["Отбеливание", "Whitening", "Սպիտակեցում"],
  ["Гигиена", "Hygiene", "Հիգիենա"],
  ["Уход за кожей", "Skin care", "Մաշկի խնամք"],
  ["Витамины", "Vitamins", "Վիտամիններ"],
  ["Ортопедия", "Orthopedics", "Օրթոպեդիա"],
  ["Приборы", "Devices", "Սարքեր"],
  ["Медтехника", "Medical devices", "Բժշկական սարքեր"],
  ["Чекапы", "Checkups", "Չեկափեր"],
  ["Другое", "Other", "Այլ"],
  ["Публикуют только врачи и медцентры, если это входит в их тариф. Сколько товаров можно держать, зависит от тарифа.", "Only doctors and medical centers whose plan includes it can publish. The number of products depends on the plan.", "Հրապարակում են միայն բժիշկներն ու բժշկական կենտրոնները, եթե դա ներառված է նրանց սակագնում։ Ապրանքների քանակը կախված է սակագնից։"],
  ["Только товары и услуги для здоровья и ухода, связанные с вашей практикой. Чекапы: комплексные обследования, которые проходят у вас.", "Only health and care products and services related to your practice. Checkups are comprehensive examinations carried out at your place.", "Միայն առողջության և խնամքի ապրանքներ ու ծառայություններ՝ կապված ձեր պրակտիկայի հետ։ Չեկափերը համալիր հետազոտություններ են, որոնք անցկացվում են ձեզ մոտ։"],
  ["Нельзя: рецептурные и сильнодействующие препараты, товары без обязательной регистрации или сертификата, подделки, услуги без лицензии.", "Not allowed: prescription and potent drugs, products without the required registration or certificate, counterfeits, unlicensed services.", "Չի թույլատրվում՝ դեղատոմսով և ուժեղ ազդող դեղեր, առանց պարտադիր գրանցման կամ հավաստագրի ապրանքներ, կեղծ ապրանքներ, առանց լիցենզիայի ծառայություններ։"],
  ["Фото: только настоящие фото товара, без чужих логотипов, водяных знаков и контактов.", "Photos: only real photos of the product, without other logos, watermarks or contacts.", "Լուսանկարներ՝ միայն ապրանքի իրական լուսանկարներ, առանց ուրիշի տարբերանշանների, ջրանիշերի և կոնտակտների։"],
  ["В названии и описании нет телефонов, ссылок и мессенджеров: покупатель пишет вам в чат HealKap.", "No phone numbers, links or messengers in the title and description: buyers write to you in the HealKap chat.", "Անվանման և նկարագրության մեջ հեռախոսներ, հղումներ և մեսենջերներ չպետք է լինեն. գնորդը գրում է ձեզ HealKap-ի չաթում։"],
  ["Цена: настоящая. «Старая цена» указывается, только если товар действительно продавался дороже.", "Price: the real one. The “old price” is shown only if the product was really sold for more.", "Գինը՝ իրական։ «Հին գինը» նշվում է միայն, եթե ապրանքն իսկապես ավելի թանկ է վաճառվել։"],
  ["Каждый новый товар и каждое изменение проверяет HealKap. Пока изменения на проверке, покупатели видят прежнюю версию.", "HealKap checks every new product and every change. While changes are being checked, buyers see the previous version.", "Յուրաքանչյուր նոր ապրանք և փոփոխություն ստուգում է HealKap-ը։ Քանի դեռ փոփոխությունները ստուգվում են, գնորդները տեսնում են նախկին տարբերակը։"],
  // Должности персонала без входа
  ["Медсестра", "Nurse", "Բուժքույր"],
  ["Санитар", "Orderly", "Սանիտար"],
  ["Лаборант", "Lab assistant", "Լաբորանտ"],
  ["Уборщик", "Cleaner", "Հավաքարար"],
  ["Охранник", "Security guard", "Պահակ"],
  ["Водитель", "Driver", "Վարորդ"],
  ["Бухгалтер", "Accountant", "Հաշվապահ"],
  ["Техник", "Technician", "Տեխնիկ"],
  ["Сотрудник", "Staff member", "Աշխատակից"],
  // Пол пациента
  ["Женский", "Female", "Իգական"],
  ["Мужской", "Male", "Արական"],
];
// Для выбора в карточке пациента. Пол: значения те же, что в аккаунтах HealKap.
export const SEX = ['Женский', 'Мужской'];
// Город везде хранится и показывается латиницей (решение владельца от 28.12.2026). Тот же список в auth.js, сверяет test/city.test.js.
export const CITIES = ['Yerevan', 'Gyumri', 'Vanadzor', 'Vagharshapat', 'Abovyan', 'Kapan', 'Hrazdan', 'Armavir', 'Gavar', 'Artik', 'Charentsavan', 'Sevan', 'Masis', 'Artashat', 'Ijevan', 'Goris', 'Ashtarak', 'Dilijan', 'Jermuk'];
const TOWN = new Map([['erevan', 'Yerevan'], ['эчмиадзин', 'Vagharshapat'], ['էջմիածին', 'Vagharshapat'], ['echmiadzin', 'Vagharshapat'], ['ejmiatsin', 'Vagharshapat']]);
for (const row of ROWS) if (CITIES.includes(row[1]) || ['Moscow', 'Saint Petersburg', 'Riga'].includes(row[1])) for (const w of row) TOWN.set(w.toLowerCase(), row[1]);
/** Город латиницей, на каком бы языке его ни ввели. Незнакомый остаётся как есть. */
export const cityName = (s) => { const v = String(s ?? '').trim(); return TOWN.get(v.toLowerCase()) ?? v; };
/** Все написания города: по ним его находит поиск. */
export const cityWords = (city) => [...TOWN].filter(([, en]) => en === city).map(([w]) => w).join(' ');
/** Город уже назван в адресе, пусть и на другом языке: второй раз его не показывают. */
export const cityInside = (address, city) => { const a = String(address ?? '').toLowerCase(); return !!city && [city.toLowerCase(), ...[...TOWN].filter(([, en]) => en === city).map(([w]) => w)].some((w) => a.includes(w)); };
export default ROWS;
