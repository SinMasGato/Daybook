'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Sparkles, Check, Loader2, CalendarClock, StickyNote, ArrowRight } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatMinutesToHoursMinutes, getLocalDateParts } from '@/lib/time';
import type {
  OvertimeParsedItem,
  QuickCaptureNoteDraft,
  QuickCaptureResponse,
  QuickCaptureSwapHint,
} from '@/lib/ai/schemas';

export interface QuickCaptureBarProps {
  /** Callback opcional tras aplicar un borrador de horas extra o nota. */
  onApplied?: () => void;
  /** Título compacto opcional de la barra. */
  title?: string;
}

/**
 * Barra compacta de captura rápida por texto natural o dictado de voz.
 * Genera borradores con IA para revisión humana antes de guardar en Supabase.
 */
export function QuickCaptureBar({
  onApplied,
  title = 'Captura rápida con IA (texto o dictado)',
}: QuickCaptureBarProps) {
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<QuickCaptureResponse | null>(null);
  const [appliedKeys, setAppliedKeys] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  async function handleAnalyze() {
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setError('Escribe o dicta al menos 3 caracteres.');
      return;
    }

    setLoading(true);
    setError(null);
    setDrafts(null);
    setAppliedKeys({});

    try {
      const response = await fetch('/api/ai/quick-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: trimmed,
          referenceDate: getLocalDateParts(
            new Date(),
            Intl.DateTimeFormat().resolvedOptions().timeZone,
          ).dateStr,
        }),
      });

      const payload = (await response.json()) as {
        data?: QuickCaptureResponse;
        error?: string;
      };

      if (!response.ok || !payload.data) {
        setError(payload.error ?? 'No se pudo analizar el texto.');
        return;
      }

      setDrafts(payload.data);
    } catch {
      setError('Error de conexión al analizar la captura.');
    } finally {
      setLoading(false);
    }
  }

  async function applyOvertimeDraft(item: OvertimeParsedItem, index: number) {
    const key = `ot-${index}`;
    setSavingKey(key);
    setError(null);

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('Sesión no iniciada.');
        return;
      }

      const { error: insertError } = await supabase.from('overtime_entries').insert({
        user_id: user.id,
        entry_date: item.entryDate,
        entry_type: item.entryType,
        minutes: item.minutes,
        notes: item.notes ?? null,
      });

      if (insertError) {
        setError(insertError.message);
        return;
      }

      setAppliedKeys((prev) => ({ ...prev, [key]: true }));
      onApplied?.();
    } catch {
      setError('No se pudo guardar el borrador de horas extra.');
    } finally {
      setSavingKey(null);
    }
  }

  async function applyNoteDraft(note: QuickCaptureNoteDraft, index: number) {
    const key = `note-${index}`;
    setSavingKey(key);
    setError(null);

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('Sesión no iniciada.');
        return;
      }

      const { error: insertError } = await supabase.from('personal_notes').insert({
        user_id: user.id,
        title: note.title,
        content: note.content,
        category: note.category,
        is_pinned: false,
      });

      if (insertError) {
        setError(insertError.message);
        return;
      }

      setAppliedKeys((prev) => ({ ...prev, [key]: true }));
      onApplied?.();
    } catch {
      setError('No se pudo guardar el apunte privado.');
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <section
      aria-label="Captura rápida con IA"
      className="rounded-2xl border border-border-subtle bg-surface-card p-3.5 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink">
          <Sparkles className="h-4 w-4 text-brand-primary" aria-hidden="true" />
          <span>{title}</span>
        </div>
        <span className="text-[11px] text-ink-subtle">Revisión humana antes de guardar</span>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="send"
          rows={2}
          maxLength={800}
          placeholder="Ej: Hoy salí 45 minutos tarde, recuerda pedir cambio a Laura el viernes..."
          className="w-full resize-none rounded-xl border border-border-subtle bg-surface-muted px-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-brand-primary focus:outline-none"
        />
        <button
          type="button"
          onClick={handleAnalyze}
          disabled={loading || text.trim().length < 3}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white dark:text-slate-950 transition hover:opacity-90 disabled:opacity-50"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analizando...
            </>
          ) : (
            'Analizar'
          )}
        </button>
      </div>

      {error ? (
        <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {drafts ? (
        <div className="mt-3 space-y-2.5 border-t border-border-subtle pt-3">
          {drafts.warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              {drafts.warnings.join(' · ')}
            </div>
          ) : null}

          {drafts.overtimeDrafts.map((item, idx) => {
            const key = `ot-${idx}`;
            const applied = Boolean(appliedKeys[key]);
            return (
              <div
                key={key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-muted px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 text-ink">
                  <CalendarClock className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                  <span>
                    <strong>{item.entryDate}</strong> ·{' '}
                    {item.entryType === 'earned' ? 'Ganadas' : 'Disfrutadas'}{' '}
                    <strong>{formatMinutesToHoursMinutes(item.minutes)}</strong>
                    {item.notes ? ` — ${item.notes}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={applied || savingKey === key}
                  onClick={() => applyOvertimeDraft(item, idx)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1 font-semibold text-ink hover:border-brand-primary disabled:opacity-60"
                >
                  {applied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Guardado
                    </>
                  ) : (
                    'Aplicar borrador'
                  )}
                </button>
              </div>
            );
          })}

          {drafts.noteDrafts.map((note, idx) => {
            const key = `note-${idx}`;
            const applied = Boolean(appliedKeys[key]);
            return (
              <div
                key={key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-muted px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 text-ink">
                  <StickyNote className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span>
                    <strong>{note.title}</strong>: {note.content}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={applied || savingKey === key}
                  onClick={() => applyNoteDraft(note, idx)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1 font-semibold text-ink hover:border-brand-primary disabled:opacity-60"
                >
                  {applied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Guardado
                    </>
                  ) : (
                    'Guardar'
                  )}
                </button>
              </div>
            );
          })}

          {drafts.swapHints.map((hint: QuickCaptureSwapHint, idx: number) => (
            <div
              key={`swap-${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-muted px-3 py-2 text-xs"
            >
              <span className="text-ink">
                <strong>Cambio ({hint.targetDate})</strong>
                {hint.coworkerName ? ` con ${hint.coworkerName}` : ''}: {hint.summary}
              </span>
              <Link
                href="/calendar"
                className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1 font-semibold text-brand-primary hover:border-brand-primary"
              >
                Ir al calendario
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
