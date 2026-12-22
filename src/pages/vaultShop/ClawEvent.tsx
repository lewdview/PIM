import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, animate, useMotionValue, useTransform, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { audioManager } from '../../game/audio';
import type { OwnedCard } from '../../services/vaultService';
import { PackToken, MysteryPack, MYSTERY_ACCENTS } from './PackToken';
import type { PitPack } from './clawPits';
import ClawField, { type ClawFieldHandle } from './claw/ClawField';
import type { ClawPhrase } from './claw/clawLettering';
import { HornBack, HornFront, LilyClaw, PosterText, TryBud } from './claw/ClawArt';
import { INK, JAM_INKS, TRY_INKS, WIN_INKS, inkVars } from './claw/clawInks';

/**
 * Full-screen bonus claw event.
 *
 * One pull buys three tries. The claw swings on its own; tap to stop it and it drops.
 * Tries one and two always slip. Try three holds: that is when the pull is spent (onWin),
 * so backing out before then costs nothing.
 *
 * The machine is a heap of covered mystery packs, so where you stop the claw doesn't pick
 * the prize. The server rolls it, and the win card unwraps it.
 *
 * It looks like a blacklight concert poster that's alive: the claw is a lily, rings of sound
 * spread from it (ClawField), and every try reprints the whole poster in new inks.
 */

export type ClawWinResult = { pack: PitPack; cards: OwnedCard[] } | { error: string; pullUsed: boolean };

export interface ClawEventProps {
  /** Third grab held: spend the pull, roll the prize and mint it. */
  onWin: () => Promise<ClawWinResult>;
  /** Player tapped "Open it" on the prize. */
  onOpen: (pack: PitPack, cards: OwnedCard[]) => void;
  onClose: () => void;
}

type Phase = 'intro' | 'swing' | 'drop' | 'grip' | 'lift' | 'slip' | 'carry' | 'release' | 'won' | 'jammed';

const TRIES = 3;
const SWING_SPEED = [1.5, 2.0, 2.5];     // radians per second, per try
const RAIL_Y = 22;                       // px from stage top to the vine rail
const REST_CABLE = 34;
const FLOOR_PAD = 4;
const SLIP_LINES: ClawPhrase[] = ['soClose', 'oneMore'];
const SLIP_WORDS = ['So close', 'One more'];

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

interface Slot { id: string; cx: number; top: number; row: number; tilt: number; accent: string }

