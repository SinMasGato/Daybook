import { expect, test } from '@playwright/test';

test.describe('PWA, autenticación y UI móvil', () => {
  test('/login valida recuperación de contraseña anti-enumeración', async ({
    page,
  }) => {
    await page.goto('/login');

    await expect(
      page.getByText(/El registro público está desactivado|Iniciar sesión/i).first(),
    ).toBeVisible();

    await page.route('**/auth/v1/recover*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });

    const forgotBtn = page.getByRole('button', { name: /Olvidaste tu contraseña/i });
    await forgotBtn.click();
    await page.getByLabel(/Correo/i).fill('usuario@ejemplo.com');
    await page.getByRole('button', { name: /Enviar enlace|Recuperar/i }).click();

    await expect(
      page.getByText(/Si el correo está registrado, recibirás un enlace para restablecer tu contraseña/i),
    ).toBeVisible();
  });

  test('/auth/update-password renderiza de forma segura sin bucle de redirección', async ({
    page,
  }) => {
    const response = await page.goto('/auth/update-password');
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/auth\/update-password/);
  });

  test('Service Worker cachea manifest e icono en modo offline', async ({ page, context }) => {
    await page.goto('/login');

    await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) throw new Error('No SW support');
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    const swReady = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return Boolean(navigator.serviceWorker.controller);
    });
    expect(swReady).toBe(true);

    await context.setOffline(true);
    try {
      const results = await page.evaluate(async () => {
        const [manifestRes, iconRes] = await Promise.all([
          fetch('/manifest.webmanifest'),
          fetch('/icons/icon-192.png'),
        ]);
        return {
          manifestStatus: manifestRes.status,
          iconStatus: iconRes.status,
        };
      });
      expect(results.manifestStatus).toBe(200);
      expect(results.iconStatus).toBe(200);
    } finally {
      await context.setOffline(false);
    }
  });

  test('endpoints protegidos extra rechazan peticiones sin sesión ni firma', async ({ request }) => {
    const aiRes = await request.post('/api/ai/parse-screenshot', {
      maxRedirects: 0,
      data: {},
    });
    expect([307, 401]).toContain(aiRes.status());

    const pushRes = await request.post('/api/push/subscribe', {
      maxRedirects: 0,
      data: {},
    });
    expect([307, 401]).toContain(pushRes.status());

    const squareStatusRes = await request.get('/api/integrations/square/status', {
      maxRedirects: 0,
    });
    expect([307, 401]).toContain(squareStatusRes.status());

    const webhookRes = await request.post('/api/webhooks/square', {
      maxRedirects: 0,
      data: {},
    });
    expect([401, 503]).toContain(webhookRes.status());
  });

  test('viewport móvil 390x844 sin scroll horizontal y con labels accesibles', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    for (const route of ['/login', '/privacy', '/terms']) {
      await page.goto(route);
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(hasOverflow, `Overflow horizontal detectado en ${route}`).toBe(false);
    }

    await page.goto('/login');
    await expect(page.getByLabel(/Correo|Email/i)).toBeVisible();
    await expect(page.getByLabel(/Contraseña/i)).toBeVisible();
  });
});

test('/offline responde 200 sin sesión y muestra vista de respaldo', async ({ page }) => {
  const res = await page.goto('/offline');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Reintentar conexión' })).toBeVisible();
});
