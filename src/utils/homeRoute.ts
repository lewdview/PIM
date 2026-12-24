// The main address (/) has no page of its own: it opens the hub at /home. The query and hash
// come along because sign-in links, invites and skip_splash all arrive on / with them.
// Stripe sends cancelled pack checkouts to /?canceled=true; those go back to the pack shop.
export const PACK_SHOP_PATH = '/vault#packs';

export function rootDestination(search = window.location.search, hash = window.location.hash): string {
  if (new URLSearchParams(search).get('canceled') === 'true') return PACK_SHOP_PATH;
  return `/home${search}${hash}`;
}