export default function ClawEvent({ onWin, onOpen, onClose }: ClawEventProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [phase, setPhase] = useState<Phase>('intro');
  const [tryNo, setTryNo] = useState(0);
  const [open, setOpen] = useState(true);
  const [carried, setCarried] = useState<Slot | null>(null);
  const [bounce, setBounce] = useState<{ id: string; from: number; key: number } | null>(null);
  const [falling, setFalling] = useState<Slot | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const [unwrapped, setUnwrapped] = useState(false);
  const [shout, setShout] = useState<number | null>(null);
  const [prize, setPrize] = useState<{ pack: PitPack; cards: OwnedCard[] } | null>(null);
  const [jamMsg, setJamMsg] = useState('');

  const fieldRef = useRef<ClawFieldHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const x = useMotionValue(0.6);
  const cable = useMotionValue(REST_CABLE);
  const sway = useMotionValue(0);
  const rigLeft = useTransform(x, v => v * size.w);

  const phaseRef = useRef<Phase>('intro');
  phaseRef.current = phase;
  const tryRef = useRef(0);
  tryRef.current = tryNo;

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);

  // Lock page scroll while the event is up.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  // A heap of covered packs, too many to tell apart. Back rows sit higher; the middle is piled up.
  const phone = size.w < 640;
  const headW = Math.round(Math.min(phone ? 138 : 184, size.h * 0.5));
  const headH = headW * 110 / 120;
  const grip = Math.round(headH * 0.46);                  // how far the petals reach down over a pack
  const swingMid = phone ? 0.58 : 0.6;                    // the whole lily stays on screen at both ends
  const swingAmp = phone ? 0.24 : 0.32;
  const chuteX = phone ? 0.165 : 0.115;                   // horn centre, fraction of stage width
  const rows = size.h < 380 ? 2 : phone ? 5 : 4;
  const cols = phone ? 5 : 9;
  const packW = Math.round(Math.max(64, Math.min(150, size.h * 0.19, size.w * (phone ? 0.2 : 0.105))));
  const packH = Math.round(packW * 1.36);
  const rowLift = Math.round(packH * 0.34);
  const heap = Math.round(packH * 0.32);
  const SPAN_L = phone ? 0.34 : 0.25, SPAN_R = 1 - (packW * 0.62) / Math.max(1, size.w);
  const step = (SPAN_R - SPAN_L) / (cols - 1);
  const seeds = useMemo(
    () => Array.from({ length: 6 * 9 }, () => ({ tilt: Math.random() * 26 - 13, jx: Math.random() - 0.5, jy: Math.random(), hue: Math.floor(Math.random() * MYSTERY_ACCENTS.length) })),
    [],
  );
  const slots = useMemo(() => {
    const out: Slot[] = [];
    for (let r = 0; r < rows; r++) {
      const depth = rows - 1 - r;                         // 0 = front row
      for (let c = 0; c < cols; c++) {
        const seed = seeds[r * 9 + c];
        const cx = Math.min(SPAN_R, SPAN_L + c * step + (r % 2 ? step / 2 : 0) + seed.jx * step * 0.35);
        const mid = 1 - Math.min(1, Math.abs(cx - (SPAN_L + SPAN_R) / 2) / ((SPAN_R - SPAN_L) / 2));
        const top = size.h - FLOOR_PAD - packH - depth * rowLift - heap * mid * mid * (0.4 + 0.6 * depth / Math.max(1, rows - 1)) - seed.jy * 8;
        out.push({ id: `${r}-${c}`, cx, top, row: r, tilt: seed.tilt, accent: MYSTERY_ACCENTS[seed.hue] });
      }
    }
    return out;
  }, [rows, cols, step, SPAN_L, SPAN_R, size.h, packH, rowLift, heap, seeds]);

  // Intro: title card, then the claw starts swinging.
  useEffect(() => {
    audioManager.playSfx('open_case', 0.7);
    const t = setTimeout(() => setPhase('swing'), 1500);
    return () => clearTimeout(t);
  }, []);

  // Auto-swing.
  useEffect(() => {
    if (phase !== 'swing') return;
    let raf = 0;
    const start = performance.now();
    const base = x.get();
    // Start the sine from wherever the claw is so it doesn't jump.
    const phase0 = Math.asin(Math.max(-1, Math.min(1, (base - swingMid) / swingAmp)));
    const speed = SWING_SPEED[Math.min(tryRef.current, SWING_SPEED.length - 1)];
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      const v = swingMid + swingAmp * Math.sin(phase0 + t * speed);
      const dx = v - x.get();
      x.set(v);
      sway.set(Math.max(-9, Math.min(9, -dx * 900)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, x, sway, swingMid, swingAmp]);

  const say = useCallback(async (attempt: number, ms = 1250) => {
    setShout(attempt);
    await wait(ms);
    setShout(null);
  }, []);

  const stop = useCallback(async () => {
    if (phaseRef.current !== 'swing') return;
    const attempt = tryRef.current;           // 0, 1, 2
    const isFinal = attempt === TRIES - 1;
    setPhase('drop');
    audioManager.playSfx('swipe', 0.6);

    // The claw closes on the highest pack under it (the heap covers the whole floor).
    const here = x.get();
    const near = slots.filter(s => s.id !== taken && Math.abs(s.cx - here) < step * 0.6);
    const target = (near.length ? near : slots).reduce((best, s) => {
      if (!near.length) return Math.abs(s.cx - here) < Math.abs(best.cx - here) ? s : best;
      return s.top < best.top ? s : best;
    });
    animate(sway, 0, { type: 'spring', stiffness: 200, damping: 8 });
    await animate(x, target.cx, { duration: 0.28, ease: 'easeOut' });

    const depth = target.top - RAIL_Y - headH + grip;
    await animate(cable, depth, { duration: 0.75, ease: [0.5, 0, 0.75, 1.25] });
    setPhase('grip');
    setOpen(false);
    audioManager.playSfx('cas_slam_down', 0.6);
    fieldRef.current?.pulse(isFinal ? 1.6 : 1);
    await wait(280);

    if (isFinal) {
      const res = await onWin();
      if ('error' in res) {
        setOpen(true);
        await animate(cable, REST_CABLE, { duration: 0.7, ease: 'easeInOut' });
        setJamMsg(res.pullUsed ? res.error : `${res.error} Your pull wasn’t used.`);
        setPhase('jammed');
        audioManager.playSfx('locked_out', 0.6);
        return;
      }
      setCarried(target);
      setTaken(target.id);
      setPhase('lift');
      await animate(cable, REST_CABLE, { duration: 0.9, ease: [0.3, 0, 0.3, 1] });
      setPhase('carry');
      sway.set(10);
      await animate(x, chuteX, { duration: 0.5 + Math.abs(target.cx - chuteX) * 0.9, ease: 'easeInOut' });
      animate(sway, 0, { type: 'spring', stiffness: 120, damping: 5 });
      setPhase('release');
      setOpen(true);
      setFalling(target);
      setCarried(null);
      audioManager.playSfx('open_chest', 0.9);
      fieldRef.current?.pulse(1.4);
      await wait(650);
      setFalling(null);
      setPrize({ pack: res.pack, cards: res.cards });
      setPhase('won');
      await wait(900);
      setUnwrapped(true);
      audioManager.playSfx('by_th3scr1b3', 0.9);
      fieldRef.current?.pulse(2);
      return;
    }

    // Tries one and two: lift, wobble, and lose it.
    setCarried(target);
    setPhase('lift');
    const liftTo = REST_CABLE + (depth - REST_CABLE) * 0.42;
    await animate(cable, liftTo, { duration: 0.75, ease: [0.3, 0, 0.3, 1] });
    await animate(sway, [0, -12, 12, -9, 9, -5, 0], { duration: 0.55 });
    setPhase('slip');
    setOpen(true);
    setCarried(null);
    const dropFrom = (depth - liftTo);
    setBounce({ id: target.id, from: dropFrom, key: Date.now() });
    audioManager.playSfx('miss', 0.7);
    fieldRef.current?.pulse(1.8);
    say(attempt);
    await animate(cable, REST_CABLE, { duration: 0.6, ease: 'easeInOut' });
    await wait(500);
    setTryNo(attempt + 1);
    setPhase('swing');
  }, [slots, step, taken, x, sway, cable, onWin, say, headH, grip, chuteX]);

  // Space / Enter also stop the claw; Esc closes when nothing is at stake.
  const closable = phase === 'intro' || phase === 'swing' || phase === 'jammed';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') {
        if (phaseRef.current === 'swing') { e.preventDefault(); stop(); }
      } else if (e.key === 'Escape' && closable) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stop, closable, onClose]);

  const triesLeft = TRIES - tryNo;
  const hint = phase === 'swing' ? (tryNo === TRIES - 1 ? 'Last try. Tap anywhere to drop' : 'Tap anywhere to drop')
    : phase === 'grip' && tryNo === TRIES - 1 ? 'Holding on…'
    : '';

  const inks = phase === 'won' ? WIN_INKS : phase === 'jammed' ? JAM_INKS : TRY_INKS[Math.min(tryNo, TRIES - 1)];
  const over = phase === 'won' || phase === 'jammed';
  const overRef = useRef(over);
  overRef.current = over;
  // The rings spread from the lily's throat, then from the prize once it's won.
  const center = useCallback(() => {
    const root = rootRef.current, stage = stageRef.current;
    if (!root || !stage) return { x: 0, y: 0 };
    if (overRef.current) return { x: root.clientWidth / 2, y: root.clientHeight * 0.46 };
    return { x: stage.offsetLeft + x.get() * stage.clientWidth, y: stage.offsetTop + RAIL_Y + cable.get() + headH * 0.55 };
  }, [x, cable, headH]);

  const hornW = Math.round(packW * (phone ? 1.62 : 1.75));
  const hornH = Math.round(hornW * 1.15);
  const mouthY = size.h - hornH + hornW * 0.3;            // where the falling pack disappears
  const fallTop = RAIL_Y + REST_CABLE + headH - grip;

  return createPortal(
    <motion.div
      ref={rootRef}
      className={`clawx${over ? ' is-over' : ''}`}
      style={{ ...inkVars(inks), ['--ink' as string]: INK }}
      role="dialog"
      aria-modal="true"
      aria-label="Bonus claw"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <ClawField inks={inks} center={center} handle={fieldRef} />

      <header className="clawx-top">
        <div className="clawx-tries" role="img" aria-label={`${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left`}>
          {Array.from({ length: TRIES }, (_, i) => (
            <TryBud key={i} state={i < tryNo ? 'spent' : i === tryNo ? 'now' : 'waiting'} />
          ))}
        </div>
        <button type="button" className="clawx-close" aria-label="Close" disabled={!closable} onClick={onClose}>
          <X size={24} strokeWidth={3} />
        </button>
      </header>

      <div
        ref={stageRef}
        className="clawx-stage"
        onPointerDown={(e) => { if (phase === 'swing' && e.button === 0) stop(); }}
      >
        <div className="clawx-rail claw-curl-rail" style={{ top: RAIL_Y - 14 }} aria-hidden />

        <div className="clawx-horn clawx-horn-back" style={{ left: `${chuteX * 100}%`, width: hornW, height: hornH }}><HornBack /></div>
        <motion.div
          className="clawx-horn clawx-horn-front"
          style={{ left: `${chuteX * 100}%`, width: hornW, height: hornH }}
          animate={phase === 'release' ? { scaleX: [1, 1, 1.14, 0.94, 1.04, 1], scaleY: [1, 1, 0.9, 1.08, 0.98, 1] } : { scaleX: 1, scaleY: 1 }}
          transition={{ duration: 0.8, times: [0, 0.5, 0.62, 0.76, 0.9, 1] }}
        >
          <HornFront />
        </motion.div>

        {/* The heap of sealed sleeves */}
        {slots.map(({ id, cx, top, row, tilt, accent }) => {
          const hidden = carried?.id === id || falling?.id === id || taken === id;
          const bouncing = bounce?.id === id;
          return (
            <motion.div
              key={bouncing ? `${id}-${bounce!.key}` : id}
              className={`clawx-pack${bouncing ? ' is-back' : ''}`}
              style={{ left: cx * size.w, top, width: packW, height: packH, zIndex: 2 + row, ['--depth' as string]: (rows - 1 - row) * 0.17 }}
              initial={bouncing ? { y: -bounce!.from, rotate: tilt * 3 } : false}
              animate={{ y: 0, rotate: tilt, opacity: hidden ? 0 : 1 }}
              transition={bouncing
                ? { y: { type: 'spring', stiffness: 380, damping: 11 }, rotate: { type: 'spring', stiffness: 200, damping: 8 } }
                : { duration: 0.08 }}
            >
              <MysteryPack accent={accent} />
            </motion.div>
          );
        })}

        {/* Prize falling into the horn, which swallows it */}
        <AnimatePresence>
          {falling && (
            <motion.div
              key="falling"
              className="clawx-pack clawx-falling"
              style={{ left: chuteX * size.w, top: fallTop, width: packW, height: packH, ['--depth' as string]: 0 }}
              initial={{ y: 0, rotate: 0, scale: 1 }}
              animate={{ y: mouthY - fallTop - packH * 0.5, rotate: 14, scale: [1, 1, 0.3] }}
              exit={{ opacity: 0, transition: { duration: 0 } }}
              transition={{ duration: 0.55, ease: [0.5, 0, 0.9, 0.6], scale: { duration: 0.55, times: [0, 0.55, 1] } }}
            >
              <MysteryPack accent={falling.accent} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Vine and lily */}
        <motion.div className="clawx-rig" style={{ left: rigLeft, top: RAIL_Y - 14 }} aria-hidden>
          <motion.div className="clawx-vine" style={{ height: useTransform(cable, c => c + 22) }} />
          <motion.div className="clawx-head" style={{ y: cable, rotate: sway, width: headW, marginLeft: -headW / 2 }}>
            {carried && (
              <div className="clawx-carried" style={{ width: packW, height: packH, top: headH - grip }}>
                <MysteryPack accent={carried.accent} />
              </div>
            )}
            <LilyClaw open={open} width={headW} />
          </motion.div>
        </motion.div>

        <AnimatePresence>
          {shout !== null && (
            <motion.div
              key={`slip-${shout}`}
              className="clawx-shout"
              role="status"
              initial={{ scaleY: 0.05, scaleX: 0.7, opacity: 0 }}
              animate={{ scaleY: 1, scaleX: 1, opacity: 1 }}
              exit={{ scaleY: 0.05, opacity: 0, transition: { duration: 0.18 } }}
              transition={{ type: 'spring', stiffness: 320, damping: 13 }}
            >
              <PosterText phrase={SLIP_LINES[shout]} label={SLIP_WORDS[shout]} />
            </motion.div>
          )}
          {phase === 'intro' && (
            <motion.div
              key="intro"
              className="clawx-shout clawx-shout-intro"
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scaleY: 0.05, opacity: 0, transition: { duration: 0.2 } }}
              transition={{ type: 'spring', stiffness: 240, damping: 15 }}
            >
              <PosterText phrase="threeTries" label="Three tries" />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <footer className="clawx-foot">
        <button type="button" className="clawx-drop" onClick={stop} disabled={phase !== 'swing'} aria-label="Drop the claw">
          <PosterText phrase="drop" />
        </button>
        <p className="clawx-hint" aria-live="polite">{hint || '\u00a0'}</p>
      </footer>

      {/* Win card: the sealed sleeve opens like vault doors on the real pack */}
      <AnimatePresence>
        {phase === 'won' && prize && (
          <motion.div key="won" className="clawx-win" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
            <div className="clawx-win-poster">
              <motion.div
                className="clawx-win-arch"
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 200, damping: 13, delay: 0.15 }}
              >
                <PosterText phrase="youWon" label="You won" />
              </motion.div>
              <motion.div
                className="clawx-win-pack"
                initial={{ scale: 0.15, y: 160, rotate: 16 }}
                animate={{ scale: 1, y: 0, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 180, damping: 14 }}
              >
                <motion.div className="clawx-win-face" initial={{ scale: 0.92 }} animate={{ scale: unwrapped ? 1 : 0.92 }} transition={{ type: 'spring', stiffness: 220, damping: 14 }}>
                  <PackToken pack={prize.pack} hidePrice />
                </motion.div>
                {(['l', 'r'] as const).map(side => (
                  <motion.div
                    key={side}
                    className={`clawx-door clawx-door-${side}`}
                    animate={unwrapped
                      ? { rotateY: side === 'l' ? -112 : 112, opacity: [1, 1, 0] }
                      : { rotateY: 0, opacity: 1 }}
                    transition={{ duration: 0.75, ease: [0.5, 0, 0.2, 1] }}
                    aria-hidden
                  >
                    <MysteryPack accent="#ff2e93" />
                  </motion.div>
                ))}
              </motion.div>
            </div>
            <p className="clawx-win-label" aria-live="polite">
              {unwrapped ? <><b>{prize.pack.label}</b>{prize.pack.cardCount} card{prize.pack.cardCount === 1 ? '' : 's'}</> : <b>What’s behind the door?</b>}
            </p>
            <motion.button
              type="button"
              className="claw-ink-btn"
              onClick={() => onOpen(prize.pack, prize.cards)}
              disabled={!unwrapped}
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: unwrapped ? 0 : 24, opacity: unwrapped ? 1 : 0 }}
              transition={{ delay: unwrapped ? 0.55 : 0 }}
            >
              Open the pack
            </motion.button>
          </motion.div>
        )}
        {phase === 'jammed' && (
          <motion.div key="jam" className="clawx-win clawx-jam" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <PosterText phrase="jammed" label="Jammed" />
            <p className="clawx-win-label" role="alert">{jamMsg}</p>
            <button type="button" className="claw-ink-btn" onClick={onClose}>Back to the machine</button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>,
    document.body,
  );
}
