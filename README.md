# Daybook

**PWA *mobile-first* para iOS Safari y navegador** que unifica turnos de trabajo, horas extras, vacaciones y festivos, notas privadas, control diario de medicación y digitalización de horarios/recetas con **IA multimodal**, con soporte para uso **personal**, **grupo de compañeros** y **empresa (B2B)**.

---

## Modos de uso

Daybook se adapta a tres escenarios desde la misma base de código:

- **Personal:** Agenda propia, horas extras, vacaciones/festivos, notas privadas, medicación y recordatorios Web Push totalmente aislados por usuario.
- **Grupo de compañeros (`coworker_group`):** Comparte **únicamente** el calendario/cuadrante laboral y la comparación `Comparar con…` entre miembros del grupo. Horas extras, notas privadas, medicación y festivos siguen siendo 100 % privados por usuario.
- **Empresa / B2B (`company`):** Gestión multi-departamento con control de acceso por roles (**RBAC**: `owner`, `manager`, `employee`), fichaje de jornada, aprobaciones, auditoría y exportación de nómina.

---

## Funcionalidades actuales por área

### Panel diario (`/`)
- Vistas diferenciadas: `PersonalDashboardView` (con Hero **"Hoy / Turno en curso"**, resumen del ciclo de nómina y tema `Claro / Oscuro / Sistema` anti-FOUC con tokens `@theme inline` y tipografía `next/font` `Plus Jakarta Sans` + `JetBrains Mono` en `src/lib/theme.ts` y `ThemeSync.tsx`) y `CompanyDashboardView` (con agenda agrupada/acordeón y KPIs compactos optimizados para móvil).
- **Selector de organización activa multi-tenant:** cookie `HttpOnly` `daybook_active_org` con `setActiveOrganizationAction` anti-IDOR en `src/app/actions/organization.ts`.
- **Próximo turno** con cuenta atrás y detección de turno partido.
- **Fichaje rápido** (`TimeClockWidget`) para control de entrada y salida en modo empresa y `coworker_group` (`forcePersonalMode`), con pausas reales (`break_started_at`, `break_minutes_accumulated`), ajuste auditable de salidas olvidadas (`031_time_clock_breaks_and_adjustments.sql`) y cola offline `time_clock` con `clientTimestamp` (`p_recorded_at`).
- **Tomas rápidas en 1 clic** (`TodayMedQuickCard`) con confirmación y opción **Deshacer**.
- **Bitácora privada (`/notes`):** ruta dedicada para `PersonalNotesCard` independiente de `show_medications`, con búsqueda, etiquetas rápidas (`025_personal_notes_tags.sql`), soporte offline IndexedDB (`offlineMutationQueue.ts`), filtrado y exportación PDF privada con adherencia de medicación de los últimos 7 días.
- **Modo snapshot offline y ruta `/offline`:** `TodayOfflineBanner` + Service Worker (`public/sw.js`, `daybook-static-v3`) sin caché de HTML privado, vista pública `/offline` (`OfflineFallbackClient.tsx`) y limpieza de `localStorage` al cerrar sesión.

