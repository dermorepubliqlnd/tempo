-- phase240b (AT RELEASE, Sandra's go only): open Re-baseline on live.
-- Run together with the main-branch release of the Re-baseline screens.
-- Replaces the preview gate from phase240 so live requests work too.
create or replace function public.r2_rebaseline_enabled() returns boolean
language sql stable as $$ select true $$;
-- Rollback: re-run section 2's r2_rebaseline_enabled() from phase240_rebaseline.sql.
