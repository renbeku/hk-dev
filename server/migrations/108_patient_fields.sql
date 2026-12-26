-- Город и пол пациента, которые внёс медцентр. Зашифрованы ключом сервера, как телефон и дата рождения.
-- То, что пациент указал в своём аккаунте, сюда не копируется: см. server/src/patient-filter.js.
ALTER TABLE clinic_patients ADD COLUMN city_enc text, ADD COLUMN sex_enc text;

-- Филиал, где завели карточку. База одна на медцентр; вместе с филиалами из записей это даёт пометку, где пациент был.
-- У прежних карточек это филиал первой записи, а если записей нет, основной.
ALTER TABLE clinic_patients ADD COLUMN branch_id uuid REFERENCES clinic_branches(id) ON DELETE SET NULL;
UPDATE clinic_patients p SET branch_id = coalesce(
  (SELECT a.branch_id FROM appointments a WHERE a.clinic_patient_id = p.id AND a.branch_id IS NOT NULL ORDER BY a.number LIMIT 1),
  (SELECT b.id FROM clinic_branches b WHERE b.clinic_id = p.clinic_id AND b.main));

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
