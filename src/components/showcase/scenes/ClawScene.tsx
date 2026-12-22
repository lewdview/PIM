import { useCallback, useMemo, useRef, useState } from 'react';
import { motion, animate, useMotionValue, useTransform, AnimatePresence } from 'framer-motion';
import type { SceneProps } from '../sceneKit';
import '../../../styles/vaultShop.css';
import { useSceneScript } from '../sceneKit';
import ClawField from '../../../pages/vaultShop/claw/ClawField';
import { Vine } from '../../../pages/vaultShop/claw/ClawMotion';
import { INK, PULL_INKS, inkVars } from '../../../pages/vaultShop/claw/clawInks';
import { HornBack, HornFront, LilyClaw } from '../../../pages/vaultShop/claw/ClawArt';
import { MysteryPack, MYSTERY_ACCENTS, PackToken } from '../../../pages/vaultShop/PackToken';
import { clawPrizePacks } from '../../../pages/vaultShop/clawPits';

const TILTS = [-10, 6, -4, 9, -7, 3, -9];

/** Bonus claw on autoplay: one drop wins a real pack. */
export default function ClawScene({ active }: SceneProps) {
  const prize = useMemo(() => clawPrizePacks('dark').find(p => p.category === 'dark' && p.size === 'triple') ?? clawPrizePacks('dark')[0], []);
  const glassRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0.62);
  const drop = useMotionValue(0);
  const left = useTransform(x, v => `${v * 100}%`);
  const cable = useTransform(drop, v => 18 + v);
  const [open, setOpen] = useState(true);
  const [carry, setCarry] = useState<number | null>(null);
  const [gone, setGone] = useState<number | null>(null);
  const [won, setWon] = useState(false);

  const rigRef = useRef<HTMLDivElement>(null);
  const rigX = useTransform(x, v => v * (glassRef.current?.clientWidth ?? 0));
  const vineLength = useCallback(() => cable.get() + 8, [cable]);
  const center = useCallback(() => ({ x: x.get() * (glassRef.current?.clientWidth ?? 0), y: cable.get() + 56 }), [x, cable]);

  useSceneScript(active, async wait => {
    // Reach down until the prongs sit over the top half of a pack (measured at rest).
    const glass = glassRef.current;
    const head = glass?.querySelector('.sc-claw-head svg')?.getBoundingClientRect();
    const pack = glass?.querySelector('.sc-claw-pile span')?.getBoundingClientRect();
    const depth = head && pack ? Math.max(40, pack.top + pack.height * 0.4 - head.bottom) : 150;
    const grab = async (target: number, slot: number) => {
      await animate(x, [x.get(), 0.86, 0.2, target], { duration: 1.3, ease: 'easeInOut' });
      await animate(drop, depth, { duration: 0.45, ease: 'easeIn' });
      setOpen(false); setCarry(slot);
      await wait(220);
      await animate(drop, 0, { duration: 0.5, ease: 'easeOut' });
      setGone(slot);
      await animate(x, 0.1, { duration: 0.7, ease: 'easeInOut' });
      setOpen(true); setCarry(null);
      await wait(260);
      setWon(true);
    };
    await grab(0.38, 2);
    await wait(2300);
  }, () => {
    x.set(0.62); drop.set(0); setOpen(true); setCarry(null); setGone(null); setWon(false);
  });

  return (
    <div className="sc-claw" style={{ ...inkVars(PULL_INKS[0]), ['--ink' as string]: INK }}>
      <div className="sc-claw-marquee"><span>BONUS</span> CLAW</div>
      <div className="sc-claw-glass" ref={glassRef}>
        <ClawField inks={PULL_INKS[0]} center={center} paused={!active} />
        <div className="sc-claw-rail claw-curl-rail" aria-hidden />
        <div className="sc-claw-chute" aria-hidden><HornBack /><HornFront /></div>
        <motion.div ref={rigRef} className="sc-claw-rig" style={{ left }}>
          <motion.div className="claw-stem" style={{ height: cable }}><Vine x={rigX} height={vineLength} lagRef={rigRef} /></motion.div>
          <motion.div className="sc-claw-head">
            <LilyClaw open={open} />
            {carry !== null && <span className="sc-claw-held"><MysteryPack accent={MYSTERY_ACCENTS[carry]} /></span>}
          </motion.div>
        </motion.div>
        <div className="sc-claw-pile" aria-hidden>
          {TILTS.map((tilt, i) => (
            <span key={i} style={{ rotate: `${tilt}deg`, opacity: gone === i || carry === i ? 0 : 1 }}>
              <MysteryPack accent={MYSTERY_ACCENTS[i]} seed={i * 1.3} live={active} />
            </span>
          ))}
        </div>
        <AnimatePresence>
          {won && (
            <motion.div key="won" className="sc-claw-won" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <motion.div className="sc-claw-won-pack" initial={{ scale: 0.3, rotate: -14 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}>
                <PackToken pack={prize} hidePrice />
              </motion.div>
              <p><b>YOU WON</b> {prize.label} · {prize.cardCount} cards</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
