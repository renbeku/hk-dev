-- Вход в приложение по логину и паролю (пока не подключена отправка SMS).
-- Логин хранится в нижнем регистре и уникален; пароль — только как хеш scrypt с солью.
-- Дата рождения и пол — из анкеты регистрации (имя и город уже есть в users).
ALTER TABLE users ADD COLUMN login text UNIQUE CHECK (login ~ '^[a-z0-9._]{3,20}$');
ALTER TABLE users ADD COLUMN pw_hash text;
ALTER TABLE users ADD COLUMN birth date;
ALTER TABLE users ADD COLUMN sex text CHECK (sex IN ('Женский', 'Мужской'));
-- Защита от перебора пароля: после серии неудач вход по логину временно закрыт.
ALTER TABLE users ADD COLUMN login_failures integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN login_locked_until timestamptz;
