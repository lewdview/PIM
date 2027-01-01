/* What this copy is, from the link PIM opened: ?n=<copy number>&who=<player>, and &back=1 to open it turned over.
   &live=1 is the card alone, edge to edge, playing its moment by itself inside a card in PIM (MythicLive.tsx). The number says which finish it is.
   Keep the ranges in step with src/lib/gen1Mythics.ts. Without a number the page shows a Wax Reflector sample. */
{
  const q = new URLSearchParams(location.search), n = Math.floor(Number(q.get('n'))) || 0;
  const FIN = [
    ['Daily', 0, 50, 'From the daily card. Matte, with a silver edge.'],
    ['Free Pack', 50, 25, 'From a pack someone won. Cold blue foil.'],
    ['Wax Reflector', 75, 10, 'From a wax pack. An oily rainbow slides through it as you move.'],
    ['Hobby Gold', 85, 5, 'Only in hobby boxes. Gold leaf over the ink.'],
    ['One Take', 90, 1, 'Found under a foil stick. There is only this one.'],
    ['Dedicated', 1000, Infinity, 'Earned with a full combo. Never sold.'],
  ];
  let i = FIN.findIndex(([, from, run]) => n > from && n <= from + run);
  const sample = i < 0;
  if (sample) i = document.documentElement.dataset.only === 'dedicated' ? 5 : 2;
  const [name, from, run, about] = FIN[i], at = n - from, w = String(run).length;
  const place = (k) => `${k}${k % 100 > 10 && k % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][k % 10] ?? 'th'}`;
  const still = q.has('still');
  if (still) document.documentElement.classList.add('still');
  const live = q.has('live');
  if (live) {
    const root = document.documentElement, tell = (pim) => parent.postMessage({ pim }, location.origin);
    root.classList.add('live');
    new MutationObserver(() => root.dataset.ready && tell('ready')).observe(root, { attributes: true, attributeFilter: ['data-ready'] });
    // A quick tap turns the card over in PIM. Anything longer, or that moves, is playing with it.
    let at = null;
    addEventListener('pointerdown', (e) => { at = [e.clientX, e.clientY, e.timeStamp]; }, true);
    addEventListener('pointerup', (e) => { if (at && e.timeStamp - at[2] < 300 && Math.hypot(e.clientX - at[0], e.clientY - at[1]) < 8) tell('tap'); at = null; }, true);
  }
  const who = (q.get('who') || '').slice(0, 40);
  window.MYTHIC = { i, name, about, sample, still, live, openBack: q.has('back'), dedicated: i === 5,
    number: sample || still || i === 5 ? '' : `${String(at).padStart(w, '0')}/${run}`,
    earned: sample ? '' : `Earned by ${who || 'this player'}, the ${place(at)} person to full combo it.`,
    // The back: the usual print, or the story on a Dedicated card. Built as nodes, since the name comes from the link.
    back(el, to, story, credit) {
      el.replaceChildren();
      const d = el.appendChild(document.createElement('div'));
      if (i !== 5) { d.className = 'pb'; d.setAttribute('role', 'img'); d.setAttribute('aria-label', 'Card back: Light versus Dark'); return; }
      d.className = 'db';
      const b = d.appendChild(document.createElement('div'));
      const add = (tag, cls, text) => { const x = b.appendChild(document.createElement(tag)); x.className = cls; if (text) x.textContent = text; return x; };
      add('h2', '', to); add('p', story.length > 140 ? 'st long' : 'st', story);
      const im = add('img', 'rec'); im.src = '/data/logos/card_back_logo.png'; im.alt = 'PIM th3v4ult';
      add('p', 'sm', `${credit} ${this.earned}`);
    },
  };
}
