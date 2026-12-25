-- The whole schema of the Cloudflare D1 database (SQLite). Replaces supabase/migrations/.
-- Notes
--  * D1 has no row level security. The Worker checks the club on every request (worker/access.ts), and the
--    two-column foreign keys (club_id, player_id) / (club_id, session_id) make the database refuse a row that
--    mixes two clubs even if that check is ever forgotten.
--  * Every index entry costs one more written row, so there is an index only where a query or a foreign key needs it.
--  * Times are ISO text in UTC. Lists and objects are JSON text. Booleans are 0/1.
--  * players.name_key is the name in lower case, written by the Worker: SQLite's lower() only knows ASCII.

create table users (
  id text primary key,                       -- the Supabase user id is kept
  email text not null unique check (email = lower(email)),
  pw_salt text,                              -- null until the admin has set a password here
  pw_hash text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_sign_in_at text
) without rowid;

create table auth_sessions (                 -- one signed-in browser; only a hash of its cookie is stored
  token_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  expires_at integer not null                -- ms
) without rowid;
create index auth_sessions_user on auth_sessions (user_id);

create table password_links (                -- single-use link to set a password
  token_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  made_by text references users (id) on delete cascade,   -- the admin who reset someone; null = made by the owner's script
  expires_at integer not null                -- ms
) without rowid;
create index password_links_user on password_links (user_id);

create table login_failures (                -- failed sign-ins; the key is a hash of email + address
  key text primary key,
  count integer not null,
  since integer not null                     -- ms
) without rowid;

create table clubs (
  id integer primary key autoincrement,
  name text not null check (length(trim(name)) between 1 and 60),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by text references users (id) on delete set null
);

create table club_admins (
  club_id integer not null references clubs (id) on delete cascade,
  user_id text not null references users (id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (club_id, user_id)
) without rowid;
create index club_admins_user on club_admins (user_id);

create table club_invites (                  -- single-use link to become an admin of a club
  token_hash text primary key,
  club_id integer not null references clubs (id) on delete cascade,
  email text not null check (email = lower(email)),
  invited_by text not null references users (id) on delete cascade,
  expires_at integer not null,               -- ms
  unique (club_id, email)
) without rowid;

create table players (
  id integer primary key autoincrement,
  club_id integer not null references clubs (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  name_key text not null,
  level text not null default 'I' check (level in ('B', 'N', 'I', 'A', 'P')),
  start_mmr integer not null default 1500,
  start_sigma real,                          -- null = new player (default uncertainty)
  aliases text not null default '[]' check (json_valid(aliases)),
  career_games integer not null default 0,
  active integer not null default 1 check (active in (0, 1)),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  unique (club_id, id),
  unique (club_id, name_key)
);

create table sessions (                      -- one night
  id integer primary key autoincrement,
  club_id integer not null references clubs (id) on delete cascade,
  title text not null,
  played_on text not null,
  court_count integer not null check (court_count between 1 and 10),
  court_modes text not null check (json_valid(court_modes)),
  flex integer not null default 4,
  status text not null default 'open' check (status in ('open', 'closed')),
  state text check (state is null or json_valid(state)),
  live text check (live is null or json_valid(live)),
  share_token text,
  started_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at text,
  rev integer not null default 1,            -- goes up with every save; a save based on an older one is refused
  save_id text,                              -- id of the last save, so a resend is recognised
  unique (club_id, id)
);
create unique index sessions_one_open on sessions (club_id) where status = 'open';
create unique index sessions_share_token on sessions (share_token) where share_token is not null;

create table session_players (
  club_id integer not null,
  session_id integer not null,
  player_id integer not null,
  base integer not null default 0,
  active integer not null default 1 check (active in (0, 1)),
  primary key (session_id, player_id),
  foreign key (club_id, session_id) references sessions (club_id, id) on delete cascade,
  foreign key (club_id, player_id) references players (club_id, id) on delete restrict
) without rowid;
create index session_players_player on session_players (club_id, player_id);

create table matches (
  club_id integer not null,
  session_id integer not null,
  seq integer not null check (seq >= 1),
  court integer not null,
  mode text not null default 'normal' check (mode in ('normal', 'competitive', 'social')),
  team_a text not null check (json_array_length(team_a) = 2),
  team_b text not null check (json_array_length(team_b) = 2),
  winner integer not null check (winner in (0, 1)),
  score_a integer check (score_a between 0 and 99),
  score_b integer check (score_b between 0 and 99),
  started_at text,
  ended_at text not null,
  primary key (session_id, seq),
  foreign key (club_id, session_id) references sessions (club_id, id) on delete cascade
) without rowid;

create table match_players (
  club_id integer not null,
  session_id integer not null,
  seq integer not null,
  player_id integer not null,
  team integer not null check (team in (0, 1)),
  won integer not null check (won in (0, 1)),
  rating_before real,
  rating_after real,
  primary key (session_id, seq, player_id),
  foreign key (session_id, seq) references matches (session_id, seq) on delete cascade,
  foreign key (club_id, session_id) references sessions (club_id, id) on delete cascade,
  foreign key (club_id, player_id) references players (club_id, id) on delete restrict
) without rowid;
create index match_players_player on match_players (club_id, player_id);

create table rating_adjustments (
  club_id integer not null,
  session_id integer not null,
  idx integer not null,                      -- position in the night's list of edits
  player_id integer not null,
  at_seq integer not null,
  to_mmr integer not null,
  primary key (session_id, idx),
  foreign key (club_id, session_id) references sessions (club_id, id) on delete cascade,
  foreign key (club_id, player_id) references players (club_id, id) on delete cascade
) without rowid;
create index rating_adjustments_player on rating_adjustments (club_id, player_id);

create table pair_rules (
  id integer primary key autoincrement,
  club_id integer not null references clubs (id) on delete cascade,
  a integer not null,
  b integer not null,
  kind text not null check (kind in ('with', 'apart')),
  check (a <> b),
  foreign key (club_id, a) references players (club_id, id) on delete cascade,
  foreign key (club_id, b) references players (club_id, id) on delete cascade
);
create unique index pair_rules_pair on pair_rules (club_id, min(a, b), max(a, b));

create table client_logs (                   -- errors from admins' devices; never names (see logError in app.js)
  id integer primary key autoincrement,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  club_id integer references clubs (id) on delete cascade,
  user_id text,
  kind text not null check (kind in ('error', 'rejection', 'sync', 'report')),
  message text not null check (length(message) <= 500),
  detail text check (length(detail) <= 4000),
  tab text check (length(tab) <= 20),
  app_version text check (length(app_version) <= 20),
  device text check (length(device) <= 300)
);
create index client_logs_club on client_logs (club_id);
