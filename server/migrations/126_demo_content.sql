-- Посты и товары демо группы (просьба владельца от 29.12.2026). Тексты и фото лежат файлами (src/demo-content), здесь только:
-- когда их добавили и настоящие просмотры и лайки людей. Группа создаётся файлом 20261228_demo776.sql, он идёт позже, поэтому связи с ней нет: строки стирает код вместе с группой.
CREATE TABLE hk_demo_content (
  batch text PRIMARY KEY,
  added_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now())
);
CREATE TABLE hk_demo_marks (
  item_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mark text NOT NULL CHECK (mark IN ('view','like')),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, mark, user_id)
);
CREATE INDEX hk_demo_marks_user ON hk_demo_marks(user_id);
