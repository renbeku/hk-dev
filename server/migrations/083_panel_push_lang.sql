-- Язык панели на этом телефоне: на нём приходят push владельцу и админам (server/src/panel-lang.js). Пусто: русский, как раньше.
ALTER TABLE panel_push_subscriptions ADD COLUMN lang text CHECK (lang IN ('ru', 'en', 'hy'));
