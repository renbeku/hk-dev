-- Запись онлайн по услуге: пациент выбирает услугу из каталога медцентра в приложении.
ALTER TABLE clinic_services
  ADD COLUMN online  boolean NOT NULL DEFAULT true,    -- можно выбрать при записи в приложении
  ADD COLUMN confirm boolean NOT NULL DEFAULT true;    -- запись сначала подтверждает медцентр, как и раньше
