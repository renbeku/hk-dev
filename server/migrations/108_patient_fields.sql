-- Город и пол пациента, которые внёс медцентр. Зашифрованы ключом сервера, как телефон и дата рождения.
-- То, что пациент указал в своём аккаунте, сюда не копируется: см. server/src/patient-filter.js.
ALTER TABLE clinic_patients ADD COLUMN city_enc text, ADD COLUMN sex_enc text;

-- Разрешения пациента медцентру видеть дату рождения, пол и город из его аккаунта. Для каждого медцентра своё.
-- Отозванное разрешение остаётся с датой отзыва, новое добавляет строку: история согласия не теряется.
CREATE TABLE clinic_consents (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  version    date NOT NULL,
  lang       text NOT NULL CHECK (lang IN ('ru','en','hy')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX clinic_consents_active ON clinic_consents(user_id, clinic_id) WHERE revoked_at IS NULL;
CREATE INDEX clinic_consents_clinic ON clinic_consents(clinic_id);
