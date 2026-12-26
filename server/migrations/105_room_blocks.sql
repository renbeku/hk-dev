-- Кабинет закрыт на время: ремонт, уборка, процедура без записи. Пока он закрыт, записать в него нельзя.
CREATE TABLE clinic_room_blocks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  room_id    uuid NOT NULL REFERENCES clinic_rooms(id) ON DELETE CASCADE,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  reason_enc text,                                    -- в причине могут назвать человека, поэтому она зашифрована ключом сервера
  member_id  uuid REFERENCES clinic_members(id) ON DELETE SET NULL,
  who        text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at)
);
CREATE INDEX clinic_room_blocks_time ON clinic_room_blocks(room_id, ends_at);
CREATE TRIGGER clinic_room_blocks_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_room_blocks FOR EACH ROW EXECUTE FUNCTION clinic_bump();