### Calendario y Cuadrante (`/calendar`)
- Ámbitos y filtros: `Todo`, `Solo Trabajo` y `Personal`.
- Vistas: `Cuadrante`, `Día`, `Semana` y `Mes`, con capas *sticky* optimizadas para no solapar el header.
- **Modo oscuro completo:** Adaptación integral a los tokens semánticos `@theme inline` (`0` ocurrencias de `bg-white` en `src/` sobre superficies).
- **Bajas y ausencias justificadas (`AbsencesCard.tsx`):** Registro privado de 1 día, medio día (`0.5`) o rangos hasta 60 días (`sick_leave` / `justified_absence`), ajuste de `effectiveContractMinutes`, exclusión de alertas `< 12h` y silenciado de Push laborales en días de baja, más sección PDF neutra opcional (`includeAbsencesSummary: false` por defecto, RGPD Art. 9).
- **Último editor en turnos compartidos:** Muestra `"Último cambio por <nombre> · fecha, HH:MM"` (`formatEventLastEditorLabel` en `CalendarEventModal.tsx`) y aviso de no escribir motivos médicos en calendarios compartidos.
- Filtro/desplegable de empleados sin cuadrante asignado, solicitudes de intercambio/cesión de turnos (`027_shift_swaps.sql`, `shiftSwapService.ts`) y alerta preventiva de descanso mínimo al aceptar intercambios (`evaluateSwapAcceptRestImpact` y `ShiftSwapRestConfirmModal`).
- Pausas no retribuidas / comida (`029_shift_template_breaks.sql`, `break_minutes`) en plantillas/turnos y cómputo neto (`computeNetShiftMinutes`).
- Comparador `Comparar con…` para contrastar turnos con compañeros del grupo.
- Botón `Copiar mi horario` para compartir la semana por WhatsApp (`weekShareText.ts`, sin datos personales identificables).
- `Duplicar semana anterior` con previsualización y conservación de hora local ante cambios de horario (DST) (`scheduleService.ts`).
- Repetición semanal simple en calendarios personales (`1..12` semanas en `CalendarEventModal`).
- Suscripción de calendario externo vía feed iCal (`/api/calendar/ics`, `ical.ts`).

### Horas Extras, Vacaciones y Festivos (`/overtime`)
- Workspace unificado: `OvertimeWorkspace`, `OvertimeLedger` (modularizado en `src/components/overtime/`), `OvertimeEntryModal` y panel unificado del ciclo de nómina (`PlannedVsActualPayrollCard.tsx`, `computePeriodPlannedVsActualPayroll`) con cola offline IndexedDB en `offlineMutationQueue.ts`.
- Preselección automática del turno de hoy y botones rápidos (`Salí ahora`, `+15m`, `+30m`, `+1h`), junto con solicitudes y anulaciones auditables.
- **Vacaciones y festivos** (`VacationHolidayCard`): saldo anual privado de vacaciones, soporte de medios días (`0.5`) y registro de festivos trabajados/compensados.
- **Exportación PDF** (`pdfReport.ts`): incluye las vacaciones y festivos como sección adicional independiente en el informe de horas extras, sin duplicar registros ni convertir festivos en horas extras, además de aviso Web Push en `payroll_cutoff_day` (`028_payroll_cutoff_notifications.sql`) y vista de revisión mensual `/overtime?cutoff=review` para verificar el periodo en lote y exportar PDF.

### Medicación (`/meds`)
- `MedsWorkspace` con subpestañas `Hoy`, `Catálogo` y `Bitácora`, junto con `MedsChecklist` con pautas por horas y días de la semana (`days_of_week`).
- Cola offline IndexedDB (`OfflineQueueSyncBanner.tsx`), medicación PRN y control de stock (`026_meds_stock_and_prn.sql`).
- Navegación por fecha local, registro de toma real con **Deshacer** y cálculo de adherencia.

### Equipo, Ajustes e Importación IA (`/team`, `/settings`)
- **Equipo (`/team`):** `TeamManagerView` con pestañas modulares (`StructureTab`, `ApprovalsTab`, `AccessAuditTab`), KPIs compactos en móvil, unificación de nombres en fichas y hojas rápidas de invitación y detalle de miembro.
- **Importación multimodal con revisión humana (`ScreenshotImporter`):** lectura de capturas (incluyendo `HEIC/HEIF` de iOS) con **Google Gemini** y validación estricta con **Zod** exclusivamente en memoria, sin escritura en disco.
- **Integración opcional con Square POS (`/settings`):** `SquareIntegrationCard` para conexión OAuth, estado, sincronización, webhooks (`/api/webhooks/square`) y cifrado de tokens.
- **Notificaciones Web Push (VAPID):** cron de recordatorios en 2 etapas para turnos, avisos de medicación y apuntes diarios (`/api/cron/reminders`), modo discreto sin detalles sensibles (`022_push_discrete_mode.sql`, `push_discrete_mode`), más utilidades de suscripción, diagnóstico y prueba (`/api/push/*`).
- **Atajos de iOS y deep links (`/settings`):** guía y URLs seguras para accesos rápidos directos en `/overtime?quick=now` y `/meds?focus=next`.
- **Calendario, plantillas y descanso:** plantillas y pintado mensual de turnos (`023_shift_templates.sql`, `shiftTemplateService.ts`, `shiftTemplates.ts`), *diff* visual de horarios en `ScreenshotImporter`, descanso configurable `11h/12h/14h` e indicador nocturno `(+1d)`.
- **Horas extras y nómina:** compensación en nómina, día de corte y tarifa privada (`024_overtime_compensation_and_payroll.sql`).
- **Medicación offline, PRN y alertas:** cola offline IndexedDB para medicación (`offlineMutationQueue.ts`, `OfflineQueueSyncBanner.tsx`), medicación PRN y control de stock (`026_meds_stock_and_prn.sql`) y alertas de toma coincidente con turno (`computeMedShiftOverlapAlerts`).
- **Validación CI de migraciones:** comprobación automática de orden e integridad de migraciones (`src/lib/validation/migrations.ts` y `src/__tests__/migrations-order.test.ts`).
- **Respaldo y cuenta (`/settings`):** exportación de copia de seguridad JSON y gestión de zona horaria, MFA y privacidad.

