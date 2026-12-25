'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Old bookmarks should land in a fresh chat without forwarding profile IDs.
export function RetiredPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/');
  }, [router]);
  return null;
}
