-- Skema Postgres. Waktu memakai timestamptz; boolean memakai boolean.
-- S-45: RLS aktif di semua tabel. Tanpa policy, role biasa (anon, authenticated) tidak bisa membaca apa pun.
-- Role aplikasi mendapat policy lewat scripts/create-app-role.sql.

CREATE TABLE tokens(
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, hash text UNIQUE NOT NULL, label text NOT NULL,
  instagram text NOT NULL DEFAULT '', quota integer NOT NULL, used integer NOT NULL DEFAULT 0,
  created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false,
  CHECK (used >= 0 AND used <= quota));

CREATE TABLE credentials(hash text PRIMARY KEY, token_id integer NOT NULL REFERENCES tokens(id) ON DELETE CASCADE, expires timestamptz NOT NULL);
CREATE INDEX credentials_token ON credentials(token_id);
CREATE TABLE tickets(hash text PRIMARY KEY, token_id integer NOT NULL REFERENCES tokens(id) ON DELETE CASCADE, expires timestamptz NOT NULL, used boolean NOT NULL DEFAULT false);

CREATE TABLE sessions(
  seq bigint GENERATED ALWAYS AS IDENTITY, id text PRIMARY KEY, token_id integer NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('extracted','generating','active','done','failed','abandoned','expired')),
  created timestamptz NOT NULL DEFAULT now(), average real, passed boolean, gen_attempts integer NOT NULL DEFAULT 0, gen_started timestamptz);
-- S-09: satu sesi terbuka per token, dijamin database
CREATE UNIQUE INDEX one_open_session ON sessions(token_id) WHERE status IN ('extracted','generating','active');
CREATE INDEX sessions_created ON sessions(created);

CREATE TABLE documents(session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, chunks text NOT NULL, created timestamptz NOT NULL DEFAULT now());
CREATE TABLE questions(
  id text PRIMARY KEY, session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, idx integer NOT NULL, data text NOT NULL,
  attempts integer NOT NULL DEFAULT 0, best integer NOT NULL DEFAULT 0, done boolean NOT NULL DEFAULT false, shown_at timestamptz,
  grading_hash text, grading_at timestamptz);
CREATE INDEX questions_session ON questions(session_id);
CREATE TABLE answers(question_id text NOT NULL REFERENCES questions(id) ON DELETE CASCADE, answer text NOT NULL, result text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(question_id, answer));

CREATE TABLE events(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), type text NOT NULL, token_id integer,
  detail text NOT NULL DEFAULT '', ai_tokens integer NOT NULL DEFAULT 0, cost integer NOT NULL DEFAULT 0, step text NOT NULL DEFAULT '');
CREATE INDEX events_at ON events(at);
CREATE INDEX events_token ON events(token_id, at);

CREATE TABLE admins(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, username text UNIQUE NOT NULL, password text NOT NULL, totp text NOT NULL, totp_step bigint NOT NULL DEFAULT 0);
CREATE TABLE admin_sessions(hash text PRIMARY KEY, admin_id integer NOT NULL REFERENCES admins(id) ON DELETE CASCADE, csrf text NOT NULL, expires timestamptz NOT NULL);
CREATE TABLE settings(key text PRIMARY KEY, value text NOT NULL);

-- S-47: pembatas laju di database, bukan di memori
CREATE TABLE rate_limits(key text PRIMARY KEY, n integer NOT NULL, until timestamptz NOT NULL);
-- kode formulir sekali pakai (cegah token ganda saat formulir dikirim ulang)
CREATE TABLE once_keys(key text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());

-- M3: unggahan PDF langsung ke R2. id = kunci objek acak.
CREATE TABLE uploads(
  id text PRIMARY KEY, token_id integer NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending','processing','done','failed')), size integer NOT NULL,
  created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL);
CREATE UNIQUE INDEX one_live_upload ON uploads(token_id) WHERE status IN ('pending','processing');

ALTER TABLE tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE once_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
