-- Раздел 18 ТЗ (панель суперадмина): справочники, скрытие официальных публикаций, включение и отключение платформы,
-- тариф «Платина» (для галочки по тарифу).

-- Справочники: медицинские специальности и категории услуг. Не удаляются, а уходят в архив.
CREATE TABLE specialties (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  names      jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort       int NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE service_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  names      jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort       int NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO specialties(slug, names, sort) VALUES
  ('therapist',        '{"ru":"Терапевт","en":"General practitioner"}', 10),
  ('pediatrician',     '{"ru":"Педиатр","en":"Pediatrician"}', 20),
  ('cardiologist',     '{"ru":"Кардиолог","en":"Cardiologist"}', 30),
  ('neurologist',      '{"ru":"Невролог","en":"Neurologist"}', 40),
  ('dermatologist',    '{"ru":"Дерматолог","en":"Dermatologist"}', 50),
  ('gynecologist',     '{"ru":"Гинеколог","en":"Gynecologist"}', 60),
  ('urologist',        '{"ru":"Уролог","en":"Urologist"}', 70),
  ('ophthalmologist',  '{"ru":"Офтальмолог","en":"Ophthalmologist"}', 80),
  ('ent',              '{"ru":"Отоларинголог (ЛОР)","en":"ENT specialist"}', 90),
  ('dentist',          '{"ru":"Стоматолог","en":"Dentist"}', 100),
  ('endocrinologist',  '{"ru":"Эндокринолог","en":"Endocrinologist"}', 110),
  ('orthopedist',      '{"ru":"Ортопед","en":"Orthopedist"}', 120);
INSERT INTO service_categories(slug, names, sort) VALUES
  ('consultation',  '{"ru":"Консультации","en":"Consultations"}', 10),
  ('diagnostics',   '{"ru":"Диагностика","en":"Diagnostics"}', 20),
  ('laboratory',    '{"ru":"Анализы","en":"Laboratory tests"}', 30),
  ('procedures',    '{"ru":"Процедуры","en":"Procedures"}', 40),
  ('surgery',       '{"ru":"Хирургия","en":"Surgery"}', 50),
  ('checkup',       '{"ru":"Чекапы","en":"Check-ups"}', 60);

-- Официальные публикации HealKap: сами записи неизменяемы, поэтому скрытие хранится отдельно.
CREATE TABLE hk_post_hidden (
  post_id   uuid PRIMARY KEY REFERENCES hk_posts(id),
  hidden_by uuid REFERENCES users(id),
  reason    text NOT NULL,
  hidden_at timestamptz NOT NULL DEFAULT now()
);

-- Включение и отключение платформы целиком (отличается от режима обслуживания: закрыты и публичные страницы).
INSERT INTO platform_settings(key, value) VALUES ('platform', '{"enabled":true,"message":""}') ON CONFLICT (key) DO NOTHING;

-- Тариф «Платина»: четвёртый уровень галочки (Бронза = Free, Серебро = Light, Золото = Pro, Платина = Premium).
INSERT INTO plans VALUES ('premium', 'Premium', 3) ON CONFLICT (id) DO NOTHING;
INSERT INTO plan_features(plan_id, feature_key, value)
  SELECT 'premium', feature_key, CASE WHEN feature_key = 'staff.seats' THEN '100'::jsonb ELSE value END
    FROM plan_features WHERE plan_id = 'pro'
ON CONFLICT DO NOTHING;
