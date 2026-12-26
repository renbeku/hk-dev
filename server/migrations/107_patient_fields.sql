-- Город и пол пациента, которые внёс медцентр. Зашифрованы ключом сервера, как телефон и дата рождения.
-- То, что пациент указал в своём аккаунте, сюда не копируется: см. server/src/patient-filter.js.
ALTER TABLE clinic_patients ADD COLUMN city_enc text, ADD COLUMN sex_enc text;
