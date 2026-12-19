# Guerreando mi amor (Daybook)

**PWA *mobile-first* para iOS Safari** diseñada para centralizar turnos de trabajo, entrenamientos, bolsa de horas extras, control diario de medicación y digitalización de horarios/recetas mediante **IA multimodal**, con notificaciones **Web Push** nativas en iPhone.

---

## Problema y enfoque de producto

Las aplicaciones convencionales fragmentan la rutina diaria entre calendarios, notas de horas extras, alarmas de medicación y capturas de pantalla. **Daybook** unifica todo en una interfaz web instalable (*Progressive Web App*) pensada para reducir la carga cognitiva y el estrés diario:

- **Calendario unificado:** Vista semanal y mensual con filtros por calendario (`Trabajo`, `Boxeo`, etc.) y creación/edición rápida.
- **Importación multimodal con revisión humana (*Human-in-the-loop*):** Lectura de capturas de pantalla y fotos del móvil (incluyendo `HEIC/HEIF` de iOS con compresión automática en cliente) para horarios, medicación y horas extras mediante **Google Gemini**, validado estrictamente con **Zod** antes de permitir editar y confirmar.
- **Bolsa de horas extras:** Registro diario de horas ganadas y disfrutadas almacenadas en **minutos enteros** (evitando errores de coma flotante), saldo neto acumulado e historial editable con opción **Deshacer**.
- **Control diario de medicación:** Catálogo de pautas con múltiples tomas diarias, checklist reiniciable por fecha local, registro de hora real de toma y botón **Deshacer**.
- **Notificaciones Web Push en iPhone (iOS 16.4+):** Suscripción VAPID bajo gesto explícito del usuario en modo *standalone* y motor de recordatorios idempotente.

---

## Arquitectura del sistema

```mermaid
flowchart LR
  iPhone["iPhone PWA (Safari Standalone + SW)"] -->|Cookies HttpOnly + Middleware| Next["Next.js 15 App Router (Vercel)"]
  Next -->|SSR / Cliente RLS| Supa["Supabase (PostgreSQL + Auth + RLS)"]
  Next -->|Buffer en memoria sin disco| Gemini["Google Gemini API + Zod"]
  Cron["Cron externo (/api/cron/reminders)"] -->|Bearer CRON_SECRET| Next
  Next -->|Web Push VAPID| iPhone
```

---

## Decisiones de ingeniería y ciberseguridad

| Área | Implementación | Por qué |
| :--- | :--- | :--- |
| **Aislamiento de datos** | **Row Level Security (RLS)** en las 8 tablas con `(SELECT auth.uid()) = user_id` y validación **anti-IDOR** en claves foráneas (`events`, `medication_logs`, `overtime_entries`). | Garantiza en base de datos que ningún usuario pueda leer ni asociar registros ajenos. |
| **Autenticación estricta** | Validación con `supabase.auth.getUser()` en `middleware.ts` y *Server Components*; acceso Email + Password con registro público desactivado. | `getUser()` verifica firma y revocación en Auth; Email + Password evita que iOS *standalone* pierda la sesión al abrir *Magic Links* en Safari externo. |
| **Anti *Open Redirect*** | Sanitización estricta del parámetro `next` en `/login` (`sanitizeNextPath`). | Bloquea redirecciones externas (`//evil.com`, esquemas externos o caracteres de control). |
| **Privacidad y subida segura** | Validación de tamaño (5 MB), MIME y *magic bytes* (`JPEG`, `PNG`, `WEBP`, `HEIC/HEIF`); procesamiento exclusivo en memoria (`Buffer`). | Evita *spoofing* de archivos y garantiza que ninguna captura médica o laboral se almacene en disco o Storage. |
| **Cron idempotente y seguro** | Comparación en tiempo constante (`crypto.timingSafeEqual`) para `CRON_SECRET`, tabla `notification_logs` con clave `UNIQUE` y limpieza automática de suscripciones `404/410`. | Evita *timing attacks*, impide duplicar avisos aunque el cron se ejecute cada pocos minutos y purga tokens expirados. |
| **Cabeceras HTTP** | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`. | Reduce superficie de *clickjacking*, *MIME sniffing* y exposición de permisos. |

---

## Stack tecnológico

- **Framework:** Next.js 15 (App Router), React 19, TypeScript (`strict: true`)
- **Estilos e iconos:** Tailwind CSS v4, Lucide Icons
- **Base de datos y Auth:** Supabase (PostgreSQL + `@supabase/ssr` + RLS)
- **Validación:** Zod (formularios, API Routes y salidas estructuradas de IA)
- **IA Multimodal:** `@google/genai` (`gemini-2.5-flash` con *fallback* a `gemini-2.0-flash`)
- **Notificaciones:** Web Push API (`web-push` + Service Worker nativo)
- **Testing y CI:** Vitest, ESLint, GitHub Actions

---

## Estructura del proyecto

```text
├── public/
│   ├── manifest.webmanifest      # Configuración PWA (standalone, iconos iOS)
│   ├── sw.js                     # Service Worker (recepción Push y click a ruta)
│   └── icons/                    # Iconos PNG 180x180, 192x192 y 512x512
├── src/
│   ├── app/
│   │   ├── (protected)/          # Rutas privadas con guard getUser() y shell móvil
│   │   │   ├── page.tsx          # Vista "Hoy" (resumen diario y progreso)
│   │   │   ├── calendar/page.tsx # Calendario unificado con filtros
│   │   │   ├── overtime/page.tsx # Bolsa de horas extras e historial
│   │   │   ├── meds/page.tsx     # Checklist diario y catálogo de medicación
│   │   │   └── settings/page.tsx # Zona horaria y suscripción Web Push iOS
│   │   ├── api/
│   │   │   ├── ai/parse-screenshot/route.ts
│   │   │   ├── push/subscribe/route.ts
│   │   │   └── cron/reminders/route.ts
│   │   └── login/page.tsx
│   ├── components/               # UI modular (CalendarView, OvertimeLedger, MedsChecklist, ScreenshotImporter, SettingsView)
│   ├── lib/
│   │   ├── ai/schemas.ts         # Esquemas Zod para salidas de Gemini
│   │   ├── security/redirect.ts  # Sanitización de rutas de retorno
│   │   ├── supabase/             # Clientes browser, server y admin (lazy env)
│   │   ├── validation/           # Esquemas Zod de dominio
│   │   └── time.ts               # Utilidades de zona horaria y minutos
│   ├── __tests__/                # Suite unitaria con Vitest
│   └── middleware.ts             # Refresco de sesión y protección de rutas
└── supabase/migrations/
    └── 001_initial_schema.sql    # Esquema SQL, índices, RLS anti-IDOR y trigger inicial
```

---

## Puesta en marcha local

1. **Instalar dependencias:**
   ```bash
   npm install
   ```
2. **Configurar variables de entorno:**
   Copia `.env.example` a `.env.local` y completa las claves de Supabase, Gemini, VAPID (`npx web-push generate-vapid-keys`) y `CRON_SECRET`.
3. **Aplicar la migración SQL:**
   Ejecuta [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) en el *SQL Editor* de tu proyecto Supabase.
4. **Verificar calidad y ejecutar:**
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build
   npm run dev
   ```

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE).
