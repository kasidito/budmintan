-- A copy is made over several runs, a few parts in each. mark is what the database looked like when the copy began:
-- when it no longer matches, the copy begins again, so one copy never mixes two moments.
create table started (
  day text primary key,
  mark text not null
) without rowid;
