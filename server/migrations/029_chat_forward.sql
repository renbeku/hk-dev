-- Пересланные сообщения: копия сообщения (вместе с вложением) в другой переписке, с пометкой «Пересланное».
ALTER TABLE chat_messages ADD COLUMN forwarded boolean NOT NULL DEFAULT false;
