-- Test suite 23: club backdrops, and the URL check that stops a string a player
-- chose from being evaluated as CSS on everybody else's screen.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 77. the URL check
do $$
declare bad text;
begin
  assert safe_image_url(null), '77a FAILED: null rejected — no backdrop must stay legal';
  assert safe_image_url('https://x.supabase.co/storage/v1/object/public/art/man-utd.webp'),
    '77a FAILED: an ordinary storage URL was rejected';
  assert safe_image_url('https://x.co/a%20b.webp'),
    '77a FAILED: a percent-encoded space was rejected — that is the correct way to write one';
  raise notice 'ok   77a real image URLs pass, including percent-encoded ones';

  -- Every one of these is a way to end the url() early or to fetch from
  -- somewhere it should not.
  foreach bad in array array[
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pg==',
    '//evil.example/x.png',
    'http://insecure.example/x.png',
    'https://ok.example/a.png") ; background: url("https://evil.example/x.png',
    'https://ok.example/a.png'')',
    'https://ok.example/a .png',
    'https://ok.example/<script>',
    'https://ok.example/a\x.png'
  ] loop
    assert not safe_image_url(bad), format('77b FAILED: %s was accepted', bad);
  end loop;
  raise notice 'ok   77b javascript:, data:, protocol-relative, http, quotes, parens, spaces and angle brackets all refused';

  assert not safe_image_url('https://' || repeat('a', 600) || '.png'),
    '77c FAILED: an absurdly long URL was accepted';
  raise notice 'ok   77c length is bounded';

  raise notice '== 77. only things safe to put inside url() get through';
end $$;

-- ---------------------------------------------------------------- 78. the columns
begin;
do $$
declare caught boolean; v text;
begin
  insert into clubs (name, crest) values ('Testford United', null)
  on conflict (name) do nothing;

  -- 78a. the table refuses a dangerous backdrop whatever writes it
  caught := false;
  begin
    update clubs set backdrop = 'javascript:alert(1)' where name = 'Testford United';
  exception when check_violation then caught := true; end;
  assert caught, '78a FAILED: the clubs table accepted a javascript: backdrop';
  raise notice 'ok   78a clubs.backdrop is constrained at the table, not just in a function';

  -- 78b. and so does players.profile_background, which players can write
  caught := false;
  begin
    update players set profile_background = 'https://x.co/a.png") ;background:url("https://evil.example/p.png'
     where id = '11111111-1111-1111-1111-111111111111';
  exception when check_violation then caught := true; end;
  assert caught,
    '78b FAILED: a player could store a CSS-breaking background, rendered on other players'' profiles';
  raise notice 'ok   78b players cannot store a background that breaks out of url()';

  -- 78c. a good one still goes in
  update players set profile_background = 'https://cdn.example/bg.webp'
   where id = '11111111-1111-1111-1111-111111111111';
  select profile_background into v from players
   where id = '11111111-1111-1111-1111-111111111111';
  assert v = 'https://cdn.example/bg.webp', '78c FAILED: a legitimate background was refused';
  raise notice 'ok   78c a legitimate background still saves';

  raise notice '== 78. the constraint is on the columns, so no client can lose it';
end $$;
rollback;

-- ---------------------------------------------------------------- 79. who may set one
begin;
do $$
declare caught boolean; v text; c text;
begin
  insert into clubs (name, crest) values ('Testford United', null)
  on conflict (name) do nothing;

  -- Set the flags before dropping to the authenticated role: is_admin is not
  -- self-service, which is rather the point of it.
  update players set is_admin = true  where id = '11111111-1111-1111-1111-111111111111';
  update players set is_admin = false where id = '22222222-2222-2222-2222-222222222222';

  -- 79a. an ordinary player cannot
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222', true);
  caught := false;
  begin
    perform admin_set_club_backdrop('Testford United', 'https://cdn.example/t.webp', 'Someone, CC BY-SA 4.0');
  exception when others then caught := true; end;
  assert caught, '79a FAILED: a non-admin set a club backdrop';
  reset role;
  raise notice 'ok   79a an ordinary player cannot set a club backdrop';

  -- 79b. an admin can, and the credit is stored with it
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);
  perform admin_set_club_backdrop('Testford United', 'https://cdn.example/t.webp', 'A Photographer, CC BY-SA 4.0');
  reset role;

  select backdrop, backdrop_credit into v, c from clubs where name = 'Testford United';
  assert v = 'https://cdn.example/t.webp', format('79b FAILED: backdrop stored as %s', v);
  assert c = 'A Photographer, CC BY-SA 4.0',
    '79b FAILED: the credit was not stored — CC BY-SA requires it to be shown';
  raise notice 'ok   79b an admin can set one, and the credit rides with it';

  -- 79c. a bad URL is refused with an explanation rather than written
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);
  caught := false;
  begin
    perform admin_set_club_backdrop('Testford United', 'http://insecure.example/x.png', null);
  exception when others then caught := true; end;
  reset role;
  assert caught, '79c FAILED: an http:// URL was accepted';
  select backdrop into v from clubs where name = 'Testford United';
  assert v = 'https://cdn.example/t.webp', '79c FAILED: the rejected write still clobbered the good value';
  raise notice 'ok   79c a bad URL is refused and the previous one survives';

  -- 79d. clearing it is allowed — a club can go back to no art
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);
  perform admin_set_club_backdrop('Testford United', '', null);
  reset role;
  select backdrop into v from clubs where name = 'Testford United';
  assert v is null, '79d FAILED: a backdrop cannot be removed once set';
  raise notice 'ok   79d it can be cleared again';

  raise notice '== 79. admins only, validated, and reversible';
end $$;
rollback;

-- ---------------------------------------------------------------- 80. the sync
begin;
do $$
declare v text; n integer;
begin
  insert into clubs (name, crest, backdrop) values ('Arsenal', 'http://f/a.png', 'https://cdn.example/emirates.webp')
  on conflict (name) do update set backdrop = 'https://cdn.example/emirates.webp';

  -- The fixture sync rebuilds the club list every fifteen minutes. If that
  -- touched the backdrop, every club's art would vanish twice an hour.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_logo, status)
  values (1,'bd_m',1,'Arsenal','Chelsea', now() + interval '9 days', 'http://f/a2.png','scheduled');
  n := refresh_clubs();

  select backdrop into v from clubs where name = 'Arsenal';
  assert v = 'https://cdn.example/emirates.webp',
    '80a FAILED: refresh_clubs() wiped a backdrop — every club would lose its art on the next sync';
  raise notice 'ok   80a a fixture sync leaves backdrops alone';

  raise notice '== 80. the fifteen-minute sync cannot erase the artwork';
end $$;
rollback;

\echo ''
\echo '  SUITE 23 PASSED'
