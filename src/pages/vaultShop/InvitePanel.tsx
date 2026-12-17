import { useEffect, useState } from 'react';
import { Copy, Share2, UserPlus } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { getMyInvite, inviteUrl, CLAW_CREDITS_EVENT, type MyInvite } from '../../services/inviteService';
import { logAnalyticsEvent } from '../../services/telemetryService';

/** Invite a friend, both get a claw pull. */
export default function InvitePanel({ onMessage }: { onMessage: (text: string) => void }) {
  const user = useAuthStore(s => s.user);
  const signedIn = !!user && !user.is_anonymous;
  const [invite, setInvite] = useState<MyInvite | null>(null);
  const [loading, setLoading] = useState(false);
  const canShare = typeof navigator !== 'undefined' && !!navigator.share;

  useEffect(() => {
    if (!signedIn) { setInvite(null); return; }
    let live = true;
    setLoading(true);
    getMyInvite().then(res => {
      if (!live) return;
      setInvite(res);
      setLoading(false);
      if (res?.newPulls) {
        window.dispatchEvent(new Event(CLAW_CREDITS_EVENT));
        onMessage(`A friend cleared a song. ${res.newPulls} pull${res.newPulls === 1 ? '' : 's'} added!`);
      }
    });
    return () => { live = false; };
  }, [signedIn, user?.id, onMessage]);

  // Signed in but the link didn't load: leave the panel out rather than show a dead button.
  if (signedIn && !invite && !loading) return null;

  const url = invite ? inviteUrl(invite.code) : '';
  const copy = async () => {
    logAnalyticsEvent('invite_link_copy', {});
    try { await navigator.clipboard.writeText(url); onMessage('Invite link copied.'); }
    catch { onMessage('Couldn’t copy. Select the link instead.'); }
  };
  const share = async () => {
    logAnalyticsEvent('invite_link_share', {});
    try { await navigator.share({ title: 'PIM: th3v4ult', text: 'Play PIM with me. This link gets you a free claw pull.', url }); }
    catch { /* closed the share sheet */ }
  };

  return (
    <section className="claw-invite" aria-labelledby="claw-invite-h">
      <div>
        <h2 id="claw-invite-h"><UserPlus size={18} aria-hidden /> Invite a friend, you both get a pull</h2>
        <p className="claw-muted">
          They get one for joining with their email. You get one when they clear their first song,
          for up to {invite?.maxPaid ?? 10} friends.
        </p>
      </div>
      {!signedIn ? (
        <button type="button" className="claw-btn claw-btn-pink" onClick={() => useAuthStore.getState().setShowAuthModal(true)}>
          Sign in to get your link
        </button>
      ) : invite && (
        <>
          <div className="claw-code">
            <input className="claw-invite-link" readOnly value={url} aria-label="Your invite link" onFocus={e => e.target.select()} />
            <button type="button" className="claw-btn claw-btn-pink" onClick={copy}><Copy size={15} /> Copy</button>
            {canShare && <button type="button" className="claw-btn claw-btn-ghost" onClick={share}><Share2 size={15} /> Share</button>}
          </div>
          <p className="claw-muted" aria-live="polite"><b>{invite.joined}</b> joined · <b>{invite.paid}</b> of {invite.maxPaid} pulls earned</p>
        </>
      )}
    </section>
  );
}