### Novedades de los Bloques 1, 2 y 3 (PRs #81–#88)
- **PR #81 (Panel en vivo y caducidad de horas extras):** indicador «En vivo» con barra de progreso en el panel de empresa, equivalencia en jornadas y alertas de caducidad en `/overtime`.
- **PR #82 (Espacio privado, tema nocturno y UX):** distintivo «Espacio privado · Solo tú» en `/meds` y `/notes`, opción «Solo mi espacio personal», tema nocturno automático (`night`, 22:00–07:00 anti-FOUC), `UndoToast` (5 s) y estados vacíos accionables.
- **PR #83 (Matriz semanal y exportación):** cobertura diaria M/N y progreso de contrato en la matriz semanal, exportación a PDF apaisado y PNG 2× nativo.
- **PR #84 (Parte mensual RDL 8/2019 y fichaje abierto):** parte mensual PDF de jornada (RDL 8/2019 con bloques de firma) y recordatorio push `#open_clock` para fichajes abiertos sin SQL adicional.
- **PR #85 (Gestos PWA y adherencia):** tira semanal y racha en `/meds`, navegación por swipe en `/calendar` y `PullToRefresh` en la PWA.
- **PR #86 (Festivos de España por CCAA):** precarga de festivos de España (nacionales + 17 CCAA + Ceuta y Melilla, con nota sobre festivos locales y traslados del BOE) y registro en 1 clic de `worked_holiday`.
- **PR #87 (Enlace y QR para empleados sin cuenta):** `034_employee_public_schedule_tokens.sql` con enlace y QR de solo lectura (`token_hash` SHA-256 hex, `GET /api/schedule/public`, `POST/DELETE /api/employees/[employeeId]/share-token`, `Cache-Control: no-store, private`, `X-Robots-Tag: noindex, nofollow`, dependencia `qrcode`).
- **PR #88 (Captura rápida IA y PDF en memoria):** captura rápida por texto o dictado con IA (`POST /api/ai/quick-capture`, `QuickCaptureBar` en `/overtime` con confirmación humana obligatoria) y soporte PDF en memoria en `POST /api/ai/parse-screenshot` (modo `document`, cabecera `%PDF-` hasta 5 MB, aviso RGPD Art. 9 y enrutado de eventos privados al calendario personal).

---

## Arquitectura del sistema

```mermaid
flowchart LR
  Client["Cliente PWA (Safari Standalone / Web + SW)"] -->|Cookies HttpOnly + CSP| Proxy["Next.js 16 (src/proxy.ts)"]
  Proxy --> App["Server Components (React.cache via requestContextService.ts)"]
  Proxy --> API["API Routes (/api/ai, /api/calendar, /api/cron, /api/health, /api/integrations/square, /api/webhooks/square, /api/push)"]
  App -->|SSR / RLS| Supa["Supabase (PostgreSQL + Auth + MFA aal2 + RLS)"]
  API -->|RLS / Admin| Supa
  API -->|Buffer en memoria sin disco| Gemini["Google Gemini + Zod v4"]
  Cron["Cron externo"] -->|Bearer CRON_SECRET| API
  API -->|Web Push VAPID| Client
```

