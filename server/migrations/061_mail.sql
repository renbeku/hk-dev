-- Письма на почту: отметка, что пациенту уже отправлено напоминание о записи (за сутки).
ALTER TABLE appointments ADD COLUMN reminded_at timestamptz;
