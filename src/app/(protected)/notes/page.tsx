import { PersonalNotesCard } from '@/components/PersonalNotesCard';
import { listRecentPersonalNotes } from '@/lib/services/personalNotesService';
import {
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
import { getLocalDateParts } from '@/lib/time';

export const dynamic = 'force-dynamic';

export default async function NotesPage() {
  const user = await requireAuthenticatedUser();
  const [supabase, settings] = await Promise.all([
    getRequestSupabase(),
    getCurrentUserSettings(user.id),
  ]);

  const timeZone = settings?.timezone ?? 'Europe/Madrid';
  const todayDateStr = getLocalDateParts(new Date(), timeZone).dateStr;
  const personalNotesResult = await listRecentPersonalNotes(supabase, user.id, 30);

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <p className="text-[11px] font-bold tracking-wider text-[#2D6A4F] uppercase">
          Espacio privado · Solo tú puedes verlo
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">Bitácora privada</h1>
        <p className="mt-1 text-xs text-[#64748B]">
          Registra incidencias, acuerdos verbales, cambios de horario y apuntes personales en tu
          diario privado.
        </p>
      </div>

      <PersonalNotesCard
        userId={user.id}
        todayDateStr={todayDateStr}
        initialNotes={personalNotesResult.notes}
        schemaPending={personalNotesResult.schemaPending}
        tagSchemaPending={personalNotesResult.tagSchemaPending}
        loadError={personalNotesResult.error}
      />
    </section>
  );
}
