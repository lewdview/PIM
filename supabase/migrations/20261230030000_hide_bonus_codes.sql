-- Bonus codes were readable by anyone. Only vault-engine (service role) needs them. Applied 2026-12-30.
drop policy if exists "Bonus codes readable" on public.bonus_codes;
alter table public.bonus_codes enable row level security;
revoke all on public.bonus_codes from anon, authenticated;
