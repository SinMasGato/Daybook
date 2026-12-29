import { expect, test } from '@playwright/test';

test('GET /api/health responde 200 con estado ok', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { ok: boolean; service: string };
  expect(body.ok).toBe(true);
  expect(body.service).toBe('daybook');
});

test('manifest.webmanifest y sw.js están disponibles', async ({ request }) => {
  const manifestRes = await request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  const manifest = (await manifestRes.json()) as { name: string };
  expect(manifest.name).toBe('Daybook');

  const swRes = await request.get('/sw.js');
  expect(swRes.status()).toBe(200);
});

test('/login renderiza Daybook y los campos de acceso', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByText('Daybook').first()).toBeVisible();
  await expect(page.locator('input[type="email"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
});

test('páginas legales /privacy y /terms responden 200', async ({ page }) => {
  for (const route of ['/privacy', '/terms']) {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
  }
});

test('rutas protegidas redirigen a /login?next=... sin sesión', async ({ page }) => {
  for (const route of ['/calendar', '/overtime', '/team', '/settings', '/meds', '/notes']) {
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(route)}`));
  }
});

test('cabeceras HTTP de seguridad presentes en /login y /api/health', async ({ request }) => {
  for (const path of ['/login', '/api/health']) {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
  }
});

test('endpoints protegidos rechazan peticiones sin credenciales válidas', async ({ request }) => {
  const icsRes = await request.get('/api/calendar/ics?token=invalido');
  expect(icsRes.status()).toBe(401);

  // Sin sesión, proxy.ts redirige (307) a /login y la propia ruta devuelve 401.
  const diagRes = await request.post('/api/push/diagnostic', { maxRedirects: 0 });
  expect([401, 307]).toContain(diagRes.status());

  const testPushRes = await request.post('/api/push/test', { maxRedirects: 0 });
  expect([401, 307]).toContain(testPushRes.status());

  const cronRes = await request.get('/api/cron/reminders');
  expect([401, 503]).toContain(cronRes.status());
});
