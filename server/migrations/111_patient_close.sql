-- Карточку пациента закрыли по его просьбе: приёмы были, и до конца срока хранения их не стираем (docs/CLINIC_PLAN.md, «Стирание карточки»).
-- Закрытой карточки нет в списках, поиске и поздравлениях. Если пациент сам запишется снова, она откроется.
ALTER TABLE clinic_patients ADD COLUMN closed_at timestamptz, ADD COLUMN closed_by text;
CREATE INDEX clinic_patients_closed ON clinic_patients(clinic_id, closed_at) WHERE closed_at IS NOT NULL;
