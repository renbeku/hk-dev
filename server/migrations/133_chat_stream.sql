-- A stable cursor for message delivery. Existing timestamps are millisecond-rounded on clients.
-- Serialize all writers of one chat on its own row before allocating a sequence value.
ALTER TABLE chat_messages ADD COLUMN stream_seq bigint;
CREATE SEQUENCE chat_messages_stream_seq_seq OWNED BY chat_messages.stream_seq;
WITH numbered AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM chat_messages)
UPDATE chat_messages m SET stream_seq = numbered.n FROM numbered WHERE m.id = numbered.id;
SELECT setval('chat_messages_stream_seq_seq', coalesce(max(stream_seq), 0) + 1, false) FROM chat_messages;
ALTER TABLE chat_messages ALTER COLUMN stream_seq SET NOT NULL;
CREATE UNIQUE INDEX chat_messages_stream ON chat_messages(chat_id, stream_seq);
CREATE FUNCTION chat_messages_assign_stream() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A transaction inserting a later message cannot commit ahead of the earlier writer for the same chat.
  PERFORM 1 FROM chats WHERE id = NEW.chat_id FOR NO KEY UPDATE;
  NEW.stream_seq := nextval('chat_messages_stream_seq_seq');
  RETURN NEW;
END $$;
CREATE TRIGGER chat_messages_assign_stream_before_insert BEFORE INSERT ON chat_messages
FOR EACH ROW EXECUTE FUNCTION chat_messages_assign_stream();
