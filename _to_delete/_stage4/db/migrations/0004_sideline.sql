-- =============================================================================
-- Migration 0004 — the Sideline
--
-- Ported from the World Cup build (src/pages/Sidelines.jsx, api/send-chat-message.js,
-- api/sync-results.js → postLockMessages). Same feature, same feel; three things
-- fixed on the way across, each noted at the point it matters.
--
-- One continuous feed for the whole group, spanning all six leagues. Banter
-- carries across the breaks, new joiners arrive in a live room, and break-time
-- chatter is organic write traffic — which partly restores the Supabase pause
-- protection we gave up when we dropped the bonus rounds.
-- =============================================================================

-- The World Cup stored the entire chat as ONE Firestore document
-- (chats/tournament) holding a `messages` array. Every new message re-delivered
-- the whole array to every connected client, and "load earlier" re-downloaded
-- all of it to slice client-side. That is a 1 MB ceiling and a lot of traffic.
-- Rows and an index instead.

create table sideline_messages (
  id         bigint generated always as identity primary key,
  kind       text not null default 'chat'
             check (kind in ('chat','reaction','picks','result','announcement','ceremony')),
  author_id  uuid   references players(id) on delete set null,   -- NULL = system ("baawa")
  body       text,
  reaction   text,                                               -- single emoji
  match_id   bigint references matches(id) on delete cascade,
  league_id  bigint references leagues(id) on delete set null,
  payload    jsonb,
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  deleted_at timestamptz,

  constraint sideline_shape check (
    case kind
      when 'chat'     then author_id is not null and body is not null and reaction is null
      when 'reaction' then author_id is not null and reaction is not null and body is null
      else                 author_id is null
    end
  ),
  -- Matches the World Cup's MAX_TEXT_LEN. System posts carry structured payload
  -- instead of text, so they need no length cap (see the note on overflow below).
  constraint sideline_body_len check (kind <> 'chat' or length(body) between 1 and 200)
);

create index sideline_created_idx on sideline_messages (created_at desc);
create index sideline_match_idx   on sideline_messages (match_id) where match_id is not null;
create index sideline_author_idx  on sideline_messages (author_id, created_at desc);

-- Structural backstop against double-posting, independent of any bookkeeping.
create unique index sideline_one_system_post_per_match
  on sideline_messages (match_id, kind)
  where match_id is not null and kind in ('picks','result');

-- The World Cup's matches.chatPosted meant exactly "picks have been posted", so
-- 0003's picks_published_at supersedes it. Two fields for one fact is how the
-- joker-slot bugs started; drop the older one.
alter table matches drop column chat_posted;

-- -----------------------------------------------------------------------------
-- Publishing locked picks
--
-- FIX 1 — self-healing instead of a time window. The World Cup version looked
-- for matches locking inside a 35-minute window around the cron tick, so a
-- missed or delayed run meant that match's sheet was never posted at all. This
-- asks "locked, and not yet posted", so a missed tick posts late rather than
-- never.
--
-- FIX 2 — no 2000-character ceiling. The World Cup built the sheet as one text
-- blob capped at MAX_SYSTEM_TEXT_LEN = 2000. One line per player at roughly
-- 20 characters means that cap is reached around 90 players — inside the stated
-- 100-player limit, at which point sheets would have silently failed to post.
-- Structured JSON has no such ceiling, and the frontend can re-render an old
-- message when the format changes.
--
-- Faithful to the original: every PAID entrant appears, including those who did
-- not pick (they show as "—"), sorted by username. Seeing who skipped is the
-- point of the sheet.
-- -----------------------------------------------------------------------------

create or replace function publish_locked_picks()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_posted integer := 0;
  r record;
  v_rows  jsonb;
begin
  for r in
    select m.id, m.league_id, m.gameweek, m.home, m.away, m.kickoff
      from matches m
     where m.lock_at <= now()
       and m.picks_published_at is null
       and m.status <> 'postponed'
     order by m.kickoff
  loop
    select coalesce(jsonb_agg(x order by x->>'username'), '[]'::jsonb)
      into v_rows
      from (
        select jsonb_build_object(
                 'username', pl.username,
                 'home',     p.home_score,   -- null = did not pick
                 'away',     p.away_score,
                 'chip',     c.kind
               ) as x
          from league_entries le
          join players pl on pl.id = le.player_id
          left join predictions p
            on p.match_id = r.id and p.player_id = le.player_id
          left join chips c
            on c.match_id = r.id and c.player_id = le.player_id
         where le.league_id = r.league_id
           and le.paid
      ) s;

    if jsonb_array_length(v_rows) > 0 then
      insert into sideline_messages (kind, match_id, league_id, payload)
      values ('picks', r.id, r.league_id,
              jsonb_build_object(
                'gameweek', r.gameweek,
                'home',     r.home,
                'away',     r.away,
                'kickoff',  r.kickoff,
                'picks',    v_rows
              ))
      on conflict do nothing;
      v_posted := v_posted + 1;
    end if;

    update matches set picks_published_at = now() where id = r.id;
  end loop;

  return v_posted;
end;
$$;

comment on function publish_locked_picks() is
  'Posts every newly-locked match''s pick sheet to the Sideline. Idempotent — safe on every cron tick, and self-healing if a tick is missed. Discloses nothing new: RLS already makes picks public at lock_at.';

-- -----------------------------------------------------------------------------
-- RLS
--
-- FIX 3 — the rate limit is now server side. The World Cup enforced its 3-second
-- cooldown in React state only (RATE_LIMIT_MS in Sidelines.jsx), so anyone could
-- POST straight to /api/send-chat-message and flood the feed. It lives in the
-- policy now, where the client cannot reach it.
-- -----------------------------------------------------------------------------

alter table sideline_messages enable row level security;

create policy sideline_read on sideline_messages
  for select to authenticated using (true);

-- Post as yourself, human kinds only, at most one message every 3 seconds.
-- System kinds are the server's alone — this is what stops a player faking a
-- pick sheet or a result announcement.
create policy sideline_insert_own on sideline_messages
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and kind in ('chat','reaction')
    and not exists (
      select 1 from sideline_messages sm
       where sm.author_id  = auth.uid()
         and sm.created_at > now() - interval '3 seconds'
    )
  );

create policy sideline_update_own on sideline_messages
  for update to authenticated
  using      (author_id = auth.uid() and kind in ('chat','reaction'))
  with check (author_id = auth.uid() and kind in ('chat','reaction'));

revoke all on sideline_messages from authenticated;
grant select on sideline_messages to authenticated;
grant insert (kind, author_id, body, reaction) on sideline_messages to authenticated;
grant update (body, edited_at, deleted_at)     on sideline_messages to authenticated;

revoke execute on function publish_locked_picks() from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- Realtime
--
-- Firestore's onSnapshot handed you a whole result set every time. Supabase
-- gives you a change stream you fold into local state yourself, so:
--   * fetch recent history once on mount, then append from the stream — do not
--     expect a re-delivered array
--   * a dropped socket means missed events; on reconnect, refetch anything with
--     an id greater than the newest you hold rather than assuming continuity
--
-- And the World Cup landmine restated, because it bit here before: a transient
-- empty payload is NOT proof the user was deleted. Never destroy a session on
-- one bad snapshot.
-- -----------------------------------------------------------------------------

alter table sideline_messages replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table sideline_messages';
  end if;
end;
$$;
