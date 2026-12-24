-- Язык приложения у человека: на нём приходят push, уведомления и письма (server/src/lang.js). Пусто: русский, как раньше.
ALTER TABLE users ADD COLUMN lang text CHECK (lang ~ '^[a-z]{2}$');
