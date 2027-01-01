-- Опубликованные отзывы: выбор порции и полный итог рейтинга по одному профилю.
CREATE INDEX IF NOT EXISTS reviews_public_stream ON reviews(profile_id, created_at DESC, id DESC) WHERE status = 'published';
