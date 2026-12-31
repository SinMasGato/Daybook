'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Trash2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { Database } from '@/types/database';
import {
  updateEmployee,
  type EmployeeRow,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { recordAuditEvent } from '@/lib/services/auditService';
import { calendarIdSchema, personalCalendarInputSchema } from '@/lib/validation/calendar';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Omit<Database['public']['Tables']['events']['Row'], 'created_at' | 'external_shift_id'> & {
  created_at?: string;
  external_shift_id?: string | null;
};

export interface CalendarManageModalsProps {
  userId: string;
  editingCalendar: CalendarRow | null;
  onCloseEdit: () => void;
  createOpen: boolean;
  initialCreateCategory: 'work' | 'other';
  onCloseCreate: () => void;
  events: EventRow[];
  employees: EmployeeRow[];
  organizations: OrganizationWithRole[];
}

interface EditCalendarModalProps {
  userId: string;
  calendar: CalendarRow;
  onClose: () => void;
  events: EventRow[];
  employees: EmployeeRow[];
  organizations: OrganizationWithRole[];
}

function EditCalendarModal({
  userId,
  calendar,
  onClose,
  events,
  employees,
  organizations,
}: EditCalendarModalProps) {
  const router = useRouter();
  const [calName, setCalName] = useState(calendar.name);
  const [calColor, setCalColor] = useState(calendar.color);
  const [calCategory, setCalCategory] = useState<'work' | 'other'>(
    calendar.category === 'work' ? 'work' : 'other',
  );
  const [savingCalendar, setSavingCalendar] = useState(false);
  const [confirmEmptyCal, setConfirmEmptyCal] = useState(false);
  const [emptyingCal, setEmptyingCal] = useState(false);
  const [confirmDeleteCal, setConfirmDeleteCal] = useState(false);
  const [deactivateLinkedEmployee, setDeactivateLinkedEmployee] = useState(true);
  const [deletingCalendar, setDeletingCalendar] = useState(false);
  const [calFeedback, setCalFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const editingCalendarEventCount = useMemo(
    () => events.filter((ev) => ev.calendar_id === calendar.id).length,
    [events, calendar.id],
  );
  const editingCalendarLinkedEmployee = useMemo(
    () =>
      employees.find(
        (e) =>
          e.legacy_calendar_id === calendar.id &&
          e.user_id === null &&
          e.is_active,
      ) ?? null,
    [employees, calendar.id],
  );

  async function handleSaveCalendar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const newName = calName.trim();
    if (!newName) return;
    const oldName = calendar.name;
    setSavingCalendar(true);
    setCalFeedback(null);
    try {
      const supabase = createClient();
      const updatePayload = calendar.organization_id
        ? { name: newName, color: calColor }
        : { name: newName, color: calColor, category: calCategory };
      const { error } = await supabase
        .from('calendars')
        .update(updatePayload)
        .eq('id', calendar.id);
      if (!error) {
        if (oldName && oldName !== newName) {
          const matchingEvents = events.filter(
            (ev) => ev.calendar_id === calendar.id && ev.title.includes(oldName),
          );
          await Promise.all(
            matchingEvents.map((ev) =>
              supabase
                .from('events')
                .update({ title: ev.title.replaceAll(oldName, newName) })
                .eq('id', ev.id),
            ),
          );
        }
        onClose();
        router.refresh();
      } else {
        setCalFeedback({ type: 'error', text: 'No se pudo guardar el calendario.' });
      }
    } finally {
      setSavingCalendar(false);
    }
  }

  async function handleEmptyCalendar() {
    setEmptyingCal(true);
    setCalFeedback(null);
    try {
      const supabase = createClient();
      let query = supabase.from('events').delete().eq('calendar_id', calendar.id);
      if (!calendar.organization_id) {
        query = query.eq('user_id', userId);
      }
      const { error } = await query;
      if (error) {
        setCalFeedback({
          type: 'error',
          text: 'No se pudieron borrar los eventos del calendario.',
        });
        return;
      }
      setConfirmEmptyCal(false);
      setCalFeedback({ type: 'success', text: 'Calendario vaciado correctamente.' });
      router.refresh();
    } catch {
      setCalFeedback({ type: 'error', text: 'Error de conexión al vaciar el calendario.' });
    } finally {
      setEmptyingCal(false);
    }
  }

  async function handleDeleteCalendar() {
    const parsedId = calendarIdSchema.safeParse(calendar.id);
    if (!parsedId.success) {
      setCalFeedback({
        type: 'error',
        text: parsedId.error.issues[0]?.message ?? 'Calendario no válido.',
      });
      return;
    }

    setDeletingCalendar(true);
    setCalFeedback(null);
    const linkedEmp = employees.find(
      (e) => e.legacy_calendar_id === calendar.id && e.user_id === null && e.is_active,
    );
    try {
      const supabase = createClient();
      let query = supabase.from('calendars').delete().eq('id', parsedId.data);
      if (!calendar.organization_id) {
        query = query.eq('user_id', userId);
      }
      const { data, error } = await query.select('id');

      if (!error && data && data.length > 0) {
        if (linkedEmp && deactivateLinkedEmployee) {
          await updateEmployee(supabase, linkedEmp.id, { isActive: false });
        }
        await recordAuditEvent(supabase, {
          organizationId: calendar.organization_id ?? null,
          actorId: userId,
          action: 'calendar_deleted',
          entityType: 'calendar',
          entityId: parsedId.data,
          metadata: { name: calendar.name },
        });
        setConfirmDeleteCal(false);
        onClose();
        router.refresh();
        return;
      }

      const isCoworkerGroup = Boolean(
        calendar.organization_id &&
          organizations.some(
            (org) => org.id === calendar.organization_id && org.mode === 'coworker_group',
          ),
      );

      if (!error && (!data || data.length === 0) && isCoworkerGroup) {
        const { error: evError } = await supabase
          .from('events')
          .delete()
          .eq('calendar_id', parsedId.data);
        if (evError) {
          setCalFeedback({
            type: 'error',
            text: 'No se pudieron eliminar los eventos del calendario.',
          });
          return;
        }

        const { data: softData, error: softError } = await supabase
          .from('calendars')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', parsedId.data)
          .select('id');

        if (!softError && softData && softData.length > 0) {
          if (linkedEmp && deactivateLinkedEmployee) {
            await updateEmployee(supabase, linkedEmp.id, { isActive: false });
          }
          await recordAuditEvent(supabase, {
            organizationId: calendar.organization_id ?? null,
            actorId: userId,
            action: 'calendar_deleted',
            entityType: 'calendar',
            entityId: parsedId.data,
            metadata: { name: calendar.name, fallback: 'soft_delete' },
          });
          setConfirmDeleteCal(false);
          onClose();
          router.refresh();
          return;
        }
      }

      setCalFeedback({
        type: 'error',
        text: 'No se pudo eliminar el calendario. Comprueba tus permisos o inténtalo de nuevo.',
      });
    } catch {
      setCalFeedback({ type: 'error', text: 'Error de conexión al eliminar el calendario.' });
    } finally {
      setDeletingCalendar(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface-card p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">Editar calendario</h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-ink-subtle hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={handleSaveCalendar} className="space-y-4">
          <div>
            <label htmlFor="edit-cal-name" className="mb-1 block text-xs font-semibold text-ink-subtle">
              Nombre
            </label>
            <input
              id="edit-cal-name"
              type="text"
              required
              value={calName}
              onChange={(e) => setCalName(e.target.value)}
              className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
            />
          </div>
          <div>
            <label htmlFor="edit-cal-color" className="mb-1 block text-xs font-semibold text-ink-subtle">
              Color
            </label>
            <div className="flex items-center gap-3">
              <input
                id="edit-cal-color"
                type="color"
                value={calColor}
                onChange={(e) => setCalColor(e.target.value)}
                className="h-11 w-14 cursor-pointer rounded-lg border border-border-subtle bg-surface-card p-1"
              />
              <span className="font-mono text-xs text-ink-subtle">{calColor}</span>
            </div>
          </div>
          {!calendar.organization_id ? (
            <div>
              <label htmlFor="edit-cal-category" className="mb-1 block text-xs font-semibold text-ink-subtle">
                Apartado / Tipo
              </label>
              <select
                id="edit-cal-category"
                value={calCategory}
                onChange={(e) => setCalCategory(e.target.value as 'work' | 'other')}
                className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
              >
                <option value="work">Trabajo</option>
                <option value="other">Personal</option>
              </select>
            </div>
          ) : null}
          {calFeedback ? (
            <div
              className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                calFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {calFeedback.text}
            </div>
          ) : null}
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            {!confirmEmptyCal ? (
              <button
                type="button"
                disabled={
                  emptyingCal ||
                  savingCalendar ||
                  deletingCalendar ||
                  editingCalendarEventCount === 0
                }
                onClick={() => {
                  setConfirmDeleteCal(false);
                  setConfirmEmptyCal(true);
                }}
                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-surface-card px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Vaciar eventos ({editingCalendarEventCount})
              </button>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-medium text-amber-950">
                  ¿Borrar los {editingCalendarEventCount} eventos de este calendario?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={emptyingCal}
                    onClick={handleEmptyCalendar}
                    className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {emptyingCal ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Confirmar vaciado
                  </button>
                  <button
                    type="button"
                    disabled={emptyingCal}
                    onClick={() => setConfirmEmptyCal(false)}
                    className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink-subtle"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
          {confirmDeleteCal ? (
            <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
              <p className="text-xs font-medium text-rose-950">
                ¿Eliminar definitivamente «{calendar.name}» y sus{' '}
                {editingCalendarEventCount} eventos?
              </p>
              {editingCalendarLinkedEmployee ? (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-rose-950 select-none">
                  <input
                    type="checkbox"
                    checked={deactivateLinkedEmployee}
                    onChange={(e) => setDeactivateLinkedEmployee(e.target.checked)}
                    className="h-4 w-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                  />
                  <span>
                    Dar de baja también la ficha de {editingCalendarLinkedEmployee.full_name} en el cuadrante
                  </span>
                </label>
              ) : null}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={deletingCalendar}
                  onClick={handleDeleteCalendar}
                  className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {deletingCalendar ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Confirmar eliminación
                </button>
                <button
                  type="button"
                  disabled={deletingCalendar}
                  onClick={() => setConfirmDeleteCal(false)}
                  className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink-subtle"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={savingCalendar || emptyingCal || deletingCalendar || confirmDeleteCal}
              onClick={() => {
                setConfirmEmptyCal(false);
                setConfirmDeleteCal(true);
              }}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Eliminar
            </button>
            <button
              type="submit"
              disabled={savingCalendar || emptyingCal || deletingCalendar || !calName.trim()}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0F172A] text-sm font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
            >
              {savingCalendar ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Guardar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface CreateCalendarModalProps {
  userId: string;
  initialCategory: 'work' | 'other';
  onClose: () => void;
}

function CreateCalendarModal({ userId, initialCategory, onClose }: CreateCalendarModalProps) {
  const router = useRouter();
  const [personalCalName, setPersonalCalName] = useState('');
  const [personalCalCategory, setPersonalCalCategory] = useState<'work' | 'other'>(initialCategory);
  const [personalCalColor, setPersonalCalColor] = useState(
    initialCategory === 'work' ? '#1E3A8A' : '#059669',
  );
  const [savingPersonalCal, setSavingPersonalCal] = useState(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface-card p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">
            {personalCalCategory === 'work'
              ? 'Nuevo calendario de trabajo'
              : 'Nuevo calendario personal'}
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const parsed = personalCalendarInputSchema.safeParse({
              name: personalCalName,
              color: personalCalColor,
              category: personalCalCategory,
            });
            if (!parsed.success) return;
            setSavingPersonalCal(true);
            try {
              const supabase = createClient();
              const { error } = await supabase.from('calendars').insert({
                user_id: userId,
                organization_id: null,
                name: parsed.data.name,
                color: parsed.data.color,
                category: parsed.data.category,
                is_visible: true,
              });
              if (!error) {
                setPersonalCalName('');
                onClose();
                router.refresh();
              }
            } finally {
              setSavingPersonalCal(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="personal-cal-category" className="mb-1 block text-xs font-semibold text-ink-subtle">
              Tipo
            </label>
            <select
              id="personal-cal-category"
              value={personalCalCategory}
              onChange={(e) => {
                const nextCat = e.target.value as 'work' | 'other';
                setPersonalCalCategory(nextCat);
                setPersonalCalColor(nextCat === 'work' ? '#1E3A8A' : '#059669');
              }}
              className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
            >
              <option value="work">Trabajo</option>
              <option value="other">Personal</option>
            </select>
          </div>
          <div>
            <label htmlFor="personal-cal-name" className="mb-1 block text-xs font-semibold text-ink-subtle">
              Nombre
            </label>
            <input
              id="personal-cal-name"
              type="text"
              required
              value={personalCalName}
              onChange={(e) => setPersonalCalName(e.target.value)}
              placeholder="Ej. Boxeo, Médico, Clases..."
              className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
            />
          </div>
          <div>
            <label htmlFor="personal-cal-color" className="mb-1 block text-xs font-semibold text-ink-subtle">
              Color
            </label>
            <div className="flex items-center gap-3">
              <input
                id="personal-cal-color"
                type="color"
                value={personalCalColor}
                onChange={(e) => setPersonalCalColor(e.target.value)}
                className="h-11 w-14 cursor-pointer rounded-lg border border-border-subtle bg-surface-card p-1"
              />
              <span className="font-mono text-xs text-slate-500">{personalCalColor}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 flex-1 rounded-lg border border-border-subtle bg-surface-card text-sm font-semibold text-slate-700 hover:bg-surface-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingPersonalCal || !personalCalName.trim()}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0F172A] text-sm font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
            >
              {savingPersonalCal ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Crear
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Agrupa los modales de edición/eliminación y creación de calendarios.
 */
export function CalendarManageModals({
  userId,
  editingCalendar,
  onCloseEdit,
  createOpen,
  initialCreateCategory,
  onCloseCreate,
  events,
  employees,
  organizations,
}: CalendarManageModalsProps) {
  return (
    <>
      {editingCalendar ? (
        <EditCalendarModal
          key={editingCalendar.id}
          userId={userId}
          calendar={editingCalendar}
          onClose={onCloseEdit}
          events={events}
          employees={employees}
          organizations={organizations}
        />
      ) : null}

      {createOpen ? (
        <CreateCalendarModal
          key={initialCreateCategory}
          userId={userId}
          initialCategory={initialCreateCategory}
          onClose={onCloseCreate}
        />
      ) : null}
    </>
  );
}
