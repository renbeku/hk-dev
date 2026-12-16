-- Реакция ❤️ на сообщение в переписке: ставит любой из двух участников, видят оба.
CREATE TABLE chat_reactions (
  message_id uuid NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      text NOT NULL DEFAULT '❤️' CHECK (emoji = '❤️'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
