-- Отзыв о приёме вне платформы: человек прикладывает консультативный лист или другие документы, подтверждающие приём.
-- Документы видят только модераторы и супер админ при проверке; публично они не показываются.
ALTER TABLE reviews ADD COLUMN offline boolean NOT NULL DEFAULT false, ADD COLUMN visit_date date;
-- Один действующий отзыв вне платформы от человека на одного врача или медцентр (отклонённый можно написать заново).
CREATE UNIQUE INDEX reviews_one_offline ON reviews(author_id, profile_id) WHERE offline AND status <> 'rejected';
CREATE TABLE review_docs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  review_id  uuid REFERENCES reviews(id) ON DELETE CASCADE,
  name       text NOT NULL,
  mime       text NOT NULL,
  size       int  NOT NULL,
  data       bytea NOT NULL CHECK (octet_length(data) <= 10485760),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_docs_review ON review_docs(review_id);
CREATE INDEX review_docs_loose ON review_docs(owner_id, created_at) WHERE review_id IS NULL;
