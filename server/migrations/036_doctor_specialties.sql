-- Врач может сменить основную специальность и добавить дополнительные (до 4) — через модерацию.
ALTER TABLE profiles ADD COLUMN specialties_extra text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(specialties_extra) <= 4);
