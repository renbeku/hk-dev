-- Каталог услуг медцентра. Рабочие цены лежат здесь; на страницу медцентра (profiles.services) они попадают через проверку модератором.
CREATE TABLE clinic_services (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  category    text NOT NULL,
  subcategory text NOT NULL DEFAULT '',
  name        text NOT NULL,
  descr       text NOT NULL DEFAULT '',
  minutes     int  NOT NULL DEFAULT 30 CHECK (minutes BETWEEN 5 AND 240),
  price       bigint NOT NULL CHECK (price >= 0),                        -- в сотых долях валюты медцентра, как clinic_price в записях
  sale        bigint CHECK (sale >= 0 AND sale < price),                 -- цена со скидкой
  doctors     uuid[] NOT NULL DEFAULT '{}',                              -- пусто: все врачи медцентра
  branches    uuid[] NOT NULL DEFAULT '{}',                              -- пусто: все филиалы
  parts       uuid[] NOT NULL DEFAULT '{}',                              -- комплексная услуга: из каких услуг состоит
  public      boolean NOT NULL DEFAULT true,                             -- показывать на странице медцентра
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_services_clinic ON clinic_services(clinic_id, category, name);

-- Своя цена врача, филиала или врача в филиале.
CREATE TABLE clinic_service_prices (
  service_id uuid NOT NULL REFERENCES clinic_services(id) ON DELETE CASCADE,
  doctor_id  uuid REFERENCES users(id) ON DELETE CASCADE,
  branch_id  uuid REFERENCES clinic_branches(id) ON DELETE CASCADE,
  price      bigint NOT NULL CHECK (price >= 0),
  CHECK (doctor_id IS NOT NULL OR branch_id IS NOT NULL)
);
CREATE UNIQUE INDEX clinic_service_prices_key ON clinic_service_prices(service_id, coalesce(doctor_id::text, ''), coalesce(branch_id::text, ''));

-- История стоимости: только добавляется.
CREATE TABLE clinic_service_log (
  id         bigserial PRIMARY KEY,
  service_id uuid NOT NULL REFERENCES clinic_services(id) ON DELETE CASCADE,
  ts         timestamptz NOT NULL DEFAULT now(),
  who        text NOT NULL,
  before     jsonb,
  after      jsonb NOT NULL
);
CREATE INDEX clinic_service_log_service ON clinic_service_log(service_id, id);

-- Отложенное изменение цен: правило применяется в начале дня по поясу медцентра.
CREATE TABLE clinic_price_plans (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  day        date NOT NULL,
  rule       jsonb NOT NULL,                                             -- { ids, percent | amount, round }
  who        text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at    timestamptz
);
CREATE INDEX clinic_price_plans_wait ON clinic_price_plans(day) WHERE done_at IS NULL;

-- Какая услуга выбрана в записи. Название и цена в записи хранятся отдельно: новая цена услуги прежние записи не меняет.
ALTER TABLE appointments ADD COLUMN service_id uuid REFERENCES clinic_services(id) ON DELETE SET NULL;
