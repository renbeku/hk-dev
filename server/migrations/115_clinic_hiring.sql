-- Кто принимает персонал (решение владельца от 27.12.2026, отменяет миграцию 108): врачей главврач и владелец, остальных управляющий и владелец.
-- Право «Добавлять и исключать врачей» остаётся только у главврачей и тех, кто их сейчас замещает.
UPDATE clinic_members SET permissions = array_remove(permissions, 'doctors.manage') WHERE role <> 'owner' AND post IS DISTINCT FROM 'chief' AND 'doctors.manage' = ANY(permissions);
UPDATE clinic_acting SET permissions = array_remove(permissions, 'doctors.manage') WHERE post <> 'chief' AND 'doctors.manage' = ANY(permissions);
