-- Видео и звук отдаются кусками: без сжатия в TOAST PostgreSQL читает только нужные страницы (substring),
-- а не распаковывает весь файл на каждый запрос. Медиа и так сжаты (mp4, jpeg), место почти не меняется.
-- Действует для новых файлов; старые останутся как есть и работают так же, только медленнее на больших видео.
ALTER TABLE chat_media ALTER COLUMN data SET STORAGE EXTERNAL;
ALTER TABLE hk_media ALTER COLUMN data SET STORAGE EXTERNAL;
