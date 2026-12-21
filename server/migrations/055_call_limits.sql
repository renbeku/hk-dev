-- Звонки в переписке пациентов. calls_policy: all — звонить могут все собеседники, none — только писать.
-- call_mutes: от этого собеседника звонки не приходят (выключено в меню переписки), писать он по-прежнему может.
ALTER TABLE users ADD COLUMN calls_policy text NOT NULL DEFAULT 'all' CHECK (calls_policy IN ('all','none'));
CREATE TABLE call_mutes (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, muted_id),
  CHECK (user_id <> muted_id)
);
