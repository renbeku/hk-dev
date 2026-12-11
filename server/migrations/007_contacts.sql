-- Поиск получателей по почте и городу. Почта хранится как HMAC (для поиска) и в гибридном шифровании; открытым текстом не хранится.
ALTER TABLE users ADD COLUMN email_hash text;
ALTER TABLE users ADD COLUMN email_enc text;
ALTER TABLE users ADD COLUMN city text NOT NULL DEFAULT '';
CREATE INDEX users_email_hash ON users(email_hash) WHERE email_hash IS NOT NULL;
CREATE INDEX users_city ON users(city) WHERE city <> '';
