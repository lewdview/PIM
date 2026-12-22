// Geometry shared by the foil pack openers: a jagged tear along the printed
// tear strip, and the foil confetti thrown off when it snaps.

export const FOIL_TEAR_Y = 11.5; // % from the top, matches .fp-tear
export const FOIL_TEAR_EDGE = Array.from({ length: 15 }, (_, i) => {
  const x = (i / 14) * 100;
  const y = FOIL_TEAR_Y + (i % 2 === 0 ? -0.9 : 0.9) + Math.sin(i * 1.7) * 0.6;
  return `${x.toFixed(1)}% ${y.toFixed(2)}%`;
});
// Both clips run past the pack's sides so thick packs keep their bulge
export const FOIL_STRIP_CLIP = `polygon(-20% -5%, 120% -5%, 120% ${FOIL_TEAR_Y}%, ${[...FOIL_TEAR_EDGE].reverse().join(', ')}, -20% ${FOIL_TEAR_Y}%)`;
export const FOIL_BODY_CLIP = `polygon(-20% ${FOIL_TEAR_Y}%, ${FOIL_TEAR_EDGE.join(', ')}, 120% ${FOIL_TEAR_Y}%, 120% 115%, -20% 115%)`;

export const FOIL_CONFETTI = Array.from({ length: 22 }, (_, i) => ({
  x: 4 + ((i * 37) % 92),
  dx: ((i * 53) % 120) - 60,
  dy: -60 - ((i * 29) % 110),
  rot: ((i * 71) % 540) - 270,
  w: 3 + (i % 4),
  h: 5 + ((i * 3) % 6),
  hue: (i * 47) % 360,
  delay: (i % 6) * 0.015,
}));
