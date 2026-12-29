-- Запись на анализы в лабораторию. Врача в ней нет: на его месте в appointments стоит сама лаборатория (doctor_id = clinic_id).
-- Сколько человек филиал принимает одновременно.
ALTER TABLE clinic_branches ADD COLUMN capacity smallint NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 50);
-- Анализ: подготовка, через сколько дней готов результат (0: в тот же день) и можно ли прийти без записи.
ALTER TABLE clinic_services
  ADD COLUMN prep       text NOT NULL DEFAULT '',
  ADD COLUMN ready_days smallint CHECK (ready_days BETWEEN 0 AND 60),
  ADD COLUMN walk_in    boolean NOT NULL DEFAULT false;
-- Анализы одной записи: [{ id, name, price, prep, ready }]. Название, цена и подготовка остаются такими, какими были при записи.
ALTER TABLE appointments ADD COLUMN tests jsonb;
-- Управляющий и администратор лаборатории ведут записи. У тех, кого уже завели, права записаны в строке сотрудника.
UPDATE clinic_members m SET permissions = array_append(m.permissions, 'appts.manage')
  FROM clinics c WHERE c.user_id = m.clinic_id AND c.kind = 'lab' AND m.post IN ('manager','admin') AND 'appts.view' = ANY(m.permissions) AND NOT 'appts.manage' = ANY(m.permissions);
