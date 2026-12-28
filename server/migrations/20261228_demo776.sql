-- Синтетические профили изолированы от users, подписок, рассылок и финансов.
CREATE TABLE hk_demo_group (
  batch text PRIMARY KEY CHECK (batch = 'HK-20261228-776'),
  visible boolean NOT NULL DEFAULT false,
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE TABLE hk_demo_profiles (
  id uuid PRIMARY KEY,
  batch text NOT NULL REFERENCES hk_demo_group(batch) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('doctor','clinic','patient')),
  name text NOT NULL,
  city text NOT NULL,
  specialty text,
  bio text,
  hours text,
  years integer,
  clinic uuid REFERENCES hk_demo_profiles(id) DEFERRABLE INITIALLY DEFERRED,
  img text NOT NULL,
  CHECK ((role='doctor') = (clinic IS NOT NULL))
);
