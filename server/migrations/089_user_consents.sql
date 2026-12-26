-- Согласие на обработку персональных данных: какую редакцию документов и на каком языке человек принял и когда.
-- Новая редакция добавляет строку, прежние остаются. У аккаунтов, созданных раньше, строк нет: задним числом согласие не записывается.
-- Вместе с аккаунтом строки стираются, отметка о согласии остаётся в журнале действий (app.register).
CREATE TABLE user_consents (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version     date NOT NULL,
  lang        text NOT NULL CHECK (lang IN ('ru','en','hy')),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, version)
);
