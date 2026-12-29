-- Звонки и сообщения пациентов принимают владелец и те, кому он это включил (право chats). Раньше право шло вместе с должностью и набором прав.
-- Кто ведёт переписку сейчас, у того она остаётся. Сотрудникам отделения она была закрыта, даже если право записано: убираем, чтобы не открылась сама.
UPDATE clinic_members SET permissions = array_remove(permissions, 'chats') WHERE role <> 'owner' AND reach <> 'clinic' AND 'chats' = ANY(permissions);
UPDATE clinic_roles SET permissions = array_remove(permissions, 'chats') WHERE 'chats' = ANY(permissions);

-- Кто из сотрудников ответил и кто отклонил. Ответившего видит только само учреждение. Без внешнего ключа: человек мог уйти, история звонков остаётся.
ALTER TABLE chat_calls ADD COLUMN answered_member uuid;
ALTER TABLE chat_calls ADD COLUMN declined_by uuid[] NOT NULL DEFAULT '{}';
-- Итог звонка в переписке: по нему находится ответивший.
ALTER TABLE chat_calls ADD COLUMN message_id uuid;
CREATE INDEX chat_calls_message ON chat_calls(message_id) WHERE message_id IS NOT NULL;
-- Когда это рабочее место последний раз спрашивало о входящих: по нему видно, есть ли кому ответить.
ALTER TABLE sessions ADD COLUMN calls_seen_at timestamptz;
