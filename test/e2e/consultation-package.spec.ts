import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { pdf } from './pdf-fixture';

const report = Buffer.from(
  pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
  ]),
  'base64'
);

const attachments = [
  ...Array.from({ length: 8 }, (_, index) => ({
    id: `orden-${index + 1}`,
    category: 'order',
    name:
      index === 0
        ? `OrdenFicticia${'SinSeparadores'.repeat(12)}.pdf`
        : `Orden ficticia de seguimiento interdisciplinario ${index + 1}.pdf`,
    mimeType: 'application/pdf',
  })),
  {
    id: 'receta-1',
    category: 'prescription',
    name: 'Receta ficticia.pdf',
    mimeType: 'application/pdf',
  },
];

function driveRecord(id: string, marker: string, mimeType: string, description: object) {
  return {
    id,
    version: '1',
    trashed: false,
    mimeType,
    appProperties: { misEstudios: marker },
    description: JSON.stringify(description),
  };
}

const appointment = driveRecord('turno-ficticio', 'turno-v1', 'application/zip', {
  date: '2026-08-20',
  time: '10:30',
  timeZone: 'UTC',
  professional: 'Profesional ficticio',
  status: 'completed',
  coverage: null,
  cost: null,
  attachments,
  studyIds: ['estudio-ficticio'],
});
const upcoming = driveRecord('turno-proximo', 'turno-v1', 'application/json', {
  date: '2099-08-20',
  time: '10:30',
  timeZone: 'UTC',
  professional: 'Profesional de prueba',
  status: 'scheduled',
  coverage: null,
  cost: null,
  studyIds: ['estudio-ficticio'],
});
const study = driveRecord('estudio-ficticio', 'estudio-v1', 'application/json', {
  title: 'Estudio ficticio con visor',
  date: '2026-08-19',
  types: ['Otro'],
  viewer: 'https://example.invalid/visor',
});
const consultationStudy = driveRecord(
  'estudio-consulta-ficticio',
  'estudio-v1',
  'application/json',
  {
    title: 'Estudio posterior ficticio con visor',
    date: '2026-08-25',
    types: ['Otro'],
    viewer: 'https://example.invalid/visor-consulta',
    sourceAppointmentId: 'turno-ficticio',
  }
);

