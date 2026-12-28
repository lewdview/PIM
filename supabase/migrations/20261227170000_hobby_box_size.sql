-- A Gen 1 hobby box is 24 wax packs, 120 cards in one order. complete_vault_fulfillment refused more than 100.
-- Only that number changes; the rest of the function stays exactly as deployed.
do $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'complete_vault_fulfillment';
  if position('jsonb_array_length(p_cards) > 150' in v_def) > 0 then return; end if;
  if position('jsonb_array_length(p_cards) > 100' in v_def) = 0 then raise exception 'complete_vault_fulfillment has changed; update this migration'; end if;
  execute replace(v_def, 'jsonb_array_length(p_cards) > 100', 'jsonb_array_length(p_cards) > 150');
end $$;
