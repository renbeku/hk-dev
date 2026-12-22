-- «Заметки» владельца в панели (HealKap Secure): всё зашифровано ключом сервера HK_FILE_KEY (routes/owner-notes.js).
CREATE TABLE owner_notes (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_enc text NOT NULL,
  body_enc text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_notes_owner ON owner_notes(owner_id, updated_at DESC);

CREATE TABLE owner_note_files (
  id uuid PRIMARY KEY,
  note_id uuid NOT NULL REFERENCES owner_notes(id) ON DELETE CASCADE,
  name_enc text NOT NULL,
  kind text NOT NULL DEFAULT 'document',
  mime text NOT NULL DEFAULT 'application/octet-stream',
  size bigint NOT NULL DEFAULT 0,
  chunks int NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_note_files_note ON owner_note_files(note_id);

-- Части файла по 1 МБ, каждая зашифрована отдельно. Без сжатия: шифротекст не сжимается.
CREATE TABLE owner_note_chunks (
  file_id uuid NOT NULL REFERENCES owner_note_files(id) ON DELETE CASCADE,
  idx int NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (file_id, idx)
);
ALTER TABLE owner_note_chunks ALTER COLUMN data SET STORAGE EXTERNAL;
