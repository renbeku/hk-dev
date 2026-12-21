-- Свои данные сотрудников (имя, фото) меняются только через модерацию:
-- заявку админа одобряет главный админ (или супер админ), заявку главного админа — только супер админ.
-- Супер админ меняет свои данные сам: выше него никого нет.
CREATE TABLE staff_changes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('name', 'avatar', 'avatar_delete')),
  name        text CHECK (name IS NULL OR char_length(name) BETWEEN 2 AND 80),
  mime        text CHECK (mime IS NULL OR mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data        bytea CHECK (data IS NULL OR octet_length(data) <= 2097152),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz,
  reason      text CHECK (reason IS NULL OR char_length(reason) <= 1000)
);
-- Одна ожидающая заявка каждого вида: новая заменяет прежнюю.
CREATE UNIQUE INDEX staff_changes_pending ON staff_changes(user_id, kind) WHERE status = 'pending';
CREATE INDEX staff_changes_status ON staff_changes(status, created_at);
