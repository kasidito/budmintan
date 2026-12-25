-- The daily copies (worker/backup.ts) live in a database of their own, so a mistake in the app's database cannot touch them.
create table copies (
  day text not null,                         -- the date in Bangkok
  tbl text not null,
  part integer not null,
  cols text not null,                        -- JSON list of the columns, in the order the values stand
  row_count integer not null,
  data text not null,                        -- JSON list with one "(value, value, ...)" of SQL per row
  primary key (day, tbl, part)
) without rowid;
create table days (                          -- written together with its copies: a day listed here is complete
  day text primary key,
  made_at text not null,
  row_count integer not null
) without rowid;
