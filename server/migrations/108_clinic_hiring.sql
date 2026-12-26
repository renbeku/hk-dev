-- Кто ведёт персонал (решение владельца от 26.12.2026, заменяет правило миграции 102): врачей и сотрудников филиала вносят и удаляют управляющий, главврач и владелец.
-- Право «Добавлять и исключать врачей» получают нынешние управляющие и те, кто их сейчас замещает.
UPDATE clinic_members SET permissions = array_append(permissions, 'doctors.manage') WHERE post = 'manager' AND status <> 'dismissed' AND NOT 'doctors.manage' = ANY(permissions);
UPDATE clinic_acting SET permissions = array_append(permissions, 'doctors.manage') WHERE post = 'manager' AND ended_at IS NULL AND until > now() AND NOT 'doctors.manage' = ANY(permissions);
