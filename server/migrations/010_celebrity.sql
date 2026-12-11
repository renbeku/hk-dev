-- Синяя галочка «медийная личность»: назначает только владелец платформы.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS celebrity boolean NOT NULL DEFAULT false;
