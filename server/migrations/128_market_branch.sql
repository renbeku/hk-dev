-- HealMarket в кабинете: филиал самовывоза в заказе и отдельные права на товары и на заказы.
-- Пусто: доставка, у учреждения один филиал или прежняя версия приложения. Такой заказ видят все филиалы.
ALTER TABLE orders ADD COLUMN branch_id uuid REFERENCES clinic_branches(id) ON DELETE SET NULL;

-- Раньше право «Заказы и товары» было одно. У кого оно было, у того остаются оба.
UPDATE clinic_members SET permissions = array_append(permissions, 'goods') WHERE 'orders' = ANY(permissions) AND NOT 'goods' = ANY(permissions);
UPDATE clinic_roles SET permissions = array_append(permissions, 'goods') WHERE 'orders' = ANY(permissions) AND NOT 'goods' = ANY(permissions);
UPDATE clinic_acting SET permissions = array_append(permissions, 'goods') WHERE 'orders' = ANY(permissions) AND NOT 'goods' = ANY(permissions);
