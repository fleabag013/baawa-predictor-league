-- Who was deleted, and how much of them survives in the pick sheets?
--
-- "Remove forever" deletes the login, and the cascade takes the player row,
-- their entries, predictions and chips. What it does NOT take is the Sideline:
-- every time a match locked, publish_locked_picks() posted a pick sheet listing
-- every PAID player's scoreline and chip by username. Those rows are system
-- messages with no author, so the cascade never touches them.
--
-- This lists every username that appears on a pick sheet but no longer has an
-- account — i.e. the deleted player — and how many of their picks survive.
-- ONE query: the Supabase editor only shows the last statement's result.

with sheets as (
  select sm.league_id, sm.match_id, p
    from sideline_messages sm,
         jsonb_array_elements(sm.payload->'picks') p
   where sm.kind = 'picks'
),
gone as (
  select s.league_id, s.p->>'username' as username,
         count(*)                                      as on_sheets,
         count(*) filter (where s.p->>'home' is not null) as picks,
         count(*) filter (where s.p->>'chip' = 'joker')    as jokers,
         count(*) filter (where s.p->>'chip' = 'wildcard') as wildcards
    from sheets s
   where not exists (select 1 from players pl
                      where lower(pl.username) = lower(s.p->>'username'))
   group by s.league_id, s.p->>'username'
)
select l.name   as league,
       g.username,
       g.on_sheets || ' sheets'                         as sheets,
       g.picks || ' picks'                              as picks,
       g.jokers || ' jokers · ' || g.wildcards || ' wildcards' as chips,
       (select count(*) from matches m
         where m.league_id = l.id and m.status <> 'postponed')
         || ' matches in the league'                    as coverage
  from gone g
  join leagues l on l.id = g.league_id
 order by l.sequence, g.username;
