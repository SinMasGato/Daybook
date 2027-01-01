import type { Metadata } from 'next';
import { PublicEmployeeScheduleView } from '@/components/schedule/PublicEmployeeScheduleView';

export const metadata: Metadata = {
  title: 'Mi cuadrante · Daybook',
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = 'force-dynamic';

interface ScheduleSharePageProps {
  searchParams?: Promise<{
    token?: string | string[];
  }>;
}

export default async function ScheduleSharePage({ searchParams }: ScheduleSharePageProps) {
  const resolved = await (searchParams ?? Promise.resolve<{ token?: string | string[] }>({}));
  const rawToken = Array.isArray(resolved.token) ? resolved.token[0] : resolved.token;
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';

  return <PublicEmployeeScheduleView token={token} />;
}
