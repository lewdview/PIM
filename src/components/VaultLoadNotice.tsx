import { useAuthStore } from '../store/useAuthStore';
import { useVaultStore } from '../store/useVaultStore';

/** Says that cards are still loading, or that they didn't load. Shows nothing once they're here. */
export default function VaultLoadNotice() {
  const user = useAuthStore((s) => s.user);
  const { hasLoadedData, isLoading, loadFailed, loadVaultData, collection } = useVaultStore();
  if (!user || (hasLoadedData && !loadFailed)) return null;
  if (loadFailed && !isLoading) {
    return (
      <div role="alert" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 16px', marginBottom: 16, background: '#fff', color: '#160825', fontSize: 15, lineHeight: 1.4 }}>
        <span style={{ flex: '1 1 220px' }}>Your cards didn’t load. They’re safe on your account.</span>
        <button type="button" onClick={() => void loadVaultData(true)} style={{ minHeight: 44, padding: '0 18px', background: '#160825', color: '#fff', fontWeight: 700 }}>Try again</button>
      </div>
    );
  }
  if (collection.length > 0) return null;
  return <p role="status" style={{ padding: '14px 0', fontSize: 15, color: '#fff' }}>Loading your cards…</p>;
}
