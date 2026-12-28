-- The production table only allowed pending, paid, fulfilled and failed, but complete_vault_fulfillment and
-- the crypto path both record a delivered order as 'completed'. The check rolled the whole delivery back,
-- so a paid card checkout could never hand over its cards.
alter table public.stripe_orders drop constraint if exists stripe_orders_status_check;
alter table public.stripe_orders add constraint stripe_orders_status_check
  check (status in ('pending', 'paid', 'fulfilled', 'failed', 'completed'));
