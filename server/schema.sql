CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email_hmac bytea NOT NULL UNIQUE,
  email_payload bytea NOT NULL,
  email_nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_alert_at timestamptz
);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hmac bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE IF NOT EXISTS subscriptions (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  status text NOT NULL DEFAULT 'none',
  current_period_end timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS networks (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bssid_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, bssid_hmac)
);

CREATE TABLE IF NOT EXISTS applied_scans (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scan_id uuid NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scan_id)
);

CREATE TABLE IF NOT EXISTS range_snapshot (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS devices (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, address_hmac)
);

CREATE TABLE IF NOT EXISTS cells (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cell_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, cell_hmac)
);

CREATE TABLE IF NOT EXISTS enrichment_jobs (
  lookup_hmac bytea PRIMARY KEY,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enrichment_jobs_ready
  ON enrichment_jobs (status, available_at, created_at);

CREATE TABLE IF NOT EXISTS enrichment_results (
  lookup_hmac bytea PRIMARY KEY,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  refresh_after timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS enrichment_results_refresh
  ON enrichment_results (refresh_after);

CREATE TABLE IF NOT EXISTS deepseek_calls (
  call_hmac bytea PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('search', 'fetch', 'response')),
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS deepseek_calls_expires
  ON deepseek_calls (expires_at);

CREATE TABLE IF NOT EXISTS enrichment_lookups (
  lookup_hmac bytea PRIMARY KEY,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS born_payload bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS born_nonce bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS tos_version text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS tos_accepted_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS privacy_version text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS privacy_accepted_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS owned_addresses boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS owned_details boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS owned_intrusion boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_payload bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_nonce bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_completed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS anchor_payload bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS anchor_nonce bytea;

CREATE TABLE IF NOT EXISTS device_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lan_hosts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, host_hmac)
);

CREATE TABLE IF NOT EXISTS dns_queries (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  observed_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL
);

CREATE INDEX IF NOT EXISTS dns_queries_user_time
  ON dns_queries (user_id, observed_at);

CREATE TABLE IF NOT EXISTS wifi_places (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bssid_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  PRIMARY KEY (user_id, bssid_hmac)
);

CREATE TABLE IF NOT EXISTS bluetooth_places (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  PRIMARY KEY (user_id, address_hmac)
);

CREATE TABLE IF NOT EXISTS bookmarks (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, url_hmac)
);

DROP TABLE IF EXISTS search_queries;
DROP TABLE IF EXISTS page_visits;

CREATE TABLE IF NOT EXISTS sites (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, site_id)
);

CREATE TABLE IF NOT EXISTS dispositions (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, subject_hmac)
);

CREATE TABLE IF NOT EXISTS reviews (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  built_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_review_at timestamptz;

CREATE TABLE IF NOT EXISTS lan_saved (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  saved_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lan_previous (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lan_changes (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS critical_alerts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  finding_hmac bytea NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, finding_hmac)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS observation_retention_days int NOT NULL DEFAULT 90;
ALTER TABLE users ADD COLUMN IF NOT EXISTS review_retention_days int NOT NULL DEFAULT 365;
ALTER TABLE users ADD COLUMN IF NOT EXISTS unit_system text NOT NULL DEFAULT 'metric';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_unit_system_check;
ALTER TABLE users ADD CONSTRAINT users_unit_system_check CHECK (unit_system IN ('metric', 'imperial'));

DO $$
DECLARE
  pk_cols text;
BEGIN
  SELECT string_agg(a.attname, ',' ORDER BY u.ord)
    INTO pk_cols
  FROM pg_constraint c
  JOIN unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord) ON true
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
  WHERE c.conrelid = 'public.reviews'::regclass AND c.contype = 'p';
  IF pk_cols = 'user_id' THEN
    ALTER TABLE reviews DROP CONSTRAINT reviews_pkey;
    ALTER TABLE reviews ADD COLUMN review_id uuid;
    UPDATE reviews SET review_id = gen_random_uuid() WHERE review_id IS NULL;
    ALTER TABLE reviews ALTER COLUMN review_id SET NOT NULL;
    ALTER TABLE reviews ADD PRIMARY KEY (review_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS reviews_user_built ON reviews (user_id, built_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client text NOT NULL,
  label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id, created_at DESC);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS paused_at timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pause_beat integer;
-- The address a session started on is kept as an HMAC index, never as text.
-- Older rows still carry `ip`; a matching request converts the row.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip_hmac bytea;

ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_payload bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_nonce bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_confirmed_at timestamptz;

CREATE TABLE IF NOT EXISTS login_challenges (
  challenge_hmac bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('enroll', 'code')),
  payload bytea,
  nonce bytea,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS login_challenges_user ON login_challenges (user_id);

ALTER TABLE login_tokens ADD COLUMN IF NOT EXISTS client text NOT NULL DEFAULT 'web';
ALTER TABLE login_challenges ADD COLUMN IF NOT EXISTS client text NOT NULL DEFAULT 'web';

CREATE TABLE IF NOT EXISTS totp_backup_codes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hmac bytea NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (user_id, code_hmac)
);

CREATE TABLE IF NOT EXISTS scanners (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scanner_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scanner_id)
);

CREATE TABLE IF NOT EXISTS scans (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scan_id uuid NOT NULL,
  drive_id uuid,
  scanner_id uuid,
  observed_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, scan_id)
);

