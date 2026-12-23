import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { subscribeGyro, gyroAvailable, gyroNeedsPermission, requestGyroPermission } from '../../lib/holoGyro';
import '../../styles/foilPack.css';

export interface FoilPackFaceProps {
  accent: string;
  label: string;
  coverUrl?: string;
  /** Used when coverUrl fails to load. */
  fallbackCoverUrl?: string;
  /** Omit once the pack is owned (the openers) and the price sticker goes away. */
  price?: string;
  cardCount: number;
  tagline?: string;
  /** Small line printed above the art window. */
  brand?: string;
  /** Small line printed above the bottom seal. */
  footer?: ReactNode;
  /** Pack category; packs with their own foil finish are styled off it. */
  category?: string;
  /** Bombshell packs: the art is the whole wrapper instead of a window. */
  fullArt?: boolean;
  /** Inactive packs (off-centre in the carousel) stop animating. */
  active?: boolean;
  /** Pointer and gyro tilt with a light-tracking holo. */
  interactive?: boolean;
  hideStickers?: boolean;
  className?: string;
  style?: CSSProperties;
}

const MAX_TILT = 14;

/** How far a pack bulges past each side, in % of its width: flat single, 50-card brick. */
const puffFor = (cardCount: number) => Math.min(8, 1.15 * Math.sqrt(Math.max(0, (cardCount || 1) - 1)));

/**
 * The holo foil booster pack. Fills its positioned parent; give the parent the
 * pack's size (the shop uses 280×420, the openers 220×300).
 */
