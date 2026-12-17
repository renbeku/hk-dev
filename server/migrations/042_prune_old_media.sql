-- ПРАВИЛО: при замене фона, фото или другого файла прежний удаляется с сервера.
-- Разовая чистка: удаляем фоны, которые сейчас нигде не стоят (платформа, панель, панель для админов).
DELETE FROM background_images b
 WHERE NOT EXISTS (SELECT 1 FROM platform_settings s WHERE s.value::text LIKE '%' || b.id::text || '%');
-- Фото из закрытых заявок на изменение данных больше не нужны.
UPDATE profile_change_requests SET photo = NULL WHERE status <> 'pending' AND photo IS NOT NULL;
-- Если у человека есть фото из приложения, а над ним осталось прежнее фото страницы профиля, которое было раньше, — убираем прежнее.
DELETE FROM profile_media pm USING user_avatars ua
 WHERE pm.profile_id = ua.user_id AND pm.kind = 'avatar' AND pm.created_at < ua.updated_at;
