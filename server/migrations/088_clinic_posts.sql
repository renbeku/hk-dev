-- Кабинет медцентра: должности и подчинение. Права нынешних сотрудников не меняются.
-- Главврач в медцентре один. Приостановленный место не занимает: на время его отсутствия можно назначить другого.
CREATE UNIQUE INDEX clinic_members_chief ON clinic_members(clinic_id) WHERE post = 'chief' AND status IN ('invited','active');
-- У врача медцентра один вход в кабинет.
CREATE UNIQUE INDEX clinic_members_doctor ON clinic_members(clinic_id, doctor_id) WHERE doctor_id IS NOT NULL AND status <> 'dismissed';
-- Кто приостановил доступ: заведующий не может вернуть того, кого приостановил главврач или владелец.
ALTER TABLE clinic_members ADD COLUMN suspended_by text CHECK (suspended_by IN ('owner','chief','head','admin'));
