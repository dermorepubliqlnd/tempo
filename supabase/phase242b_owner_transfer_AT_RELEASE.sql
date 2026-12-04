-- phase242b (AT RELEASE, Sandra's go only): open Ownership Transfer on live.
-- RELEASED 2026-12-04 (Sandra: "apply to live now"), run with phase242.
-- Run together with the main-branch release (src/lib/ownerTransfer.ts OWNER_TRANSFER_ENABLED = true).
-- From then on, owner_id changes only via Transfer Ownership or a Full Access correction (live too).
create or replace function public.r2_owner_transfer_enabled() returns boolean
language sql stable as $$ select true $$;
-- Rollback: re-run section 3's r2_owner_transfer_enabled() from phase242_owner_transfer.sql.
