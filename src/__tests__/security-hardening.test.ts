import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy } from '../lib/security/csp';
import { isSafePushEndpoint } from '../lib/security/push-endpoint';

describe('buildContentSecurityPolicy', () => {
  it('incluye únicamente el origen exacto de Supabase en connect-src sin comodines', () => {
    const csp = buildContentSecurityPolicy('https://pwvrobgcvuhmhqikdyea.supabase.co', false);

    expect(csp).toContain(
      "connect-src 'self' https://pwvrobgcvuhmhqikdyea.supabase.co wss://pwvrobgcvuhmhqikdyea.supabase.co",
    );
    expect(csp).not.toContain('*.supabase.co');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('añade unsafe-eval solo en desarrollo y restringe connect-src si la URL es inválida', () => {
    const csp = buildContentSecurityPolicy('not-a-valid-url', true);

    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("'unsafe-eval'");
  });
});

describe('isSafePushEndpoint', () => {
  it('acepta endpoints HTTPS públicos legítimos de notificaciones push', () => {
    expect(isSafePushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isSafePushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isSafePushEndpoint('https://updates.push.services.mozilla.com:443/wpush/v2/xyz')).toBe(
      true,
    );
  });

  it('bloquea HTTP, localhost, IPs privadas/metadatos, puertos no estándar y credenciales', () => {
    expect(isSafePushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isSafePushEndpoint('https://localhost/push')).toBe(false);
    expect(isSafePushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isSafePushEndpoint('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafePushEndpoint('https://192.168.1.10/push')).toBe(false);
    expect(isSafePushEndpoint('https://[::1]/push')).toBe(false);
    expect(isSafePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc')).toBe(false);
    expect(isSafePushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isSafePushEndpoint('https://service.internal/push')).toBe(false);
    expect(isSafePushEndpoint('https://printer.local/push')).toBe(false);
  });
});

describe('invariantes de seguridad en migraciones SQL 005, 006, 007 y 008', () => {
  const migration005 = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/005_audit_and_soft_delete.sql'),
    'utf8',
  );
  const migration006 = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/006_rls_fk_hardening.sql'),
    'utf8',
  );
  const migration007 = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/007_mfa_restrictive_rls.sql'),
    'utf8',
  );
  const migration008 = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/008_ical_feed_and_overtime_snapshots.sql'),
    'utf8',
  );

  it('mantiene audit_logs estrictamente inmutable (sin políticas UPDATE ni DELETE)', () => {
    expect(migration005).not.toMatch(/ON\s+public\.audit_logs\s+FOR\s+UPDATE/i);
    expect(migration005).not.toMatch(/ON\s+public\.audit_logs\s+FOR\s+DELETE/i);
    expect(migration006).not.toMatch(/ON\s+public\.audit_logs\s+FOR\s+UPDATE/i);
    expect(migration006).not.toMatch(/ON\s+public\.audit_logs\s+FOR\s+DELETE/i);
  });

  it('valida integridad multi-tenant de claves foráneas y membresía en migración 006', () => {
    expect(migration006).toContain('FROM public.calendars c');
    expect(migration006).toContain('c.id = events.calendar_id');
    expect(migration006).toContain('FROM public.events e');
    expect(migration006).toContain('e.id = overtime_entries.event_id');
    expect(migration006).toContain('public.is_org_member(organization_id)');
    expect(migration006).toContain('public.check_org_rate_limit');
  });

  it('impone políticas AS RESTRICTIVE mediante SECURITY DEFINER para exigir aal2 sin error 42501 en 007', () => {
    expect(migration007).toContain('CREATE OR REPLACE FUNCTION public.check_mfa_aal()');
    expect(migration007).toContain('SECURITY DEFINER');
    expect(migration007).toContain('SET search_path = public, auth');
    expect(migration007).toContain('GRANT EXECUTE ON FUNCTION public.check_mfa_aal() TO authenticated');
    expect(migration007).toContain('AS RESTRICTIVE');
    expect(migration007).toContain('FROM auth.mfa_factors');
    expect(migration007).toContain("array['aal2']");
    expect(migration007).toContain('USING (public.check_mfa_aal())');
    expect(migration007).toContain('WITH CHECK (public.check_mfa_aal())');
    expect(migration007).toContain('ON public.overtime_entries');
    expect(migration007).toContain('ON public.events');
    expect(migration007).toContain('ON public.calendars');
    expect(migration007).toContain('ON public.organizations');
    expect(migration007).toContain('ON public.memberships');
    expect(migration007).toContain('ON public.organization_invites');
    expect(migration007).toContain('ON public.audit_logs');
  });

  it('protege overtime_period_snapshots con RLS y MFA y añade ical_token y multiplier en 008', () => {
    expect(migration008).toContain('ADD COLUMN IF NOT EXISTS ical_token text UNIQUE');
    expect(migration008).toContain('ADD COLUMN IF NOT EXISTS multiplier numeric(4,2)');
    expect(migration008).toContain('CREATE TABLE IF NOT EXISTS public.overtime_period_snapshots');
    expect(migration008).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration008).toContain('USING (public.check_mfa_aal())');
  });

  it('mantiene invariantes RRHH, RBAC activo, FOR UPDATE, MFA y audit_logs inmutable en 010', () => {
    const migration010 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/010_hr_rbac_invitations_audit.sql'),
      'utf8',
    );

    expect(migration010).not.toMatch(/ON\s+public\.audit_logs\s+FOR\s+UPDATE/i);
    expect(migration010).not.toMatch(/ON\s+public\.audit_logs\s+FOR\s+DELETE/i);
    expect(migration010).toContain('CREATE OR REPLACE FUNCTION public.redeem_organization_invitation');
    expect(migration010).toContain('FOR UPDATE;');
    expect(migration010).toMatch(/is_org_member[\s\S]*?status\s*=\s*'active'/i);
    expect(migration010).toMatch(
      /CREATE POLICY "require_mfa_aal2"\s+ON public\.profiles\s+AS RESTRICTIVE/i,
    );
    expect(migration010).toMatch(
      /CREATE POLICY "require_mfa_aal2"\s+ON public\.organization_invitations\s+AS RESTRICTIVE/i,
    );
  });

  it('mantiene invariantes de fichaje único, MFA, FOR UPDATE y borrado lógico auditable en 011', () => {
    const migration011 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/011_time_clock_and_overtime_voiding.sql'),
      'utf8',
    );

    expect(migration011).toContain('uq_time_clock_one_open_per_user');
    expect(migration011).toContain('CREATE OR REPLACE FUNCTION public.void_overtime_entry');
    expect(migration011).toContain('CREATE OR REPLACE FUNCTION public.clock_in_shift');
    expect(migration011).toContain('CREATE OR REPLACE FUNCTION public.clock_out_shift');
    expect(migration011).toMatch(
      /overtime_update_personal_or_org[\s\S]*?USING\s*\([\s\S]*?voided_at IS NULL/i,
    );
    expect(migration011).toContain('FOR UPDATE;');

    const mfaChecks = migration011.match(/public\.check_mfa_aal\(\)/g) ?? [];
    expect(mfaChecks.length).toBeGreaterThanOrEqual(5);

    const grants = migration011.match(/GRANT EXECUTE ON FUNCTION .*? TO authenticated;/g) ?? [];
    expect(grants.length).toBe(3);

    expect(migration011).toMatch(
      /CREATE POLICY "require_mfa_aal2"\s+ON public\.time_clock_entries\s+AS RESTRICTIVE/i,
    );
  });

  it('mantiene invariantes de aislamiento, REVOKE ALL e idempotencia en 012 Square POS', () => {
    const migration012 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/012_square_pos_integration.sql'),
      'utf8',
    );

    expect(migration012).toContain('uq_org_integrations_provider_merchant');
    expect(migration012).toContain('uq_time_clock_external_id');
    expect(migration012).toContain(
      'REVOKE ALL ON public.organization_integrations FROM PUBLIC, anon, authenticated;',
    );
    expect(migration012).toContain(
      'REVOKE ALL ON public.square_webhook_events FROM PUBLIC, anon, authenticated;',
    );
    expect(migration012).toContain('time_clock_entries_actor_check');
    expect(migration012).toContain("CHECK (status IN ('clocked_in', 'clocked_out', 'adjusted', 'voided'))");
  });

  it('amplía notification_logs de forma idempotente en 013 para turnos y eventos personales', () => {
    const migration013 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/013_push_event_reminders.sql'),
      'utf8',
    );

    expect(migration013).toContain('DROP CONSTRAINT IF EXISTS notification_logs_notification_type_check;');
    expect(migration013).toContain(
      "CHECK (notification_type IN ('medication', 'overtime_check', 'shift_upcoming', 'personal_event'))",
    );
  });

  it('mantiene aislamiento estricto de horas/fichajes y cuadrante compartido sin recursión en 014', () => {
    const migration014 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/014_coworker_group_and_preferences.sql'),
      'utf8',
    );

    expect(migration014).toContain("CHECK (mode IN ('company', 'coworker_group'))");
    expect(migration014).toContain('ADD COLUMN IF NOT EXISTS roster_name text');
    expect(migration014).toContain('CREATE OR REPLACE FUNCTION public.is_coworker_group(org_id uuid)');
    expect(migration014).toContain('REVOKE ALL ON FUNCTION public.is_coworker_group(uuid) FROM PUBLIC;');
    expect(migration014).toContain('GRANT EXECUTE ON FUNCTION public.is_coworker_group(uuid) TO authenticated;');
    expect(migration014).toContain('DROP FUNCTION IF EXISTS public.create_organization(text, text);');
    expect(migration014).toMatch(/overtime_select_personal_or_org[\s\S]*?is_coworker_group\(organization_id\)[\s\S]*?auth\.uid\(\)\)\s*=\s*user_id/i);
    expect(migration014).toMatch(/time_clock_select_personal_or_org[\s\S]*?is_coworker_group\(organization_id\)[\s\S]*?auth\.uid\(\)\)\s*=\s*user_id/i);
    expect(migration014).toMatch(/void_overtime_entry[\s\S]*?is_coworker_group\(v_entry\.organization_id\)[\s\S]*?v_entry\.user_id\s*<>\s*v_uid/i);
  });

  it('amplía notification_logs y user_settings de forma idempotente en 015 para avisos en dos fases', () => {
    const migration015 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/015_shift_two_stage_reminders.sql'),
      'utf8',
    );

    expect(migration015).toContain('DROP CONSTRAINT IF EXISTS notification_logs_notification_type_check;');
    expect(migration015).toContain("'shift_upcoming_1h'");
    expect(migration015).toContain('ADD COLUMN IF NOT EXISTS shift_reminder_1h_enabled boolean NOT NULL DEFAULT true');
    expect(migration015).toContain('ADD COLUMN IF NOT EXISTS shift_reminder_30m_enabled boolean NOT NULL DEFAULT true');
  });
});

describe('migración 031: seguridad en RPCs de pausas y ajuste de fichajes', () => {
  it('incluye SECURITY DEFINER, search_path, check_mfa_aal(), FOR UPDATE y REVOKE FROM PUBLIC, anon', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '031_time_clock_breaks_and_adjustments.sql'),
      'utf8',
    );
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = public');
    expect(sql).toContain('public.check_mfa_aal()');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.start_time_clock_break(uuid) FROM PUBLIC, anon;');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.end_time_clock_break(uuid) FROM PUBLIC, anon;');
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.adjust_forgotten_time_clock_entry(uuid, timestamptz, text, integer) FROM PUBLIC, anon;',
    );
  });
});
