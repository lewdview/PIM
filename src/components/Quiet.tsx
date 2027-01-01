/**
 * Quiet.tsx: wraps one part of a page so that if it breaks, only that part goes. Nothing takes its place unless the
 * page gives a fallback, which it should for anything the player needs.
 */
import type { ReactNode } from 'react';
import { ErrorBoundary } from './ErrorBoundary';

export default function Quiet({ name, fallback = null, children }: { name: string; fallback?: ReactNode; children: ReactNode }) {
  return <ErrorBoundary sectionName={name} fallback={fallback}>{children}</ErrorBoundary>;
}