CREATE INDEX IF NOT EXISTS scans_user_time ON scans (user_id, observed_at);
CREATE INDEX IF NOT EXISTS scans_user_drive ON scans (user_id, drive_id);

CREATE TABLE IF NOT EXISTS tombstones (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_hmac bytea NOT NULL,
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, subject_hmac)
);

CREATE TABLE IF NOT EXISTS site_walks (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  walked_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, site_id, started_at)
);

CREATE INDEX IF NOT EXISTS site_walks_recent ON site_walks (user_id, site_id, walked_at DESC);

CREATE TABLE IF NOT EXISTS finding_events (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  site_id uuid NOT NULL,
  observed_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS finding_events_user_time ON finding_events (user_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS lan_inventories (
  inventory_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid,
  observed_at timestamptz NOT NULL DEFAULT now(),
  payload bytea NOT NULL,
  nonce bytea NOT NULL
);

CREATE INDEX IF NOT EXISTS lan_inventories_site ON lan_inventories (user_id, site_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS decoy_connections (
  connection_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  observed_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL
);

CREATE INDEX IF NOT EXISTS decoy_connections_site ON decoy_connections (user_id, site_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS occupant_rooms (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id uuid NOT NULL,
  site_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, room_id),
  FOREIGN KEY (user_id, site_id) REFERENCES sites(user_id, site_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS occupant_alerts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  site_id uuid,
  observed_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS occupant_alerts_recent ON occupant_alerts (user_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS occupant_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS labels (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, subject_hmac)
);

CREATE TABLE IF NOT EXISTS questions (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT now(),
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, question_id)
);

CREATE INDEX IF NOT EXISTS questions_recent ON questions (user_id, asked_at DESC);

CREATE TABLE IF NOT EXISTS observer_scores (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  points integer NOT NULL DEFAULT 0,
  walk_m double precision NOT NULL DEFAULT 0,
  drive_m double precision NOT NULL DEFAULT 0,
  fly_m double precision NOT NULL DEFAULT 0,
  new_access_points integer NOT NULL DEFAULT 0,
  new_cells integer NOT NULL DEFAULT 0,
  last_observed_at timestamptz,
  last_lat double precision,
  last_lon double precision,
  last_altitude_m double precision,
  last_vertical_accuracy_m double precision,
  last_relative_m double precision,
  last_speed_mps double precision,
  ground_m double precision,
  motion_day date,
  motion_points_today integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS score_events (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  kind text NOT NULL,
  points integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS score_events_user_time ON score_events (user_id, created_at DESC);

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'free';
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS seat_quantity int NOT NULL DEFAULT 1;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS price_id text;
UPDATE subscriptions SET plan = 'pro' WHERE status = 'active' AND plan = 'free';

ALTER TABLE scans ADD COLUMN IF NOT EXISTS actor_id uuid;

CREATE TABLE IF NOT EXISTS orgs (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('personal', 'firm', 'client')),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memberships (
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'operator', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE INDEX IF NOT EXISTS memberships_user ON memberships (user_id);

INSERT INTO orgs (id, owner_user_id, kind, name)
SELECT id, id, 'personal', 'Personal'
FROM users
WHERE NOT EXISTS (SELECT 1 FROM orgs WHERE orgs.id = users.id)
ON CONFLICT (id) DO NOTHING;

INSERT INTO memberships (org_id, user_id, role)
SELECT id, id, 'owner'
FROM users
WHERE EXISTS (SELECT 1 FROM orgs WHERE orgs.id = users.id AND orgs.kind = 'personal')
ON CONFLICT (org_id, user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS org_invites (
  invite_id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  email_hmac bytea NOT NULL,
  email_payload bytea NOT NULL,
  email_nonce bytea NOT NULL,
  role text NOT NULL CHECK (role IN ('operator', 'viewer')),
  token_hmac bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz
);

CREATE TABLE IF NOT EXISTS alert_destinations (
  destination_id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('slack', 'teams', 'pagerduty', 'generic')),
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  secret_payload bytea NOT NULL,
  secret_nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  last_delivered_at timestamptz
);

CREATE TABLE IF NOT EXISTS place_records (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_id uuid NOT NULL,
  site_id text,
  built_at timestamptz NOT NULL DEFAULT now(),
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, record_id)
);

CREATE INDEX IF NOT EXISTS place_records_user_built ON place_records (user_id, built_at DESC);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip text;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS operator_quantity int NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS viewer_addon_quantity int NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS cameras (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  camera_id uuid NOT NULL,
  site_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, camera_id)
);

CREATE INDEX IF NOT EXISTS cameras_user_site ON cameras (user_id, site_id);

CREATE TABLE IF NOT EXISTS camera_stills (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  camera_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, camera_id)
);

CREATE TABLE IF NOT EXISTS camera_clips (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  clip_id uuid NOT NULL,
  site_id uuid NOT NULL,
  camera_id uuid NOT NULL,
  observed_at timestamptz NOT NULL,
  seconds int NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, clip_id)
);

CREATE INDEX IF NOT EXISTS camera_clips_user_site ON camera_clips (user_id, site_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS plate_reads (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plate_id uuid NOT NULL,
  site_id uuid NOT NULL,
  observed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, plate_id)
);

CREATE INDEX IF NOT EXISTS plate_reads_user_site ON plate_reads (user_id, site_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS plate_access (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, access_id)
);

CREATE TABLE IF NOT EXISTS person_visits (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL,
  site_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  PRIMARY KEY (user_id, visit_id)
);

CREATE INDEX IF NOT EXISTS person_visits_user_site ON person_visits (user_id, site_id, started_at DESC);

CREATE TABLE IF NOT EXISTS aim_audits (
  audit_id uuid PRIMARY KEY,
  operator_user_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  camera_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('look', 'ok', 'block'))
);

CREATE TABLE IF NOT EXISTS account_suspensions (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  by_user_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS preservation_holds (
  hold_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  categories text[] NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE INDEX IF NOT EXISTS preservation_holds_open ON preservation_holds (user_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS api_tokens (
  token_hmac bytea PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

ALTER TABLE scans ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE scans ADD COLUMN IF NOT EXISTS site_checked boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS scans_user_site_time ON scans (user_id, site_id, observed_at DESC);

ALTER TABLE users ADD COLUMN IF NOT EXISTS site_catalog_ready boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS site_catalog (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('network', 'device', 'cell')),
  item_hmac bytea NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, site_id, kind, item_hmac),
  FOREIGN KEY (user_id, site_id) REFERENCES sites(user_id, site_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS site_catalog_site ON site_catalog (user_id, site_id, kind, updated_at DESC);

CREATE TABLE IF NOT EXISTS site_anchors (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  payload bytea NOT NULL,
  nonce bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, site_id),
  FOREIGN KEY (user_id, site_id) REFERENCES sites(user_id, site_id) ON DELETE CASCADE
);

ALTER TABLE range_snapshot ADD COLUMN IF NOT EXISTS site_id uuid;

DO $$
DECLARE
  pk_cols text;
BEGIN
  SELECT string_agg(a.attname, ',' ORDER BY u.ord)
    INTO pk_cols
  FROM pg_constraint c
  JOIN unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord) ON true
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
  WHERE c.conrelid = 'public.range_snapshot'::regclass AND c.contype = 'p';
  IF pk_cols = 'user_id' THEN
    DELETE FROM range_snapshot;
    ALTER TABLE range_snapshot DROP CONSTRAINT range_snapshot_pkey;
    ALTER TABLE range_snapshot ALTER COLUMN site_id SET NOT NULL;
    ALTER TABLE range_snapshot ADD PRIMARY KEY (user_id, site_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'range_snapshot_site_fkey'
  ) THEN
    DELETE FROM range_snapshot WHERE site_id IS NULL;
    ALTER TABLE range_snapshot
      ADD CONSTRAINT range_snapshot_site_fkey
      FOREIGN KEY (user_id, site_id) REFERENCES sites(user_id, site_id) ON DELETE CASCADE;
  END IF;
END $$;
