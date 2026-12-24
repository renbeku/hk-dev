-- «Отправленные»: письма, ушедшие по кнопке «Отправить» («Мониторинг», блок «Почта»): адрес, тема и текст
-- зашифрованы ключом сервера HK_FILE_KEY (routes/owner-mail.js). Автоматические письма платформы сюда не пишутся.
CREATE TABLE owner_mail (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_enc text NOT NULL,
  subject_enc text NOT NULL,
  body_enc text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_mail_sent ON owner_mail(owner_id, sent_at DESC, id DESC);
