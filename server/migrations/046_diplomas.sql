-- Дипломы и сертификаты врача или медцентра с фото документа. Врач сам загружает их в приложении,
-- модератор HealKap проверяет в панели: одобренные видны пациентам на странице (в приложении и на сайте).
CREATE TABLE diplomas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  place text NOT NULL DEFAULT '' CHECK (length(place) <= 160),
  year int CHECK (year BETWEEN 1950 AND 2100),
  mime text NOT NULL,
  size int NOT NULL,
  data bytea NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid
);
CREATE INDEX diplomas_user ON diplomas(user_id, created_at);
CREATE INDEX diplomas_pending ON diplomas(created_at) WHERE status = 'pending';
