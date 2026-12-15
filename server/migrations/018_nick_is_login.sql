-- Ник страницы врача или медцентра (/p/ник) — это логин аккаунта. Тем, у кого есть логин, ник страницы
-- ставится равным логину. Если такой ник уже занят другой страницей, у этого профиля ник остаётся прежним.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.user_id, u.login FROM profiles p JOIN users u ON u.id = p.user_id
           WHERE u.login IS NOT NULL AND p.nick IS DISTINCT FROM u.login
             AND u.login ~ '^[a-z0-9][a-z0-9_.]{2,29}$'
             AND u.login NOT IN ('api','garant','master','admin','assets','p','index','sw','app','login','static','robots','favicon','manifest','healkap','support','help','www','root','null','undefined')
  LOOP
    BEGIN
      UPDATE profiles SET nick = r.login, updated_at = now() WHERE user_id = r.user_id;
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
  END LOOP;
END $$;
