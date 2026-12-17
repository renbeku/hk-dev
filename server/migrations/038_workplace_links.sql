-- Место работы врача. Связь «врач ↔ медцентр» появляется только по согласию обеих сторон и после проверки модератором:
-- одна сторона предлагает (initiated_by), другая принимает или отклоняет; принятое уходит модератору; одобренное — в clinic_staff.
CREATE TABLE clinic_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id    uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  doctor_id    uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  initiated_by text NOT NULL CHECK (initiated_by IN ('doctor', 'clinic')),
  status       text NOT NULL DEFAULT 'awaiting' CHECK (status IN ('awaiting', 'moderation', 'approved', 'declined', 'rejected', 'cancelled', 'removed')),
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  decided_at   timestamptz,
  decided_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK (clinic_id <> doctor_id)
);
CREATE UNIQUE INDEX clinic_links_open ON clinic_links(clinic_id, doctor_id) WHERE status IN ('awaiting', 'moderation');
CREATE INDEX clinic_links_status ON clinic_links(status, created_at);
