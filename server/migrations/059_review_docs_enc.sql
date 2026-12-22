-- Документы к отзывам вне платформы шифруются на сервере ключом HK_FILE_KEY (src/filekey.js): enc = 1 — данные и имя зашифрованы.
-- Шифротекст на 28 байт длиннее файла, поэтому предел размера чуть выше.
ALTER TABLE review_docs ADD COLUMN enc smallint;
ALTER TABLE review_docs DROP CONSTRAINT IF EXISTS review_docs_data_check;
ALTER TABLE review_docs ADD CONSTRAINT review_docs_data_check CHECK (octet_length(data) <= 10485760 + 64);