---

## Seguridad y buenas prácticas

| Área | Implementación | Propósito |
| :--- | :--- | :--- |
| **RLS y MFA restrictivo** | Row Level Security estricta en base de datos + función `check_mfa_aal()` restrictiva (migraciones `007`, `017`, `018`, `021`). | Garantiza aislamiento por usuario/organización y exige nivel `aal2` cuando MFA está activo. |
| **Aislamiento `coworker_group`** | Visibilidad compartida limitada a calendario/cuadrante laboral (`014`). | Mantiene horas extras, notas, medicación y festivos privados por usuario. |
| **Privacidad RSC en `coworker_group`** | Enmascaramiento en servidor (`src/lib/security/coworkerPrivacy.ts`). | Oculta `email`/`phone` en `/team` y `notes` ajenas en `/calendar` y `/`, más limpieza de `sessionStorage` al cerrar sesión. |
| **CSP y cabeceras HTTP** | Política de seguridad de contenido y cabeceras en `src/proxy.ts` (`src/lib/security/csp.ts`). | Mitiga XSS, *clickjacking* y *MIME sniffing*. |
| **Anti *Open Redirect*** | Validación de rutas de retorno en `src/lib/security/redirect.ts`. | Bloquea redirecciones externas o esquemas no permitidos en login. |
| **Subidas en memoria** | Validación de tamaño, MIME y *magic bytes* antes de enviar el `Buffer` a Gemini. | Evita *spoofing* y que capturas laborales o médicas se guarden en disco o Storage. |
| **Consultas y errores** | *Explicit selects* sin `select('*')` y tolerancia controlada con `isMissingSchemaError`. | Minimiza exposición de columnas y permite despliegues graduales seguros. |
| **Cron y secretos** | Verificación de `CRON_SECRET` en tiempo constante (`timingSafeEqual`) y cifrado de tokens de Square (`src/lib/security/encryption.ts`). | Protege contra *timing attacks* y resguarda credenciales de terceros. |
| **Push, SSRF y Rate Limit** | Protección SSRF `isSafePushEndpoint` en `/api/cron/reminders`, `rate-limit.ts` (`checkInMemoryIpRateLimit` + `checkAdminUserRateLimit` en `/api/calendar/ics` y `check_rate_limit` en `/api/push/subscribe`) y `sanitizeRelativeUrl` en `public/sw.js`. | Previene SSRF, abuso de endpoints y redirecciones inseguras en notificaciones. |

---

## Stack tecnológico

- **Framework:** Next.js 16 (`^16.5.3`, App Router), React 19 (`^19.0.0`), TypeScript 5.8 (`^5.8.3`, `strict`)
- **Estilos e iconos:** Tailwind CSS v4 (`^4.1.7`), Lucide React (`^1.94.0`)
- **Base de datos y Auth:** Supabase (`@supabase/ssr ^0.12.7`, `@supabase/supabase-js ^2.49.8`)
- **Validación:** Zod v4 (`^4.6.7`)
- **IA Multimodal:** `@google/genai` (`^3.12.0`)
- **Informes PDF:** `jsPDF` (`^4.2.1`) + `jspdf-autotable` (`^5.0.9`)
- **Notificaciones:** `web-push` (`^4.0.0`)
- **Calidad y testing:** Vitest (`^5.1.2`, `npm test`), Playwright (`^1.66.1`, `npm run test:e2e`), ESLint 9 (`^9.27.0`)

---

## Estructura del proyecto

