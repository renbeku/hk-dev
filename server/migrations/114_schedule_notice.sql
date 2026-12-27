-- Когда медцентр последний раз менял график врача: через пять минут тишины врач получает одно уведомление обо всех правках.
ALTER TABLE clinic_staff ADD COLUMN schedule_changed_at timestamptz;
CREATE INDEX clinic_staff_schedule_changed ON clinic_staff(schedule_changed_at) WHERE schedule_changed_at IS NOT NULL;