export default function FoilPackFace({
  accent,
  label,
  coverUrl,
  fallbackCoverUrl,
  price,
  cardCount,
  tagline,
  brand = 'PIM : th3v4ult',
  footer,
  category,
  fullArt = false,
  active = true,
  interactive = false,
  hideStickers = false,
  className,
  style,
}: FoilPackFaceProps) {
  const tiltRef = useRef<HTMLDivElement>(null);
  const faceRef = useRef<HTMLDivElement>(null);
  const [tracking, setTracking] = useState(false);

  const apply = (nx: number, ny: number) => {
    // nx, ny in -1..1
    const tilt = tiltRef.current;
    const face = faceRef.current;
    if (!tilt || !face) return;
    tilt.style.transform = `perspective(800px) rotateX(${(-ny * MAX_TILT).toFixed(2)}deg) rotateY(${(nx * MAX_TILT).toFixed(2)}deg)`;
    tilt.style.setProperty('--fp-nx', nx.toFixed(3));
    face.style.setProperty('--fp-x', `${(50 + nx * 45).toFixed(1)}%`);
    face.style.setProperty('--fp-y', `${(50 + ny * 45).toFixed(1)}%`);
    face.style.setProperty('--fp-ray', `${(nx * 16 + ny * 8).toFixed(1)}deg`);
  };

  const reset = () => {
    setTracking(false);
    const tilt = tiltRef.current;
    const face = faceRef.current;
    if (tilt) {
      tilt.style.transform = '';
      tilt.style.removeProperty('--fp-nx');
    }
    if (face) {
      face.style.removeProperty('--fp-x');
      face.style.removeProperty('--fp-y');
      face.style.removeProperty('--fp-ray');
    }
  };

  // Phones: let the foil follow the device tilt while the pack is in focus.
  useEffect(() => {
    if (!interactive || !active || !gyroAvailable()) return;
    if (typeof window !== 'undefined' && !window.matchMedia?.('(pointer: coarse)').matches) return;
    let moved = false;
    const unsub = subscribeGyro((x, y) => {
      if (!moved && (Math.abs(x) > 0.05 || Math.abs(y) > 0.05)) {
        moved = true;
        setTracking(true);
      }
      if (moved) apply(x, y);
    });
    return () => {
      unsub();
      reset();
    };
  }, [interactive, active]);

  const onPointerMove = interactive && active
    ? (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === 'touch') return;
        const r = e.currentTarget.getBoundingClientRect();
        const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
        const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
        if (!tracking) setTracking(true);
        apply(Math.max(-1, Math.min(1, nx)), Math.max(-1, Math.min(1, ny)));
      }
    : undefined;

  const titleClass = label.length > 18 ? 'fp-title is-xlong' : label.length > 12 ? 'fp-title is-long' : 'fp-title';
  const isFree = price === 'FREE';
  const puff = puffFor(cardCount);

  return (
    <div
      ref={tiltRef}
      className={`fp-tilt${tracking ? ' is-tracking' : ''}${active ? '' : ' is-dim'}${fullArt ? ' is-fullart' : ''}${className ? ` ${className}` : ''}`}
      data-pack={category}
      style={{ '--fp-accent': accent, '--fp-puff': puff.toFixed(2), ...style } as CSSProperties}
      onPointerMove={onPointerMove}
      onPointerDown={interactive && active
        ? (e) => {
            // iOS only delivers tilt after a permission prompt raised from a tap
            if (e.pointerType === 'touch' && gyroNeedsPermission()) void requestGyroPermission();
          }
        : undefined}
      onPointerLeave={interactive ? (e) => { if (e.pointerType !== 'touch') reset(); } : undefined}
    >
      {puff > 0 && (
        <div className="fp-side">
          {/* Full-art wrappers carry their art around the edge */}
          {fullArt && coverUrl && <img src={coverUrl} alt="" draggable={false} />}
        </div>
      )}
      <div ref={faceRef} className={`foilpack${active && !tracking ? ' is-idle' : ''}`}>
        <div className="fp-metal" />
        {coverUrl && !fullArt && <img className="fp-metal-art" src={coverUrl} alt="" draggable={false} />}

        {fullArt && coverUrl ? (
          <>
            <img
              className="fp-fullart"
              src={coverUrl}
              alt=""
              draggable={false}
              onError={fallbackCoverUrl ? (e) => { (e.currentTarget as HTMLImageElement).src = fallbackCoverUrl; } : undefined}
            />
            <div className="fp-fullart-shade" />
          </>
        ) : (
          <div className="fp-window">
            {coverUrl && (
              <img
                src={coverUrl}
                alt=""
                draggable={false}
                onError={fallbackCoverUrl ? (e) => { (e.currentTarget as HTMLImageElement).src = fallbackCoverUrl; } : undefined}
              />
            )}
          </div>
        )}

        <div className="fp-holo" />
        {active && <div className="fp-glitter" />}
        <div className="fp-pillow" />
        {puff > 0 && <div className="fp-stuffed" />}
        <div className="fp-crinkle" />
        {!fullArt && <div className="fp-window-glass" />}
        <div className="fp-glare" />
        {active && <div className="fp-sweep" />}

        <div className="fp-seal fp-seal--top" />
        <div className="fp-seal fp-seal--bottom" />
        <div className="fp-tear" />
        <div className="fp-notch fp-notch--l" />
        <div className="fp-notch fp-notch--r" />
        <div className="fp-tear-label">TEAR ▸</div>
        <div className="fp-brand">{brand}</div>

        {!fullArt && <div className="fp-seal365"><b>365</b></div>}

        <div className={titleClass}>{label}</div>
        {tagline && <div className="fp-tagline"><span>{tagline}</span></div>}
        {footer && <div className="fp-foot">{footer}</div>}

        {!hideStickers && price && (
          <div className="fp-sticker fp-sticker--price">
            <small>{isFree ? 'Daily' : 'Price'}</small>
            <strong>{price}</strong>
          </div>
        )}
        {!hideStickers && (
          <div className="fp-sticker fp-sticker--count">
            <small>{cardCount === 1 ? 'Card' : 'Cards'}</small>
            <strong>{cardCount}</strong>
          </div>
        )}
      </div>
    </div>
  );
}
