import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getLocalDateParts } from '@/lib/time';
import { MedsChecklist } from '@/components/MedsChecklist';

export const dynamic = 'force-dynamic';

export default async function MedsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const settingsResult = await supabase
    .from('user_settings')
    .select('timezone')
    .eq('user_id', user.id)
    .maybeSingle();

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const todayStr = getLocalDateParts(new Date(), timeZone).dateStr;

  const [medsResult, logsResult] = await Promise.all([
    supabase
      .from('medications')
      .select('id, user_id, name, dosage, schedule_times, notes, active, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('medication_logs')
      .select('id, user_id, medication_id, log_date, scheduled_time, taken, taken_at, created_at')
      .eq('user_id', user.id)
      .eq('log_date', todayStr),
  ]);

  return (
    <MedsChecklist
      userId={user.id}
      timeZone={timeZone}
      logDate={todayStr}
      medications={medsResult.data ?? []}
      initialLogs={logsResult.data ?? []}
    />
  );
}
