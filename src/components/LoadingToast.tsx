import { motion, AnimatePresence } from 'framer-motion';
import { useLoadingToast } from '../store/useLoadingToast';
import PimLoader from './PimLoader';

// ═══════════════════════════════════════════════════════════════
// Loading Toast — fixed bottom-center label that appears during
// async operations (DB calls, audio buffering, fusion, etc.)
// ═══════════════════════════════════════════════════════════════

export default function LoadingToast() {
  const message = useLoadingToast((s) => s.message);

  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key="loading-toast"
          className="fixed inset-x-0 bottom-[120px] z-[9999] mx-auto w-fit max-w-[calc(100vw-32px)] flex items-center gap-3 pl-3 pr-5 min-h-[48px] rounded-md"
          style={{ background: '#fff6dd', color: '#14041f', boxShadow: '4px 4px 0 #14041f', font: "700 16px/1.25 'Space Grotesk', system-ui, sans-serif" }}
          role="status"
          initial={{ y: 30, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 20, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 500, damping: 35 }}
        >
          <PimLoader size="chip" />
          {message}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
