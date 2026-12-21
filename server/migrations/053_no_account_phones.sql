-- Телефона у аккаунтов пациентов, врачей и медцентров больше нет: всё общение внутри платформы.
-- Номер для связи есть только у медцентра (profiles.public_phone) и у страницы HealKap.
-- Сохранённые зашифрованные номера, их отпечатки и маски удаляются; восстановить их нельзя.
UPDATE users SET phone_hash = NULL, phone_enc = NULL, phone_mask = NULL
 WHERE role IN ('patient', 'doctor', 'clinic') AND (phone_hash IS NOT NULL OR phone_enc IS NOT NULL OR phone_mask IS NOT NULL);

-- У врачей номера для связи на странице тоже нет.
UPDATE profiles SET public_phone = '' WHERE kind <> 'clinic' AND public_phone <> '';

-- Номера из анкет регистрации врачей и пациентов и из заявок на изменение личных данных.
UPDATE registration_requests SET data = data - 'phone' WHERE role <> 'clinic' AND data ? 'phone';
UPDATE profile_change_requests SET data = data - 'phone' WHERE data ? 'phone';
UPDATE profile_change_requests r SET data = jsonb_set(r.data, '{page}', (r.data->'page') - 'publicPhone')
  FROM profiles p WHERE p.user_id = r.user_id AND p.kind <> 'clinic' AND r.data ? 'page' AND (r.data->'page') ? 'publicPhone';