```text
├── docs/
│   └── RUNBOOK.md                    # Guía operativa y mantenimiento
├── e2e/
│   ├── smoke.spec.ts                 # Pruebas E2E de humo (Playwright)
│   └── pwa-and-auth-ui.spec.ts       # Pruebas E2E de PWA offline, auth y UI móvil
├── public/
│   ├── manifest.webmanifest          # Configuración PWA
│   ├── sw.js                         # Service Worker (Push y actualizaciones)
│   └── icons/                        # Iconos PNG 180x180, 192x192 y 512x512
├── src/
│   ├── app/
│   │   ├── (protected)/              # calendar/, meds/, overtime/, settings/, team/, page.tsx
│   │   ├── api/
│   │   │   ├── ai/                   # parse-screenshot, quick-capture
│   │   │   ├── calendar/ics/
│   │   │   ├── cron/reminders/
│   │   │   ├── employees/            # [employeeId]/share-token
│   │   │   ├── health/
│   │   │   ├── integrations/square/  # connect, callback, status, sync, disconnect
│   │   │   ├── push/                 # subscribe, diagnostic, test
│   │   │   ├── schedule/public/
│   │   │   └── webhooks/square/
│   │   ├── auth/update-password/
│   │   ├── login/, mfa-verify/, settings/mfa-setup/
│   │   └── privacy/, terms/
│   ├── components/
│   │   ├── auth/                     # LoginForm, MfaSetupCard, MfaVerifyForm, MfaSignOutButton
│   │   ├── calendar/                 # CalendarAgendaViews, CalendarEventModal, CalendarManageModals, CalendarMonthGrid
│   │   ├── dashboard/                # PersonalDashboardView, CompanyDashboardView
│   │   ├── importer/                 # ImporterPreviewLists, importerUtils
│   │   ├── layout/                   # ProtectedShell
│   │   ├── meds/                     # MedsWorkspace
│   │   ├── overtime/                 # OvertimeWorkspace, OvertimeEntryModal, VacationHolidayCard
│   │   ├── settings/                 # SettingsDataAndAccountSection
│   │   ├── team/                     # StructureTab, ApprovalsTab, AccessAuditTab, InviteQuickSheet, MemberDetailSheet, CenterSelectorSheet
│   │   ├── calendar/                 # CalendarDuplicateWeekModal, CalendarShiftTemplatesBar, ShiftSwapRestConfirmModal, ...
│   ├── lib/
│   │   ├── ai/                       # models, provider, schemas
│   │   ├── cron/                     # reminders
│   │   ├── export/                   # ical, pdfReport, weekShareText
│   │   ├── integrations/square/      # auth, client, config, squareService
│   │   ├── push/                     # diagnostic, vapid
│   │   ├── security/                 # csp, encryption, mfa, push-endpoint, rate-limit, recovery, redirect
│   │   ├── services/                 # requestContextService, scheduleService (barrel de schedule/{rosterResolution,restCompliance,matrixAndComparison,agendaAndPlanning}), shiftSwapService, shiftTemplateService, holidayBalanceService, overtimeService, personalNotesService, medicationAdherenceService, dashboardService, hrService, organizationService, payrollExportService, timeClockService, auditService
│   │   ├── supabase/                 # client, server, admin
│   │   └── validation/               # calendar, hr, medications, overtime, personalNotes, shiftSwaps, shiftTemplates, square, timeClock
│   ├── __tests__/                    # Suite unitaria con Vitest
│   └── proxy.ts                      # Middleware/proxy Next.js 16 (sesión, CSP, rutas)
└── supabase/migrations/
    ├── 001_initial_schema.sql
    ├── ...
    └── 034_employee_public_schedule_tokens.sql
```

### Migraciones de base de datos (`001` a `034`)

