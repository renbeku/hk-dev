-- Публичные страницы врачей и медцентров. Здесь только то, что человек сам хочет показать публично; медицинских данных нет.
ALTER TABLE profiles ADD COLUMN nick text;
ALTER TABLE profiles ADD COLUMN bio text NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN experience_years int CHECK (experience_years BETWEEN 0 AND 80);
ALTER TABLE profiles ADD COLUMN address text NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN public_phone text NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN hours text NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN languages text[] NOT NULL DEFAULT '{}';
ALTER TABLE profiles ADD COLUMN education jsonb NOT NULL DEFAULT '[]';   -- [{title, place, year}]
ALTER TABLE profiles ADD COLUMN services jsonb NOT NULL DEFAULT '[]';    -- [{title, items:[{name, note, price}]}]
ALTER TABLE profiles ADD COLUMN published boolean NOT NULL DEFAULT false; -- показывать страницу публично
ALTER TABLE profiles ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX profiles_nick ON profiles(lower(nick)) WHERE nick IS NOT NULL;

CREATE TABLE profile_media (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  uuid NOT NULL REFERENCES profiles(user_id),
  kind        text NOT NULL CHECK (kind IN ('avatar','gallery')),
  mime        text NOT NULL,
  size        int NOT NULL,
  data        bytea NOT NULL,
  pos         int NOT NULL DEFAULT 0,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX profile_media_profile ON profile_media(profile_id, kind, pos);

-- Врачи медцентра.
CREATE TABLE clinic_staff (
  clinic_id  uuid NOT NULL REFERENCES profiles(user_id),
  doctor_id  uuid NOT NULL REFERENCES profiles(user_id),
  PRIMARY KEY (clinic_id, doctor_id),
  CHECK (clinic_id <> doctor_id)
);
