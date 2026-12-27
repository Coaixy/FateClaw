'use client';

import { createContext, useContext } from 'react';
import type { AdminSession } from '@/lib/admin-api';

const AdminSessionContext = createContext<AdminSession | null>(null);

export function AdminSessionProvider({
  session,
  children,
}: {
  session: AdminSession;
  children: React.ReactNode;
}) {
  return (
    <AdminSessionContext value={session}>{children}</AdminSessionContext>
  );
}

export function useAdminSession(): AdminSession {
  const session = useContext(AdminSessionContext);
  if (!session) {
    throw new Error('useAdminSession must be used within AdminSessionProvider');
  }
  return session;
}
