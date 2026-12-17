-- Отзывы: оставляются только по окончании приёма или заказа (звёзды + текст обязательны), проходят модерацию.
-- Автор отзыв не удаляет и не меняет; удалить отзыв может только супер админ.
ALTER TABLE reviews DROP CONSTRAINT IF EXISTS reviews_status_check;
UPDATE reviews SET status = 'rejected' WHERE status = 'hidden';
ALTER TABLE reviews ADD CONSTRAINT reviews_status_check CHECK (status IN ('pending', 'published', 'rejected'));
ALTER TABLE reviews ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE reviews
  ADD COLUMN appointment_id uuid REFERENCES appointments(id) ON DELETE SET NULL,
  ADD COLUMN order_id uuid REFERENCES orders(id) ON DELETE SET NULL;
-- На один приём или заказ — один действующий отзыв (отклонённый можно написать заново).
CREATE UNIQUE INDEX reviews_one_per_appt ON reviews(appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'rejected';
CREATE UNIQUE INDEX reviews_one_per_order ON reviews(order_id) WHERE order_id IS NOT NULL AND status <> 'rejected';
CREATE INDEX reviews_status ON reviews(status, created_at);
