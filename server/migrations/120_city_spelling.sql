-- Миграция 118 сравнивала город буква в букву: «ереван», «ЕРЕВАН», «Санкт Петербург» и «Էջմիածին» остались как были.
-- Здесь без учёта регистра, пробелов, дефисов и армянской «և», как cityKey в clinic/words-dict.mjs. Незнакомые города не меняются.
-- Регистр меняет translate, а не lower: lower зависит от настроек языка базы.
UPDATE users u SET city = m.en FROM (VALUES
  ('erevan', 'Yerevan'), ('ереван', 'Yerevan'), ('yerevan', 'Yerevan'), ('երևան', 'Yerevan'),
  ('эчмиадзин', 'Vagharshapat'), ('էջմիածին', 'Vagharshapat'), ('echmiadzin', 'Vagharshapat'), ('etchmiadzin', 'Vagharshapat'), ('ejmiatsin', 'Vagharshapat'), ('вагаршапат', 'Vagharshapat'), ('vagharshapat', 'Vagharshapat'), ('վաղարշապատ', 'Vagharshapat'),
  ('москва', 'Moscow'), ('moscow', 'Moscow'), ('մոսկվա', 'Moscow'),
  ('санкт петербург', 'Saint Petersburg'), ('saint petersburg', 'Saint Petersburg'), ('սանկտ պետերբուրգ', 'Saint Petersburg'),
  ('рига', 'Riga'), ('riga', 'Riga'), ('ռիգա', 'Riga'),
  ('гюмри', 'Gyumri'), ('gyumri', 'Gyumri'), ('գյումրի', 'Gyumri'),
  ('ванадзор', 'Vanadzor'), ('vanadzor', 'Vanadzor'), ('վանաձոր', 'Vanadzor'),
  ('абовян', 'Abovyan'), ('abovyan', 'Abovyan'), ('աբովյան', 'Abovyan'),
  ('капан', 'Kapan'), ('kapan', 'Kapan'), ('կապան', 'Kapan'),
  ('раздан', 'Hrazdan'), ('hrazdan', 'Hrazdan'), ('հրազդան', 'Hrazdan'),
  ('армавир', 'Armavir'), ('armavir', 'Armavir'), ('արմավիր', 'Armavir'),
  ('гавар', 'Gavar'), ('gavar', 'Gavar'), ('գավառ', 'Gavar'),
  ('артик', 'Artik'), ('artik', 'Artik'), ('արթիկ', 'Artik'),
  ('чаренцаван', 'Charentsavan'), ('charentsavan', 'Charentsavan'), ('չարենցավան', 'Charentsavan'),
  ('севан', 'Sevan'), ('sevan', 'Sevan'), ('սևան', 'Sevan'),
  ('масис', 'Masis'), ('masis', 'Masis'), ('մասիս', 'Masis'),
  ('арташат', 'Artashat'), ('artashat', 'Artashat'), ('արտաշատ', 'Artashat'),
  ('иджеван', 'Ijevan'), ('ijevan', 'Ijevan'), ('իջևան', 'Ijevan'),
  ('горис', 'Goris'), ('goris', 'Goris'), ('գորիս', 'Goris'),
  ('аштарак', 'Ashtarak'), ('ashtarak', 'Ashtarak'), ('աշտարակ', 'Ashtarak'),
  ('дилижан', 'Dilijan'), ('dilijan', 'Dilijan'), ('դիլիջան', 'Dilijan'),
  ('джермук', 'Jermuk'), ('jermuk', 'Jermuk'), ('ջերմուկ', 'Jermuk')
) AS m(name, en)
WHERE u.city <> '' AND u.city <> m.en
  AND replace(replace(btrim(regexp_replace(translate(u.city,
    'ABCDEFGHIJKLMNOPQRSTUVWXYZАБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯЁԱԲԳԴԵԶԷԸԹԺԻԼԽԾԿՀՁՂՃՄՅՆՇՈՉՊՋՌՍՎՏՐՑՒՓՔՕՖ',
    'abcdefghijklmnopqrstuvwxyzабвгдежзийклмнопрстуфхцчшщъыьэюяёաբգդեզէըթժիլխծկհձղճմյնշոչպջռսվտրցւփքօֆ'),
    '[[:space:]‐‑–—-]+', ' ', 'g')), 'եւ', 'և'), 'եվ', 'և') = m.name;
