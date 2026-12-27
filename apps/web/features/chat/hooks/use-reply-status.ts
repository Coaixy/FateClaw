'use client';
import { useRef, useEffect, useState } from 'react';
import type { ChatRunPhase } from '../utils/run-state';
import { clearBillingCache } from '@/features/billing/api';

export function useReplyStatus(session: string, phase: ChatRunPhase) {
  const previous = useRef({ session, phase });
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    const prior = previous.current;
    previous.current = { session, phase };
    if (
      prior.session !== session ||
      prior.phase === 'idle' ||
      phase === prior.phase ||
      (phase !== 'completed' && phase !== 'stopped' && phase !== 'failed')
    ) {
      setStopped(false);
      return;
    }
    clearBillingCache();
    setStopped(phase === 'stopped');
    if (phase !== 'stopped') return;
    const timer = window.setTimeout(() => setStopped(false), 2400);
    return () => window.clearTimeout(timer);
  }, [session, phase]);
  return stopped;
}
