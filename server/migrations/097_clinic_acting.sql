-- Исполняющий обязанности: на время отпуска сотрудник получает должность, границу и права другого. В срок всё снимается само.
-- Права записаны такими, какими были в день назначения. Переписка не передаётся: её ключ остался бы на компьютере после срока.
CREATE TABLE clinic_acting (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id      uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  member_id      uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,   -- кто замещает
  for_id         uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,   -- кого
  post           text NOT NULL CHECK (post IN ('manager','chief','head','admin')),
  reach          text NOT NULL CHECK (reach IN ('clinic','departments')),
  branch_ids     uuid[] NOT NULL,
  department_ids uuid[] NOT NULL,
  permissions    text[] NOT NULL CHECK (NOT 'chats' = ANY(permissions)),
  temp           boolean NOT NULL DEFAULT false,   -- вход создан врачу только на этот срок
  until          timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  ended_at       timestamptz,
  CHECK (member_id <> for_id)
);
CREATE INDEX clinic_acting_member ON clinic_acting(member_id, until) WHERE ended_at IS NULL;
CREATE INDEX clinic_acting_for ON clinic_acting(for_id, until) WHERE ended_at IS NULL;
