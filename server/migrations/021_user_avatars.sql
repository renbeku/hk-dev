-- Фото профиля из приложения (пациенты, врачи, медцентры): видят собеседники в чатах и звонках.
CREATE TABLE user_avatars (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime       text NOT NULL,
  data       bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
