-- Галерея фонов: суперадмин загружает фото в галерею и в любой момент ставит любое из них фоном
-- (приложение, панель, панель админов). Фото из галереи не удаляются при смене фона — только вручную.
-- Фото не из галереи (старые загрузки) по-прежнему удаляются, когда перестают где-либо использоваться.
ALTER TABLE background_images ADD COLUMN IF NOT EXISTS in_gallery boolean NOT NULL DEFAULT false;
UPDATE background_images SET in_gallery = true;
