-- =============================================================================
-- Migration 0032 — a chip is worthless without a prediction under it
--
-- A joker doubles the points on a match. recalculate_scores() builds from
-- `predictions join matches`, with chips joined on afterwards — so a chip on a
-- match the player never predicted produces no row at all. It scores nothing,
-- and because of the unique constraint on (league_id, player_id, gameweek,
-- kind) it is spent for the gameweek. The player is charged their one joker and
-- gets nothing back, with no error and nothing on screen to say so.
--
-- Nothing prevented it. The chips_write_own policy checks ownership, payment
-- and the lock, and those are all authorisation questions; whether a prediction
-- exists is an invariant of the data, which is why it belongs in a trigger
-- rather than in a policy. A CHECK constraint cannot express it — it needs a
-- subquery against another table.
--
-- The hole in the UI was narrower and nastier than a missing check. Score
-- entry is debounced, and handleChip tested only `home_score`, so typing a
-- single digit into the home box and tapping the joker passed the guard while
-- flush() quietly refused to save an incomplete prediction. Fixed in the page
-- too, but the page is not where this should be decided.
-- =============================================================================

create or replace function chip_requires_prediction()
returns trigger
language plpgsql
as $$
begin
  if not exists (
    select 1 from predictions p
     where p.match_id  = new.match_id
       and p.player_id = new.player_id
  ) then
    raise exception
      'Enter your score prediction for this match before placing a %.', new.kind
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists chips_require_prediction on chips;
create trigger chips_require_prediction
  before insert or update of match_id, player_id on chips
  for each row execute function chip_requires_prediction();

comment on function chip_requires_prediction() is
  'A chip must sit on a match its owner has predicted, or it scores nothing and is still consumed for the gameweek.';

-- -----------------------------------------------------------------------------
-- The other direction.
--
-- The invariant can also be broken by removing the prediction from under an
-- existing chip. There is no such path in the app today — savePrediction only
-- upserts, and clear_moved_match already clears chips alongside predictions
-- when a fixture changes gameweek — but "there is no path today" is not a
-- constraint. A real foreign key cannot express this either, because chips
-- reference (match_id, league_id, gameweek) and predictions are keyed on
-- (match_id, player_id).
--
-- Deleting rather than refusing: a prediction being withdrawn is legitimate,
-- and the chip that depended on it should follow it out rather than block it.
-- -----------------------------------------------------------------------------
create or replace function prediction_delete_drops_chip()
returns trigger
language plpgsql
as $$
begin
  delete from chips c
   where c.match_id  = old.match_id
     and c.player_id = old.player_id;
  return old;
end;
$$;

drop trigger if exists predictions_drop_chip on predictions;
create trigger predictions_drop_chip
  before delete on predictions
  for each row execute function prediction_delete_drops_chip();

comment on function prediction_delete_drops_chip() is
  'Withdrawing a prediction takes any chip on that match with it, so a chip is never left stranded on a match with no pick.';

-- -----------------------------------------------------------------------------
-- Anything already in that state loses the chip, because the chip was never
-- going to score. Better the player sees it gone and can re-place it than
-- discovers on Monday that their joker did nothing.
-- -----------------------------------------------------------------------------
delete from chips c
 where not exists (
   select 1 from predictions p
    where p.match_id = c.match_id and p.player_id = c.player_id
 );

-- -----------------------------------------------------------------------------
-- clear_moved_match(): chips before predictions.
--
-- A consequence of the trigger above, and worth spelling out. The function
-- deleted predictions first and then chips, counting each. Now that removing a
-- prediction takes its chip with it, the chips were already gone by the time
-- the second delete ran, so it counted zero — and that count is not just
-- cosmetic: it is the `chips_dropped` figure in the Telegram alert that tells
-- players a moved fixture cost them a chip. It would have quietly started
-- saying nobody lost one.
--
-- Deleting chips first makes the accounting honest again and leaves the trigger
-- with nothing to do. Same rows removed either way; only the order changes.
-- -----------------------------------------------------------------------------
create or replace function clear_moved_match(p_match_id bigint, p_from_gw integer)
returns jsonb
language plpgsql
as $$
declare v_preds int := 0; v_chips int := 0; v_played boolean;
begin
  select status = 'finished' or kickoff <= now()
    into v_played from matches where id = p_match_id;

  -- A played match keeps its picks. Its result is already on the leaderboard.
  if coalesce(v_played, false) then
    update matches set moved_at = now(), moved_from = p_from_gw where id = p_match_id;
    return jsonb_build_object('predictions_cleared', 0, 'chips_cleared', 0, 'kept', true);
  end if;

  -- Chips FIRST — see the note above.
  delete from chips where match_id = p_match_id;
  get diagnostics v_chips = row_count;
  delete from predictions where match_id = p_match_id;
  get diagnostics v_preds = row_count;

  update matches set moved_at = now(), moved_from = p_from_gw where id = p_match_id;

  return jsonb_build_object(
    'predictions_cleared', v_preds, 'chips_cleared', v_chips, 'kept', false);
end;
$$;
