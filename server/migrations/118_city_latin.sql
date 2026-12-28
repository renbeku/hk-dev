-- Город во всех аккаунтах латиницей, как в списке при регистрации (решение владельца от 28.12.2026). Дальше за этим следит cityName в clinic/words-dict.mjs.
-- Зашифрованные карточки пациентов медцентра переводятся при чтении.
UPDATE users u SET city = m.en FROM (VALUES
  ('Ереван', 'Yerevan'), ('Երևան', 'Yerevan'),
  ('Москва', 'Moscow'), ('Մոսկվա', 'Moscow'),
  ('Санкт-Петербург', 'Saint Petersburg'), ('Սանկտ Պետերբուրգ', 'Saint Petersburg'),
  ('Рига', 'Riga'), ('Ռիգա', 'Riga'),
  ('Гюмри', 'Gyumri'), ('Գյումրի', 'Gyumri'),
  ('Ванадзор', 'Vanadzor'), ('Վանաձոր', 'Vanadzor'),
  ('Вагаршапат', 'Vagharshapat'), ('Վաղարշապատ', 'Vagharshapat'),
  ('Абовян', 'Abovyan'), ('Աբովյան', 'Abovyan'),
  ('Капан', 'Kapan'), ('Կապան', 'Kapan'),
  ('Раздан', 'Hrazdan'), ('Հրազդան', 'Hrazdan'),
  ('Армавир', 'Armavir'), ('Արմավիր', 'Armavir'),
  ('Гавар', 'Gavar'), ('Գավառ', 'Gavar'),
  ('Артик', 'Artik'), ('Արթիկ', 'Artik'),
  ('Чаренцаван', 'Charentsavan'), ('Չարենցավան', 'Charentsavan'),
  ('Севан', 'Sevan'), ('Սևան', 'Sevan'),
  ('Масис', 'Masis'), ('Մասիս', 'Masis'),
  ('Арташат', 'Artashat'), ('Արտաշատ', 'Artashat'),
  ('Иджеван', 'Ijevan'), ('Իջևան', 'Ijevan'),
  ('Горис', 'Goris'), ('Գորիս', 'Goris'),
  ('Аштарак', 'Ashtarak'), ('Աշտարակ', 'Ashtarak'),
  ('Дилижан', 'Dilijan'), ('Դիլիջան', 'Dilijan'),
  ('Джермук', 'Jermuk'), ('Ջերմուկ', 'Jermuk'),
  ('Erevan', 'Yerevan'), ('Эчмиадзин', 'Vagharshapat')
) AS m(name, en) WHERE btrim(u.city) = m.name;