async function mockArchive(page: Page, onMedia?: () => Promise<boolean>) {
  const zip = new JSZip();
  for (const item of attachments) {
    const folder = item.category === 'order' ? 'ordenes' : 'recetas';
    zip.file(`${folder}/${item.id}.pdf`, report);
  }
  const archive = await zip.generateAsync({ type: 'nodebuffer' });
  await page.route('**/*', async route => {
    const request = new URL(route.request().url());
    if (request.origin === 'http://localhost:4189') return route.continue();
    if (request.hostname === 'accounts.google.com') return route.fulfill({ body: '' });
    if (request.hostname !== 'www.googleapis.com') return route.abort();
    if (request.pathname === '/drive/v3/about') {
      return route.fulfill({ json: { user: { me: true, permissionId: 'cuenta-ficticia' } } });
    }
    if (request.pathname === '/drive/v3/files') {
      const query = request.searchParams.get('q') ?? '';
      const files = query.includes("'turno-v1'")
        ? [appointment, upcoming]
        : query.includes("'estudio-v1'")
          ? [study, consultationStudy]
          : [];
      return route.fulfill({ json: { files } });
    }
    if (request.pathname === '/drive/v3/files/turno-ficticio') {
      if (request.searchParams.get('alt') !== 'media') return route.fulfill({ json: appointment });
      if (onMedia && !(await onMedia())) return route.fulfill({ status: 503, body: '' });
      return route.fulfill({ contentType: 'application/zip', body: archive });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.addInitScript(() => {
    sessionStorage.setItem(
      'mis-estudios:drive-session:123-test.apps.googleusercontent.com',
      JSON.stringify({ accessToken: 'synthetic-token', expires: Date.now() + 3600000 })
    );
    localStorage.setItem('mis-estudios-onboarding-seen', 'true');
  });
}

test.use({ serviceWorkers: 'block' });

test('mantiene visibles el título y las acciones de Órdenes al recorrer el diálogo', async ({
  page,
  hasTouch,
  browserName,
}) => {
  await mockArchive(page);
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto('/#/turnos');
  await page.getByRole('button', { name: 'Consultas anteriores' }).click();
  const trigger = page
    .locator('.appointment-card')
    .filter({ hasText: 'Profesional ficticio' })
    .getByRole('button', { name: 'Documentos' });
  const dialog = page.getByRole('dialog', { name: 'Documentos' });
  await trigger.click();
  for (const name of [
    /^Estudios previos/,
    /^Estudios de la consulta/,
    /^Órdenes/,
    /^Recetas/,
    /^Cerrar$/,
  ]) {
    await expect(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
  await dialog.getByRole('button', { name: /^Estudios de la consulta/ }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Compartir estudios de la consulta' })
  ).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: 'Enlace al visor' })).toBeChecked();
  await dialog.getByRole('button', { name: /Volver/ }).click();
  const orders = dialog.getByRole('button', { name: /^Órdenes/ });
  if (hasTouch) await orders.tap();
  else await orders.press('Enter');
  const heading = dialog.getByRole('heading', { name: 'Compartir órdenes' });
  const prepare = dialog.getByRole('button', { name: 'Preparar para compartir' });
  const back = dialog.getByRole('button', { name: /Volver/ });
  const checkboxes = dialog.getByRole('checkbox');
  await expect(checkboxes).toHaveCount(8);
  for (const [width, height] of [
    [667, 375],
    [390, 844],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const item of [heading, back, prepare, dialog.getByRole('button', { name: 'Cerrar' })]) {
      await expect(item).toBeInViewport({ ratio: 1 });
    }
    expect(await dialog.evaluate(element => element.scrollWidth)).toBe(
      await dialog.evaluate(element => element.clientWidth)
    );
  }
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(heading).toBeFocused();
  if (browserName === 'chromium') {
    await page.keyboard.press('Tab');
    await expect(back).toBeFocused();
    await page.keyboard.press('Tab');
    for (const checkbox of await checkboxes.all()) {
      await expect(checkbox).toBeFocused();
      await page.keyboard.press('Tab');
    }
    await expect(dialog.getByRole('button', { name: 'Cerrar' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(checkboxes.last()).toBeFocused();
  } else if (hasTouch) {
    await checkboxes.last().tap();
    await expect(checkboxes.last()).not.toBeChecked();
  }
  await expect(prepare).toBeInViewport({ ratio: 1 });
  await back.click();
  await expect(dialog.getByRole('heading', { name: 'Compartir documentos' })).toBeFocused();
  await dialog.getByRole('button', { name: /^Recetas/ }).click();
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport();
});

test('prepara y descarga una orden ficticia después de reintentar', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(
    browserName !== 'chromium',
    'Verifica la descarga del ZIP y simula el menú nativo en Chromium'
  );
  let releaseMedia: () => void = () => {};
  const pausedMedia = new Promise<void>(resolve => {
    releaseMedia = resolve;
  });
  let first = true;
  await mockArchive(page, async () => {
    if (!first) return true;
    first = false;
    await pausedMedia;
    return false;
  });
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      canShare: { value: () => true },
      share: {
        value: async (data: ShareData) => {
          document.documentElement.dataset.sharedFile = data.files?.[0]?.name;
        },
      },
    });
  });
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto('/#/turnos');
  await page.getByRole('button', { name: 'Consultas anteriores' }).click();
  await page
    .locator('.appointment-card')
    .filter({ hasText: 'Profesional ficticio' })
    .getByRole('button', { name: 'Documentos' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Documentos' });
  await dialog.getByRole('button', { name: /^Órdenes/ }).click();
  const prepare = dialog.getByRole('button', { name: 'Preparar para compartir' });
  const zip = dialog.getByRole('button', { name: 'Descargar ZIP' });
  const checks = dialog.getByRole('checkbox');
  await expect(dialog.getByRole('status')).toHaveText('8 fuentes seleccionadas');
  for (const check of await checks.all()) await check.uncheck();
  await expect(dialog.getByRole('status')).toHaveText('0 fuentes seleccionadas');
  await expect(prepare).toBeDisabled();
  await expect(zip).toBeDisabled();
  await checks.last().check();
  await expect(dialog.getByRole('status')).toHaveText('1 fuente seleccionada');

  await prepare.click();
  await expect(dialog.getByRole('status')).toHaveText('Verificando los archivos para compartir…');
  await expect(prepare).toBeDisabled();
  releaseMedia();
  await expect(dialog.getByRole('alert')).toContainText('No se pudieron preparar los archivos');
  await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(checks.last()).toBeChecked();
  await prepare.click();
  const share = dialog.getByRole('button', { name: 'Compartir archivos' });
  await expect(share).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const name = `2026-08-20 - ${attachments[7]!.name}`;
  await share.click();
  await expect(page.locator('html')).toHaveAttribute('data-shared-file', name);

  const download = page.waitForEvent('download');
  await zip.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('consulta.zip');
  const path = testInfo.outputPath('consulta.zip');
  await file.saveAs(path);
  const contents = await JSZip.loadAsync(await readFile(path));
  expect(Object.keys(contents.files)).toEqual([name]);
  expect(await contents.file(name)?.async('nodebuffer')).toEqual(report);
});

test('abre Estudios previos desde el próximo turno de Resumen y ofrece categorías vacías', async ({
  page,
}) => {
  await mockArchive(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Documentos', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Documentos' });
  await expect(
    dialog.getByRole('button', { name: /^Estudios de la consulta.*Sin archivos/ })
  ).toBeDisabled();
  await expect(dialog.getByRole('button', { name: /^Órdenes.*Sin archivos/ })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: /^Recetas.*Sin archivos/ })).toBeDisabled();
  await dialog.getByRole('button', { name: /^Estudios previos/ }).click();
  await expect(dialog.getByRole('heading', { name: 'Compartir estudios previos' })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: 'Enlace al visor' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  await expect(trigger).toBeFocused();
});
