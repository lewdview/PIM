-- Two rules the database keeps for Gen 1, whatever the code does.

-- 1. No two copies of a card share a number.
create unique index if not exists vault_gen1_number
  on public.vault_collections (card_id, rarity, edition)
  where card_id like 'genone-%';

-- 2. One free card per player for each weekly new song.
create unique index if not exists vault_weekly_once
  on public.vault_collections (owner_id, card_id)
  where source = 'weekly_claim';
