import { expect, test } from '@playwright/test';
import { navigateTo } from './nav';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mis-estudios-onboarding-seen', 'true');
  });
});

test('favoritos, detalle y privacidad en la biblioteca local', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'cronologia');

  const favorite = page.getByRole('button', { name: 'Favorito: Ecografía abdominal completa' });
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Deshacer cambio de favorito' }).click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'false');

  const row = page.locator('.study-row').filter({ hasText: 'Ecografía abdominal completa' });
  await expect(row.getByRole('button', { name: 'Comparar', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Editar', exact: true })).toHaveCount(0);
  await row.locator('time').click();
  const detail = page.getByRole('dialog', { name: 'Ecografía abdominal completa' });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Editar', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Ocultar contenido privado' }).click();
  await expect(page.getByRole('heading', { name: 'Contenido privado oculto' })).toBeVisible();
  await expect(favorite).toBeHidden();
  await page.getByRole('button', { name: 'Mostrar contenido' }).click();
  await expect(favorite).toBeVisible();
});

for (const width of [390, 320]) {
  test(`Biblioteca, Resumen y Laboratorio sin desborde a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await page.locator('#enter-demo').click();
    for (const view of ['cronologia', 'resumen', 'laboratorio']) {
      await navigateTo(page, view);
      await expect(page.locator('.shell-content')).toBeVisible();
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
    }
  });
}
