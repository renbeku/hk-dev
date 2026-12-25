-- Кабинет медцентра: должности, подчинение и отделения по филиалам. Права нынешних сотрудников не меняются.
-- Врач работает в приложении на телефоне, у медсестры входа нет: таких должностей в кабинете нет. До этой миграции кабинет их не выдавал.
UPDATE clinic_members SET post = 'other' WHERE post IN ('nurse','doctor');
UPDATE clinic_members SET reach = 'departments' WHERE reach = 'own';
ALTER TABLE clinic_members DROP CONSTRAINT clinic_members_post_check, DROP CONSTRAINT clinic_members_reach_check;
ALTER TABLE clinic_members
  ADD CONSTRAINT clinic_members_post_check CHECK (post IN ('manager','chief','head','admin','reception','other')),
  ADD CONSTRAINT clinic_members_reach_check CHECK (reach IN ('clinic','departments')),
  -- Кто приостановил доступ: главврач не может вернуть того, кого приостановил управляющий или владелец.
  ADD COLUMN suspended_by text CHECK (suspended_by IN ('owner','manager','chief','admin'));
-- Врач медцентра связан не больше чем с одним сотрудником кабинета.
CREATE UNIQUE INDEX clinic_members_doctor ON clinic_members(clinic_id, doctor_id) WHERE doctor_id IS NOT NULL AND status <> 'dismissed';

-- Отделение относится к одному филиалу. Прежние отделения попадают в основной, перенести их может владелец.
ALTER TABLE clinic_departments ADD COLUMN branch_id uuid REFERENCES clinic_branches(id) ON DELETE CASCADE;
UPDATE clinic_departments d SET branch_id = b.id FROM clinic_branches b WHERE b.clinic_id = d.clinic_id AND b.main;
ALTER TABLE clinic_departments ALTER COLUMN branch_id SET NOT NULL, ADD CONSTRAINT clinic_departments_branch UNIQUE (id, branch_id);
DROP INDEX clinic_departments_name;
CREATE UNIQUE INDEX clinic_departments_name ON clinic_departments(branch_id, lower(name)) WHERE archived_at IS NULL;

-- В одном филиале у врача одно отделение, в разных филиалах отделения могут быть разные.
CREATE TABLE clinic_staff_departments (
  clinic_id     uuid NOT NULL,
  doctor_id     uuid NOT NULL,
  department_id uuid NOT NULL,
  branch_id     uuid NOT NULL,
  PRIMARY KEY (doctor_id, department_id),
  CONSTRAINT clinic_staff_departments_one UNIQUE (clinic_id, doctor_id, branch_id),
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES clinic_staff(clinic_id, doctor_id) ON DELETE CASCADE,
  FOREIGN KEY (department_id, branch_id) REFERENCES clinic_departments(id, branch_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX clinic_staff_departments_dept ON clinic_staff_departments(department_id);
INSERT INTO clinic_staff_departments(clinic_id, doctor_id, department_id, branch_id)
  SELECT s.clinic_id, s.doctor_id, d.id, d.branch_id FROM clinic_staff s JOIN clinic_departments d ON d.id = s.department_id WHERE d.archived_at IS NULL;
ALTER TABLE clinic_staff DROP COLUMN department_id;

-- О каком филиале строка истории: управляющий видит историю только своего. У прежних строк филиала нет.
ALTER TABLE clinic_audit ADD COLUMN branch_id uuid;
CREATE INDEX clinic_audit_branch ON clinic_audit(clinic_id, branch_id, id DESC) WHERE branch_id IS NOT NULL;
