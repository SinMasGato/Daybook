'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LogOut } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export function MfaSignOutButton() {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <button
      type="button"
      disabled={signingOut}
      onClick={handleSignOut}
      className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-surface-card px-4 py-2.5 text-sm font-semibold text-stone-700 transition hover:bg-surface-muted disabled:opacity-50"
    >
      {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
      Cerrar sesión
    </button>
  );
}