- `001_initial_schema.sql` — Esquema base, índices y RLS inicial.
- `002_organizations_and_roles.sql` — Organizaciones y roles.
- `003_rate_limits.sql` — Límite de peticiones.
- `004_org_invites_and_prefs.sql` — Invitaciones y preferencias de organización.
- `005_audit_and_soft_delete.sql` — Auditoría y borrado lógico.
- `006_rls_fk_hardening.sql` — Endurecimiento de RLS y claves foráneas.
- `007_mfa_restrictive_rls.sql` — Políticas RLS restrictivas para MFA (`check_mfa_aal()`).
- `008_ical_feed_and_overtime_snapshots.sql` — Feed iCal y snapshots de horas extras.
- `009_b2b_departments_employees.sql` — Departamentos y empleados B2B.
- `010_hr_rbac_invitations_audit.sql` — RBAC de RRHH, invitaciones y auditoría.
- `011_time_clock_and_overtime_voiding.sql` — Fichaje y anulación auditable de horas extras.
- `012_square_pos_integration.sql` — Integración con Square POS.
- `013_push_event_reminders.sql` — Recordatorios Web Push de eventos.
- `014_coworker_group_and_preferences.sql` — Modo `coworker_group` y preferencias.
- `015_shift_two_stage_reminders.sql` — Recordatorios de turno en 2 etapas.
- `016_immediate_calendar_delete.sql` — Borrado inmediato de calendario.
- `017_mfa_medications_hardening.sql` — Endurecimiento MFA en medicación.
- `018_personal_notes.sql` — Notas privadas con RLS y MFA.
- `019_personal_note_notifications.sql` — Notificaciones de notas privadas.
- `020_medication_days_of_week.sql` — Días de la semana (`days_of_week`) en pautas de medicación.
- `021_vacations_and_holidays.sql` — Vacaciones y festivos privados con RLS y MFA.
- `022_push_discrete_mode.sql` — Modo discreto en notificaciones Web Push (`push_discrete_mode`).
- `023_shift_templates.sql` — Plantillas de turnos para pintado rápido mensual.
- `024_overtime_compensation_and_payroll.sql` — Compensación en nómina, día de corte y tarifa privada.
- `025_personal_notes_tags.sql` — Etiquetas rápidas en notas privadas.
- `026_meds_stock_and_prn.sql` — Medicación PRN y control de stock.
- `027_shift_swaps.sql` — Solicitudes de intercambio y cesión de turnos entre empleados (`shift_swap_requests`, RPCs `respond_shift_swap` y `resolve_shift_swap_approval`, RLS y MFA).
- `028_payroll_cutoff_notifications.sql` — Notificación `'payroll_cutoff'` para cierre mensual de nómina.
- `029_shift_template_breaks.sql` — Pausa no retribuida `break_minutes` en `shift_templates` y `events`.
- `030_atomic_rate_limit.sql` — Rate limit atómico en PostgreSQL (`check_admin_rate_limit`, modo *fail-closed*).
- `031_time_clock_breaks_and_adjustments.sql` — Pausas reales (`break_started_at`, `break_minutes_accumulated`) y ajuste auditable de salidas olvidadas en `time_clock_entries`.
- `032_sick_leave_and_absences.sql` — Bajas médicas/laborales (`sick_leave`) y ausencias justificadas (`justified_absence`) privadas sobre `leave_and_holiday_entries` (`absence_hours`, `range_group_id`, RLS y MFA).
- `033_event_last_editor.sql` — Registro en servidor del último editor (`updated_at`, `updated_by`) en `public.events` mediante trigger anti-suplantación (`auth.uid()`).
- `034_employee_public_schedule_tokens.sql` — Tokens de enlace y QR de solo lectura para empleados sin cuenta (`token_hash` SHA-256 hex, RLS con `public.check_mfa_aal()`).

---

## Puesta en marcha y comandos

1. **Instalar dependencias:**
   ```bash
   npm install
   ```
2. **Configurar variables de entorno:**
   Copia `.env.example` a `.env.local` y completa las claves de Supabase, Gemini, VAPID (`npx web-push generate-vapid-keys`), `CRON_SECRET` y, si corresponde, el bloque opcional de **Square POS**. No subas secretos reales al repositorio.
3. **Aplicar migraciones SQL:**
   Ejecuta en orden las migraciones `001_initial_schema.sql` hasta `034_employee_public_schedule_tokens.sql` en tu proyecto Supabase. Para operación y despliegue, consulta [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
4. **Comandos principales:**
   ```bash
   npm run dev        # Servidor de desarrollo local
   npm run typecheck  # Verificación de tipos TypeScript
   npm run lint       # Análisis estático ESLint
   npm test           # Pruebas unitarias (Vitest)
   npm run test:e2e   # Pruebas E2E (Playwright)
   npm run build      # Compilación de producción
   ```

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE).
