-- Сотрудники медцентра входят по Passkey: приложение аутентификатор и резервные коды убраны, их секреты больше не хранятся.
ALTER TABLE clinic_members DROP COLUMN totp_secret, DROP COLUMN totp_last_step, DROP COLUMN totp_backup, DROP COLUMN failures, DROP COLUMN locked_until;
ALTER TABLE clinic_tickets DROP COLUMN totp_secret;
