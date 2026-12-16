-- Изменение данных врача или медцентра (имя, город, телефон, почта, фото) — только через модерацию.
-- Пока заявка не одобрена, в приложении и на странице остаются прежние данные. Одна заявка на проверке на человека.
CREATE TABLE profile_change_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data        jsonb NOT NULL DEFAULT '{}',
  photo       bytea,
  photo_mime  text,
  remove_photo boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  decided_by  uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX profile_change_one_pending ON profile_change_requests(user_id) WHERE status = 'pending';
CREATE INDEX profile_change_status ON profile_change_requests(status, created_at);
