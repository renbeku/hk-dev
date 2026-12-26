-- Поздравления пациентов от имени медцентра (docs/CLINIC_PLAN.md, «Поздравления»). Тексты готовые, своего текста, цен и ссылок в них нет.
CREATE TABLE clinic_greetings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  occasion    text NOT NULL,                                   -- повод из server/src/greetings.js
  year        int  NOT NULL,                                   -- за какой год: одно поздравление с поводом в год
  day         date NOT NULL,                                   -- день отправки по времени медцентра
  title       text NOT NULL,
  body        text NOT NULL,
  member_id   uuid REFERENCES clinic_members(id) ON DELETE SET NULL,
  member_name text NOT NULL,                                   -- кто отправил
  sent        int  NOT NULL,                                   -- скольким ушло; после стирания карточек число остаётся
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_greetings_clinic ON clinic_greetings(clinic_id, created_at DESC);

-- Кому ушло: ссылка на карточку, без имени. Карточку стёрли, и строки не остаётся.
CREATE TABLE clinic_greeting_people (
  greeting_id uuid NOT NULL REFERENCES clinic_greetings(id) ON DELETE CASCADE,
  patient_id  uuid NOT NULL REFERENCES clinic_patients(id) ON DELETE CASCADE,
  occasion    text NOT NULL,
  year        int  NOT NULL,
  day         date NOT NULL,
  PRIMARY KEY (greeting_id, patient_id),
  UNIQUE (patient_id, occasion, year),
  UNIQUE (patient_id, day)
);

-- «Не получать»: отказ пациента от поздравлений этого медцентра. Новая запись его не снимает, снимает только сам пациент.
CREATE TABLE clinic_greeting_offs (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, clinic_id)
);
CREATE INDEX clinic_greeting_offs_clinic ON clinic_greeting_offs(clinic_id);

-- Право «Поздравлять пациентов» есть у владельца и администратора.
UPDATE clinic_members SET permissions = array_append(permissions, 'greet') WHERE post = 'admin' AND status <> 'dismissed' AND NOT 'greet' = ANY(permissions);
UPDATE clinic_acting SET permissions = array_append(permissions, 'greet') WHERE post = 'admin' AND ended_at IS NULL AND until > now() AND NOT 'greet' = ANY(permissions);
