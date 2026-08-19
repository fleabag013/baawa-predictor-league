-- =============================================================================
-- Club backdrops — seed
--
-- Run AFTER db/migrations/0026_club_backdrops.sql, and after the twenty .webp
-- files are in a PUBLIC Supabase Storage bucket.
--
-- ── The one thing to edit ───────────────────────────────────────────────────
-- Set v_base below to your bucket's public URL, ending in a slash. In Supabase:
-- Storage -> your bucket -> any file -> "Copy URL", then trim the filename.
-- It looks like:
--   https://<project>.supabase.co/storage/v1/object/public/club-backdrops/
--
-- ── Why the clubs are matched by team_matches() ─────────────────────────────
-- clubs.name is whatever football-data.org calls a club, which is not always
-- what a human would write: "Man United", "Nott'm Forest", "Brighton Hove".
-- Writing those by hand here would silently match nothing the day the feed
-- changed a name. team_matches() is the same alias-aware comparison the ESPN
-- fallback and the odds sync already use, so this file agrees with them.
--
-- Safe to re-run. Reports which clubs were not matched at the end.
-- =============================================================================

do $$
declare
  v_base text := 'https://jknkhbcavnjmnoavahpq.supabase.co/storage/v1/object/public/club-backdrops/';
  v_hit  integer;
  r      record;
begin
  if v_base like '%REPLACE-ME%' or right(v_base, 1) <> '/' then
    raise exception 'v_base must be your bucket''s public URL and must end in a slash. Got: %', v_base;
  end if;

  create temp table _bd (name text, file text, credit text) on commit drop;
  insert into _bd (name, file, credit) values
    ('Arsenal', 'arsenal.webp', 'Arne Müseler · CC BY-SA 3.0 de'),
    ('Aston Villa', 'aston-villa.webp', 'Arne Müseler · CC BY-SA 3.0 de'),
    ('Bournemouth', 'bournemouth.webp', 'Matthew Jackson · CC BY-SA 3.0'),
    ('Brentford', 'brentford.webp', 'AndyScott · CC BY-SA 4.0'),
    ('Brighton Hove', 'brighton.webp', 'Dominic Alves from Brighton, England · CC BY 2.0'),
    ('Chelsea', 'chelsea.webp', 'Arne Müseler · CC BY-SA 3.0 de'),
    ('Coventry City', 'coventry.webp', 'Asj1977 · CC0'),
    ('Crystal Palace', 'crystal-palace.webp', 'Arne Müseler · CC BY-SA 3.0 de'),
    ('Everton', 'everton.webp', 'Arne Müseler from Salzburg, AT · CC BY-SA 2.0'),
    ('Fulham', 'fulham.webp', 'Nick C · CC BY-SA 4.0'),
    ('Hull City', 'hull.webp', 'Martin Dawes · CC BY-SA 2.0'),
    ('Ipswich Town', 'ipswich.webp', 'James Cracknell · CC BY-SA 4.0'),
    ('Leeds United', 'leeds.webp', 'Flickr user: Auz · CC BY-SA 2.0'),
    ('Liverpool', 'liverpool.webp', 'Ruaraidh Gillies · CC BY-SA 2.0'),
    ('Man City', 'man-city.webp', 'Arne Müseler, cropped by Blackcat · CC BY-SA 3.0 de'),
    ('Man United', 'man-utd.webp', 'Arne Müseler from Salzburg, AT · CC BY-SA 2.0'),
    ('Newcastle', 'newcastle.webp', 'Arne Müseler · CC BY-SA 3.0 de'),
    ('Nottingham', 'nottm-forest.webp', 'Nffcchris at English Wikipedia · CC BY 2.5'),
    ('Sunderland', 'sunderland.webp', 'Arne Müseler · CC BY-SA 3.0 de'),
    ('Tottenham', 'spurs.webp', 'Arne Müseler · CC BY-SA 3.0 de');

  -- team_matches() bridges naming differences by containment, which means a
  -- seed row could in principle answer to two clubs. Silently updating one of
  -- them at random is exactly the kind of wrong that is never noticed, so stop.
  for r in
    select c.name as club, count(*) as n,
           string_agg(b.name, ', ') as seeds
      from clubs c join _bd b on team_matches(c.name, b.name)
     group by c.name having count(*) > 1
  loop
    raise exception 'AMBIGUOUS: club "%" matches % seed rows (%). Fix the names before running this.',
      r.club, r.n, r.seeds;
  end loop;

  update clubs c
     set backdrop        = v_base || b.file,
         backdrop_credit = b.credit,
         updated_at      = now()
    from _bd b
   where team_matches(c.name, b.name);
  get diagnostics v_hit = row_count;

  raise notice '% club(s) given a backdrop', v_hit;

  for r in
    select b.name from _bd b
     where not exists (select 1 from clubs c where team_matches(c.name, b.name))
  loop
    raise notice 'NO MATCH: % — no club in the clubs table answers to that', r.name;
  end loop;

  for r in select name from clubs where backdrop is null order by name loop
    raise notice 'still bare: %', r.name;
  end loop;
end $$;

select name, backdrop is not null as has_art, backdrop_credit
  from clubs order by name;
