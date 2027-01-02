/**
 * Who is a guest and who is a machine. The site signs every new visitor in as a guest, and search and AI
 * crawlers run its scripts like a browser, so without this they get accounts and limited cards too.
 * vault-engine refuses the same list (CRAWLER in index.ts), and so does the crawler count in SQL
 * (is_crawler_agent): keep the three in step.
 */
// [^u]: Cubot is a phone brand
const CRAWLER = /(^|[^u])bot\b|crawler|spider|externalagent|webindexer|facebookexternalhit|headless/i;

export function isCrawler(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return CRAWLER.test(ua);
}

/** Has a person tapped, clicked or typed on this page yet? Browsers too old to say count as yes. */
const touched = () => navigator.userActivation?.hasBeenActive ?? true;

/**
 * Run `claim` once someone touches the page. A page that only loaded isn't a person, and a crawler
 * that hides its name still doesn't tap. Returns false if it has to wait.
 */
export function onceTouched(claim: () => void): boolean {
  if (touched()) { claim(); return true; }
  const events = ['pointerup', 'keydown'] as const;
  const go = () => { events.forEach((e) => window.removeEventListener(e, go, true)); claim(); };
  events.forEach((e) => window.addEventListener(e, go, true));
  return false;
}
