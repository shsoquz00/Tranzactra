-- Run once in the Supabase SQL editor AFTER the Predict.live backend has started for the first time (it creates the tables).
-- Turns on Row Level Security for every predict_* table, with no policies, and removes access for Supabase's public API roles.
-- The backend connects as `postgres` (the table owner), which bypasses RLS, so the app is unaffected.
-- Do not add `force row level security`: it would lock the backend out. Safe to run again.

do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'predict\_%'
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;

revoke all on all sequences in schema public from anon, authenticated;

-- Check: every row below should show rowsecurity = true.
-- select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'predict\_%' order by 1;
