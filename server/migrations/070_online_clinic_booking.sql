-- Запись пациента из приложения к врачу медцентра: она попадает в кабинет медцентра с источником «Приложение HealKap».
ALTER TABLE appointments DROP CONSTRAINT appointments_source_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_source_check CHECK (source IN ('phone','visit','referral','site','other','app'));
