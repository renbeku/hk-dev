-- Кто принимает персонал (решение владельца от 26.12.2026): врачей главврач и владелец, остальных управляющий и владелец.
-- Право «Приглашать врачей» остаётся только у главврачей и тех, кто их сейчас замещает; у остальных оно всё равно больше не действует.
UPDATE clinic_members SET permissions = array_append(permissions, 'doctors.manage') WHERE post = 'chief' AND status <> 'dismissed' AND NOT 'doctors.manage' = ANY(permissions);
UPDATE clinic_members SET permissions = array_remove(permissions, 'doctors.manage') WHERE role <> 'owner' AND post IS DISTINCT FROM 'chief' AND 'doctors.manage' = ANY(permissions);
UPDATE clinic_acting SET permissions = array_append(permissions, 'doctors.manage') WHERE post = 'chief' AND ended_at IS NULL AND until > now() AND NOT 'doctors.manage' = ANY(permissions);
UPDATE clinic_acting SET permissions = array_remove(permissions, 'doctors.manage') WHERE post <> 'chief' AND 'doctors.manage' = ANY(permissions);
UPDATE clinic_roles SET permissions = array_remove(permissions, 'doctors.manage') WHERE 'doctors.manage' = ANY(permissions);
