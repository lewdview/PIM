import { useEffect, useState } from 'react';
import { Copy, Gift, Share2 } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { getMyGift, type MyGift } from '../../services/giftService';
import { getGen1Day } from '../../lib/gen1';
import { logAnalyticsEvent } from '../../services/telemetryService';

/** Send a friend a free pack, one a day. */
export default function GiftPanel({ onMessage }: { onMessage: (text: string) => void }) {
  const user = useAuthStore((s) => s.user);
  const signedIn = !!user && !user.is_anonymous;
  const [gift, setGift] = useState<MyGift | null>(null);
  const [failed, setFailed] = useState(false);
  const canShare = typeof navigator !== 'undefined' && !!navigator.share;
  const pack = getGen1Day() > 0 ? 'Gen 1 wax pack' : 'Gen 0 Foil Pack';

  useEffect(() => {
    if (!signedIn) { setGift(null); return; }
    let live = true;
    setFailed(false);
    getMyGift().then((g) => { if (live) { setGift(g); setFailed(!g); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [signedIn, user?.id]);

  const copy = async () => {
    logAnalyticsEvent('gift_link_copy', {});
    try { await navigator.clipboard.writeText(gift!.url); onMessage('Link copied. Send it to a friend.'); }
    catch { onMessage('Couldn’t copy. Select the link instead.'); }
  };
  const share = async () => {
    logAnalyticsEvent('gift_link_share', {});
    try { await navigator.share({ title: 'A free PIM pack', text: 'I sent you a free pack of cards from PIM. Each one is a song you can play.', url: gift!.url }); }
    catch { /* closed the share sheet */ }
  };

  return (
    <section className="claw-invite" aria-labelledby="gift-h">
      <div>
        <h2 id="gift-h"><Gift size={18} aria-hidden /> Send a friend a free pack</h2>
        <p className="claw-muted">You get one {pack} to give away every day. If your friend is new to PIM, you both get a claw pull too.</p>
      </div>
      {!signedIn ? (
        <button type="button" className="claw-btn claw-btn-pink" onClick={() => useAuthStore.getState().setShowAuthModal(true)}>Sign in to send a pack</button>
      ) : gift?.opened ? (
        <p className="claw-muted"><b>Today’s pack was opened.</b> You’ll have another one tomorrow.</p>
      ) : gift ? (
        <div className="claw-code">
          <input className="claw-invite-link" readOnly value={gift.url} aria-label="Today’s pack link" onFocus={(e) => e.target.select()} />
          <button type="button" className="claw-btn claw-btn-pink" onClick={copy}><Copy size={15} /> Copy</button>
          {canShare && <button type="button" className="claw-btn claw-btn-ghost" onClick={share}><Share2 size={15} /> Share</button>}
        </div>
      ) : failed ? <p className="claw-muted">Add an email to your account to send packs.</p> : null}
      {!!gift?.openedEver && <p className="claw-muted">Friends have opened <b>{gift.openedEver}</b> of your packs.</p>}
    </section>
  );
}
