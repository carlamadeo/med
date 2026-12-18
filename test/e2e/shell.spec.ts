import { expect, test } from '@playwright/test';
import { navigateTo, openLibraryFilters } from './nav';
import { pdf, scannedPdf, textLabPdf } from './pdf-fixture';
import axe from 'axe-core';

const sessionKey = 'mis-estudios:drive-session:123-test.apps.googleusercontent.com';
const files = [
  {
    id: 'study-1',
    version: '1',
    modifiedTime: '2026-11-12T00:00:00Z',
    trashed: false,
    mimeType: 'application/pdf',
    appProperties: { misEstudios: 'estudio-v1' },
    description: JSON.stringify({
      title: 'Mamografía bilateral',
      specialty: 'Endocrinología',
      date: '2026-11-12',
      types: ['Mamografía'],
      doctor: 'Dra. Pérez',
      portal: 'Hospital Italiano',
      viewer: '',
      reportName: 'mamografia.pdf',
      hasPdf: true,
    }),
  },
  {
    id: 'study-2',
    version: '1',
    modifiedTime: '2026-11-03T00:00:00Z',
    trashed: false,
    mimeType: 'application/json',
    appProperties: { misEstudios: 'estudio-v1' },
    description: JSON.stringify({
      title: 'Resonancia de rodilla',
      specialty: 'ENDOCRINOLOGIA',
      date: '2026-11-03',
      types: ['Resonancia', 'Mamografía'],
      doctor: 'Dr. Gómez',
      portal: 'Clínica Santa María',
      viewer: 'https://example.com/visor',
      reportName: '',
      hasPdf: false,
    }),
  },
  {
    id: 'study-3',
    version: '1',
    modifiedTime: '2026-11-02T00:00:00Z',
    trashed: false,
    mimeType: 'image/jpeg',
    appProperties: { misEstudios: 'estudio-v1' },
    description: JSON.stringify({
      title: 'Orden de laboratorio',
      date: '2026-11-02',
      types: ['Laboratorio'],
      doctor: '',
      portal: 'Clínica Santa María',
      viewer: '',
      reportName: 'orden.jpg',
      hasPdf: false,
    }),
  },
];

test.beforeEach(async ({ page }) => {
  await page.route('https://accounts.google.com/**', route =>
    route.fulfill({
      body: '',
      contentType: 'text/javascript',
    })
  );
  await page.route('https://www.googleapis.com/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/drive/v3/about')
      return route.fulfill({
        json: {
          user: {
            me: true,
            permissionId: 'test-account',
          },
        },
      });
    if (url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q') ?? '';
      const result = q.includes('estudio-v1') ? files : [];
      return route.fulfill({ json: { files: result } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.route('**/types.json', route =>
    route.fulfill({ json: ['Mamografía', 'Resonancia', 'Laboratorio', 'Consulta'] })
  );
  await page.addInitScript(key => {
    if (!new URLSearchParams(location.search).has('sin-sesion')) {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          accessToken: 'synthetic-token',
          expires: Date.now() + 3600000,
        })
      );
    }
    localStorage.setItem('mis-estudios-onboarding-seen', 'true');
  }, sessionKey);
});

test('muestra la pantalla de acceso completa en un móvil de 320 píxeles', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/?sin-sesion');
  await expect(page.getByRole('heading', { name: 'Abrí tu archivo' })).toBeVisible();
  const demo = page.getByRole('button', { name: 'Probar en modo local (sin cuenta)' });
  await expect(demo).toBeVisible();
  expect(await demo.evaluate(button => button.scrollWidth - button.clientWidth)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});

test('abre en Resumen y navega por las secciones', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await expect(page.locator('.kpi-card')).toHaveCount(4);
  await expect(page.getByRole('heading', { name: 'Actividad de salud' })).toBeVisible();

  await navigateTo(page, 'portales');
  await expect(page.locator('#portals-title')).toHaveText('Portales e instituciones');

  await navigateTo(page, 'medicos');
  const doctors = page.getByRole('region', { name: 'Estudios por profesional' });
  await doctors.getByRole('searchbox', { name: 'Buscar profesionales' }).fill('perez');
  await expect(doctors.getByRole('heading', { level: 3 })).toHaveText(['Endocrinología']);
  await expect(doctors.getByRole('heading', { level: 4 })).toHaveText(['Dra. Pérez']);
  await doctors.getByRole('button', { name: 'Ver estudios de Dra. Pérez' }).click();
  await expect(page.locator('.library-table .study-title')).toHaveText(['Mamografía bilateral']);

  await navigateTo(page, 'operaciones');
  await expect(page.locator('#operations-title')).toHaveText('Operaciones');

  await navigateTo(page, 'episodios');
  await expect(page.locator('#episodes-title')).toHaveText('Episodios de salud');

  await navigateTo(page, 'turnos');
  await expect(page.locator('#appointments-title')).toHaveText('Turnos, consultas y recetas');
  await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
  await expect(page.locator('#events-title')).toHaveText('Consultas y recetas sin turno');
  await expect(page.locator('#nav-eventos')).toHaveCount(0);
});

test('abre los estudios desde las tarjetas y mantiene sus otras acciones accesibles', async ({
  page,
  hasTouch,
}) => {
  const entries = {
    'portal-v1': {
      name: 'Hospital Italiano',
      displayName: 'Hospital Italiano',
      url: 'https://example.com',
    },
    'medico-v1': { name: 'Dra. Pérez', specialty: 'Endocrinología' },
    'operacion-v1': { name: 'Operación de prueba', date: '2024-01-02' },
  };
  await page.route('https://www.googleapis.com/drive/v3/files?**', async route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const entry = Object.entries(entries).find(([marker]) => query.includes(marker));
    if (!entry) return route.fallback();
    const [marker, data] = entry;
    return route.fulfill({
      json: {
        files: [
          {
            id: marker,
            version: '1',
            trashed: false,
            mimeType: 'application/json',
            appProperties: { misEstudios: marker },
            description: JSON.stringify(data),
          },
        ],
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();

  const scenarios = [
    {
      view: 'portales',
      selector: '#portals-list .portal-card',
      name: 'Hospital Italiano',
      edit: 'Editar portal',
      remove: 'Eliminar portal',
    },
    {
      view: 'medicos',
      selector: '#doctors-list .portal-card',
      name: 'Dra. Pérez',
      edit: 'Editar médico',
      remove: 'Eliminar ficha de médico',
    },
    {
      view: 'operaciones',
      selector: '#operations-list .operation-card',
      name: 'Operación de prueba',
      edit: 'Editar operación',
      remove: 'Eliminar operación',
    },
  ];
  for (const scenario of scenarios) {
    await navigateTo(page, scenario.view);
    const card = page
      .locator(scenario.selector)
      .filter({ has: page.getByRole('heading', { name: scenario.name }) });

    const menu = card.locator('.directory-actions-trigger');
    await menu.click();
    const editButton = card.getByRole('button', { name: /^Editar/ });
    if (scenario.view !== 'operaciones') {
      const narrow = await page.evaluate(() => innerWidth <= 720);
      await expect(editButton).toHaveCSS('min-height', hasTouch || narrow ? '44px' : '36px');
      const footer = card.locator('.portal-card-actions');
      await expect(footer).toBeVisible();
    }
    await editButton.click();
    const edit = page.getByRole('dialog', { name: scenario.edit });
    await expect(edit).toBeVisible();
    await edit.getByRole('button', { name: 'Cancelar' }).click();
    await menu.click();
    await card.getByRole('button', { name: /^Eliminar/ }).click();
    const remove = page.getByRole('dialog', { name: scenario.remove });
    await expect(remove).toBeVisible();
    await remove.getByRole('button', { name: 'Cancelar' }).click();

    await card.click({ position: { x: 8, y: 8 } });
    if (scenario.view === 'medicos') {
      await expect(page.locator('.active-filter-pill')).toContainText(scenario.name);
      await openLibraryFilters(page);
      await expect(page.getByRole('combobox', { name: 'Filtrar por profesional' })).toHaveValue(
        scenario.name
      );
      await expect(page.getByRole('button', { name: 'Limpiar filtros' })).toBeVisible();
    } else {
      await expect(page.locator('.active-filter-pill')).toContainText(scenario.name);
    }
    if (scenario.view !== 'operaciones') {
      await expect(page.locator('.library-table .study-title')).toHaveText([
        'Mamografía bilateral',
      ]);
    }
  }

  await navigateTo(page, 'operaciones');
  await expect(page.locator('.operation-date').getByText('2024', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Vincular estudios', exact: true }).click();
  await expect(page.locator('#operation-detail-title')).toHaveText('Operación de prueba');
});

test('mantiene compactas y alineadas las tarjetas de operaciones y turnos en escritorio', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Comprueba la grilla de escritorio');
  const operation = { name: 'Cirugía de prueba', date: '2024-01-02' };
  const appointment = {
    professional: 'Dra. Pérez',
    date: '2024-03-01',
    time: '10:30',
    timeZone: 'America/Argentina/Buenos_Aires',
    status: 'scheduled',
    cost: null,
    coverage: null,
  };
  const entries = {
    'operacion-v1': [
      operation,
      {
        ...operation,
        name: 'Operación con notas',
        notes: 'Control y seguimiento. '.repeat(12),
      },
    ],
    'turno-v1': [
      appointment,
      {
        ...appointment,
        professional: 'Dr. Gómez',
        specialty: 'Neurología',
        location: 'Consultorio 8B',
        reason: 'Control anual',
        cost: 10230,
      },
    ],
  };
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const entry = Object.entries(entries).find(([marker]) => query.includes(marker));
    if (!entry) return route.fallback();
    const [marker, records] = entry;
    return route.fulfill({
      json: {
        files: records.map((record, index) => ({
          id: `${marker}-${index}`,
          version: '1',
          mimeType: 'application/json',
          appProperties: { misEstudios: marker },
          description: JSON.stringify(record),
        })),
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();

  for (const [view, cardSelector] of [
    ['operaciones', '.operation-card'],
    ['turnos', '.appointment-card'],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await navigateTo(page, view);
    const cards = page.locator(cardSelector);
    await expect(cards).toHaveCount(2);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const first = (await cards.first().boundingBox())!;
    const second = (await cards.last().boundingBox())!;
    expect(second.x).toBeGreaterThan(first.x);
    expect(second.y).toBeCloseTo(first.y);
    expect(second.width).toBeCloseTo(first.width);
    expect(second.height).not.toBeCloseTo(first.height);
    if (view === 'operaciones') {
      await cards.first().locator('.directory-actions-trigger').click();
      const compactActions = cards.first().locator('button:visible');
      await expect(compactActions).toHaveCount(5);
      for (const action of await compactActions.all()) {
        expect((await action.boundingBox())!.height).toBeLessThan(44);
      }
    }
    if (view === 'operaciones') {
      const firstTrigger = cards.first().locator('.directory-actions-trigger');
      const lastTrigger = cards.last().locator('.directory-actions-trigger');
      await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
      await expect(firstTrigger).toBeFocused();
      await firstTrigger.click();
      await lastTrigger.click();
      await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
      await expect(lastTrigger).toHaveAttribute('aria-expanded', 'true');
      const panel = cards.last().locator('.directory-actions-panel');
      const edit = panel.getByRole('button', { name: 'Editar' });
      const box = (await edit.boundingBox())!;
      expect(
        await page.evaluate(
          ({ x, y, width, height }) =>
            !!document
              .elementFromPoint(x + width / 2, y + height / 2)
              ?.closest('.directory-actions-panel'),
          box
        )
      ).toBe(true);
      await page.locator('#operations-title').click();
      await expect(lastTrigger).toHaveAttribute('aria-expanded', 'false');
      await lastTrigger.click();
      await page.keyboard.press('Escape');
      await expect(lastTrigger).toHaveAttribute('aria-expanded', 'false');
    }
    const actions =
      view === 'operaciones'
        ? cards.locator('.directory-actions-trigger')
        : cards.getByRole('button', { name: /^Ver turno de / });
    await expect(actions).toHaveCount(2);
    for (const [index, card] of [first, second].entries()) {
      const action = (await actions.nth(index).boundingBox())!;
      expect(action.y).toBeGreaterThanOrEqual(card.y);
      expect(action.y + action.height).toBeLessThanOrEqual(card.y + card.height);
    }
    await page.setViewportSize({ width: 1100, height: 900 });
    const grid = cards.first().locator('..');
    const lastCard = (await cards.last().boundingBox())!;
    const gridBox = (await grid.boundingBox())!;
    expect(lastCard.x + lastCard.width).toBeCloseTo(gridBox.x + gridBox.width);
  }
});

test('da espacio a la dirección al agregar y editar un médico', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'medicos');

  const directory = page.getByRole('region', { name: 'Estudios por profesional' });
  const name = 'Dra. Valeria Suárez';
  const street = 'Avenida del Parque 1234, piso 2, consultorio B';
  await directory.getByRole('button', { name: 'Agregar médico' }).first().click();
  const add = page.getByRole('dialog', { name: 'Agregar médico' });
  await add.getByRole('textbox', { name: 'Nombre' }).fill(name);
  await add.getByRole('button', { name: 'Agregar dirección' }).click();
  await add.getByRole('textbox', { name: 'Dirección 1' }).fill(street);
  await add.getByRole('button', { name: 'Guardar médico' }).click();

  await directory.getByLabel(`Más acciones de ${name}`).click();
  await directory.getByRole('button', { name: `Editar ${name}` }).click();
  const edit = page.getByRole('dialog', { name: 'Editar médico' });
  const address = edit.getByRole('textbox', { name: 'Dirección 1' });
  await expect(address).toHaveValue(street);
  const nameWidth = (await edit.getByRole('textbox', { name: 'Nombre' }).boundingBox())!.width;
  expect((await address.boundingBox())!.width).toBeGreaterThan(nameWidth * 0.85);
});

test('muestra las sugerencias de especialidad debajo del campo en el formulario de médicos', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 320 : 960, height: 460 });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'medicos');

  const directory = page.getByRole('region', { name: 'Estudios por profesional' });
  await directory.getByRole('button', { name: 'Agregar médico' }).first().click();
  const form = page.getByRole('dialog', { name: 'Agregar médico' });
  const specialty = form.getByRole('textbox', { name: 'Especialidad' });
  await specialty.click();

  const suggestions = form.getByRole('listbox', { name: 'Sugerencias de Especialidad' });
  const directions = form.getByRole('group', { name: 'Direcciones' });
  const inputBox = (await specialty.boundingBox())!;
  const listBox = (await suggestions.boundingBox())!;
  expect(listBox.y - (inputBox.y + inputBox.height)).toBeLessThan(12);
  expect(listBox.y + listBox.height).toBeLessThanOrEqual((await directions.boundingBox())!.y);
  await expect(
    suggestions.getByRole('button', { name: 'Cardiología', exact: true })
  ).toBeInViewport({ ratio: 1 });
  await suggestions.getByRole('button', { name: 'Urología', exact: true }).click();
  await expect(specialty).toHaveValue('Urología');
  await expect(suggestions).toBeHidden();
});

test('abre el menú móvil y navega a Resumen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.locator('#menuBtn').click();
  await expect(page.locator('#sidebar')).toBeVisible();
  const menu = page.getByRole('dialog', { name: 'Navegación principal' });
  const closeMenu = menu.getByRole('button', { name: 'Cerrar menú' });
  await expect(page.locator('.app-main')).toHaveAttribute('inert', '');
  await expect(closeMenu).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.locator('#menuBtn')).toBeFocused();
  await page.locator('#menuBtn').click();
  await expect(closeMenu).toBeFocused();
  await menu.getByRole('button', { name: 'Resumen' }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator('#resumen')).toBeVisible();
  await expect(page.locator('.kpi-card')).toHaveCount(4);
});

test('permite usar acciones rápidas y búsqueda global desde Resumen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Actividad de salud' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Estudios recientes' })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Agregados o actualizados recientemente' })
  ).toHaveCount(0);
  await expect(page.getByText('No hay turnos próximos.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Buscar en el archivo' })).toBeVisible();

  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: 'Buscar en el archivo' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Búsqueda global' })).toBeHidden();
  await expect(
    page
      .getByRole('group', { name: 'Acciones rápidas' })
      .getByRole('button', { name: 'Agregar estudio', exact: true })
  ).toBeEnabled();

  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'Agregar estudio' })).toBeVisible();
  await page.keyboard.press('Escape');

  await navigateTo(page, 'episodios');
  await page.getByRole('button', { name: 'Nuevo episodio', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Nuevo episodio' })).toBeVisible();
  await page.keyboard.press('Escape');

  await navigateTo(page, 'cronologia');
  await openLibraryFilters(page);
  await page.getByRole('combobox', { name: 'Filtrar por profesional' }).selectOption('Dr. Gómez');
  await expect(page.locator('.library-table .study-title')).toHaveText(['Resonancia de rodilla']);
  await page.getByRole('button', { name: 'Limpiar filtros' }).click();
  await expect(page.locator('.library-table .study-title')).toHaveCount(3);
});

test('prioriza el próximo turno y mantiene actividad visible en el resumen móvil', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const appointment = page.getByRole('region', { name: 'Próximo turno' });
  const counters = page.locator('.kpi-grid');
  const chart = page.getByRole('region', { name: 'Actividad de salud' });
  const top = async (locator: typeof appointment) => (await locator.boundingBox())!.y;
  await expect(appointment).toBeVisible();
  await expect(chart).toBeVisible();
  expect(await top(appointment)).toBeLessThan(await top(counters));
  expect(await top(counters)).toBeLessThan(await top(chart));
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await top(counters)).toBeLessThan(await top(appointment));
});

test('permite desplazarse solo de arriba abajo al agendar un turno en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'turnos');
  await page.getByRole('button', { name: 'Nuevo turno' }).click();

  const dialog = page.getByRole('dialog', { name: 'Agendar turno' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS('overflow-x', 'hidden');
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  const save = dialog.getByRole('button', { name: 'Guardar turno' });
  await expect(save).toBeInViewport({ ratio: 1 });
  const footer = dialog.locator('.dialog-actions');
  const dialogBottom = await dialog.evaluate(element => element.getBoundingClientRect().bottom);
  expect(
    dialogBottom - (await footer.evaluate(element => element.getBoundingClientRect().bottom))
  ).toBeLessThan(3);
  await dialog
    .getByRole('searchbox', { name: 'Buscar estudios para el turno' })
    .scrollIntoViewIfNeeded();
  expect(await dialog.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(save).toBeInViewport({ ratio: 1 });
});

test('unifica los controles comparables en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Nuevo estudio' }).click();
  const editor = page.getByRole('dialog', { name: 'Agregar estudio' });
  const date = editor.locator('input[type="date"]').first();
  const title = editor.getByRole('textbox', { name: 'Nombre del estudio' });
  await expect(date).toHaveCSS('height', '44px');
  await expect(date).toHaveCSS('appearance', 'none');
  await expect(title).toHaveCSS('border-radius', '10px');
  await expect(editor.getByRole('combobox', { name: 'Especialidad' })).toHaveCSS(
    'border-radius',
    '10px'
  );
  await editor.getByRole('button', { name: 'Cerrar', exact: true }).click();

  await navigateTo(page, 'turnos');
  await page.getByRole('button', { name: 'Nuevo turno' }).click();
  const appointment = page.getByRole('dialog', { name: 'Agendar turno' });
  for (const control of await appointment.locator('input[type="date"], input[type="time"]').all()) {
    await expect(control).toHaveCSS('height', '44px');
  }
  await appointment.getByRole('button', { name: 'Cancelar', exact: true }).click();

  await navigateTo(page, 'operaciones');
  await page.locator('.operation-actions').first().locator('.directory-actions-trigger').click();
  const edit = page.locator('.operation-actions').first().getByRole('button', { name: 'Editar' });
  await expect(edit).toHaveCSS('min-height', '44px');
  await expect(
    page.locator('.operation-actions').first().locator('.directory-actions-trigger')
  ).toHaveCSS('width', '44px');

  await navigateTo(page, 'portales');
  await page.getByRole('button', { name: 'Agregar portal' }).click();
  const portal = page.getByRole('dialog', { name: 'Agregar portal' });
  await expect(portal.locator('.dialog-actions')).toHaveCSS('position', 'sticky');
  await portal.getByRole('button', { name: 'Cancelar', exact: true }).click();

  await page.setViewportSize({ width: 640, height: 740 });
  await navigateTo(page, 'historia');
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  const year = page.getByRole('combobox', { name: 'Año' });
  await expect(year).toHaveCSS('font-size', '16px');
  await year.selectOption({ index: 1 });
  await expect(year).toHaveValue(/^\d{4}$/);
  await expect(year).toHaveAttribute('data-active', 'true');

  await navigateTo(page, 'preferences');
  const preferences = page.getByRole('dialog', { name: 'Preferencias' });
  for (const select of await preferences.locator('select').all()) {
    await expect(select).toHaveCSS('padding-inline-end', '36px');
  }
});

test('mantiene los campos y el guardado de la ficha médica dentro del ancho móvil', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'perfil');

  await page.getByRole('button', { name: 'Editar ficha médica' }).click();
  const form = page.locator('.health-profile-form');
  const birthDate = form.locator('input[name="birthDate"]');
  const fullName = form.getByLabel('Nombre completo');
  const bloodType = form.getByLabel('Grupo sanguíneo');
  const save = form.getByRole('button', { name: 'Guardar ficha médica' });
  await form.getByRole('button', { name: '+ Medicamento' }).click();
  await form.getByRole('button', { name: '+ Control preventivo' }).click();
  await expect(birthDate).toHaveCSS('appearance', 'none');

  for (const width of [320, 390, 402]) {
    await page.setViewportSize({ width, height: 844 });
    const nameBox = (await fullName.boundingBox())!;
    const bloodTypeBox = (await bloodType.boundingBox())!;
    expect.soft(bloodTypeBox.height).toBeCloseTo(nameBox.height, 0);
    for (const value of ['', '1988-08-15']) {
      await birthDate.fill(value);
      const dateBox = (await birthDate.boundingBox())!;
      expect.soft(dateBox.x).toBeCloseTo(nameBox.x, 0);
      expect.soft(dateBox.width).toBeCloseTo(nameBox.width, 0);
      expect.soft(dateBox.height).toBeCloseTo(nameBox.height, 0);
    }
    await expect(fullName).toHaveCSS('font-size', '16px');
    await expect(birthDate).toHaveCSS('font-size', '16px');
    const overflowing = await form.evaluate(element =>
      [
        element,
        ...element.querySelectorAll(
          'fieldset, .health-profile-grid, .medication-row, .preventive-row'
        ),
      ]
        .filter(box => box.scrollWidth > box.clientWidth + 1)
        .map(box => box.className || box.querySelector('legend')?.textContent)
    );
    expect.soft(overflowing).toEqual([]);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
  }
});

test('muestra todas las categorías de recuperación y fechas con el mismo formato', async ({
  page,
}) => {
  const deletedAt = new Date(Date.now() - 86400000);
  let profile = {
    id: 'profile-1',
    name: 'Ficha médica personal',
    version: '1',
    trashed: true,
    explicitlyTrashed: true,
    mimeType: 'application/json',
    appProperties: { misEstudios: 'perfil-v1' },
    description: JSON.stringify({ fullName: 'Ana de Prueba' }),
  };
  await page.route('https://www.googleapis.com/drive/v3/files/profile-1?**', route => {
    if (route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON()).toMatchObject({ trashed: false });
      profile = { ...profile, trashed: false, explicitlyTrashed: false, version: '2' };
    }
    return route.fulfill({ json: profile });
  });
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const trashed = query.includes('trashed = true');
    if (query.includes('perfil-v1'))
      return route.fulfill({ json: { files: trashed === profile.trashed ? [profile] : [] } });
    if (!trashed || !query.includes('estudio-v1')) return route.fallback();
    return route.fulfill({
      json: {
        files: [
          {
            ...files[0],
            trashed: true,
            appProperties: { misEstudios: 'estudio-v1', deletedAt: deletedAt.toISOString() },
          },
        ],
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Recuperar informe' }).click();
  const tabs = page.getByRole('tablist', { name: 'Tipos de elementos' });
  const record = page.getByRole('tabpanel').filter({ hasText: 'Mamografía bilateral' });
  const dates = await page.evaluate(value => {
    const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
    return [new Date(2026, 10, 12), new Date(value)].map(date =>
      date.toLocaleDateString('es-AR', options)
    );
  }, deletedAt.toISOString());
  await expect(record).toContainText(`Fecha: ${dates[0]} · Eliminado: ${dates[1]}`);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 700],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(await tabs.evaluate(element => element.scrollWidth)).toBe(
      await tabs.evaluate(element => element.clientWidth)
    );
    for (const tab of await tabs.getByRole('tab').all()) {
      await expect(tab).toBeInViewport({ ratio: 1 });
    }
  }
  await tabs.getByRole('tab', { name: /Estudios/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', { name: /Ficha médica/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await page.getByRole('tabpanel').getByRole('button', { name: 'Recuperar', exact: true }).click();
  await expect(tabs.getByRole('tab', { name: 'Ficha médica 0' })).toBeEnabled();
  await page
    .locator('#recovery')
    .getByRole('button', { name: 'Cerrar', exact: true })
    .last()
    .click();
  await navigateTo(page, 'perfil');
  await expect(page.getByText('Ana de Prueba', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Editar ficha médica' }).click();
  await expect(page.getByRole('textbox', { name: 'Nombre completo' })).toHaveValue('Ana de Prueba');
});

test('imprime el resumen clínico básico en una página', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'La exportación a PDF de Playwright requiere Chromium');
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'perfil');
  await page.getByRole('button', { name: 'Editar ficha médica' }).click();
  await page.getByRole('textbox', { name: 'Nombre completo' }).fill('Ana de Prueba');
  await page.getByRole('textbox', { name: /Alergias/ }).fill('Alergia de prueba');
  await page.getByRole('button', { name: 'Guardar ficha médica' }).click();
  await page.getByRole('button', { name: 'Imprimir resumen clínico' }).click();
  const summary = page.getByRole('dialog', { name: 'Resumen clínico para imprimir' });
  await expect(summary).toContainText('Ana de Prueba');
  await expect(summary).toContainText('Alergia de prueba');
  const pdf = await page.pdf({ format: 'A4' });
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
});

test('muestra los nombres completos en la barra superior compacta', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  for (const [view, label] of [
    ['cronologia', 'Biblioteca'],
    ['operaciones', 'Operaciones'],
    ['episodios', 'Episodios'],
    ['turnos', 'Turnos y consultas'],
    ['intake', 'Bandeja de entrada'],
  ] as const) {
    await navigateTo(page, view);
    const route = page.getByRole('navigation', { name: 'Ruta de navegación' });
    const current = route.locator('[aria-current="page"]');
    await expect(current).toHaveText(label);
    for (const width of [320, 360, 375, 390]) {
      await page.setViewportSize({ width, height: 700 });
      expect(
        await current.evaluate(element => {
          const text = document.createRange();
          text.selectNodeContents(element);
          const parent = element.parentElement!.getBoundingClientRect();
          return Array.from(text.getClientRects()).every(rect => rect.right <= parent.right + 1);
        })
      ).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.setViewportSize({ width: 320, height: 700 });
  }
});

test('agrupa la selección con el título y la búsqueda con los filtros', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#/cronologia');
  const search = page.getByRole('searchbox', { name: 'Buscar estudios' });
  const select = page.getByRole('button', { name: 'Seleccionar estudios' });
  const toggle = page.getByRole('button', { name: 'Filtros', exact: true });
  const filters = page.getByRole('search', { name: 'Filtrar estudios' });
  await expect(search).toBeVisible();
  await expect(select).toBeVisible();
  await expect(toggle).toBeVisible();
  await expect(filters).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  const searchBox = (await search.boundingBox())!;
  const selectionBox = (await select.boundingBox())!;
  const toggleBox = (await toggle.boundingBox())!;
  const headingBox = (await page
    .getByRole('heading', { name: 'Estudios guardados' })
    .boundingBox())!;
  expect(selectionBox.y).toBeLessThan(headingBox.y + headingBox.height);
  expect(headingBox.x + headingBox.width).toBeLessThan(selectionBox.x);
  expect(selectionBox.y + selectionBox.height).toBeLessThanOrEqual(searchBox.y);
  expect(toggleBox.y).toBe(searchBox.y);
  await toggle.click();
  await expect(filters).toBeVisible();
  await expect(filters.getByRole('combobox')).toHaveCount(4);
  await expect(page.getByRole('combobox', { name: 'Ordenar por' })).toHaveCount(0);
});

test('mantiene a la vista las acciones de operación y exportación en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'operaciones');
  await page.locator('.operations-head button').click();
  const operation = page.getByRole('dialog', { name: 'Agregar operación' });
  await expect(operation.getByRole('button', { name: 'Guardar operación' })).toBeInViewport({
    ratio: 1,
  });
  await expect(operation.getByRole('button', { name: 'Cancelar' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await navigateTo(page, 'export');
  const exportDialog = page.getByRole('dialog', { name: 'Exportar historia' });
  await expect(exportDialog.getByRole('button', { name: 'Exportar' })).toBeInViewport({ ratio: 1 });
  await expect(exportDialog.getByRole('button', { name: 'Cancelar' })).toBeInViewport({ ratio: 1 });
});

test('describe dónde se guardan los cambios en el menú del modo local', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/?sin-sesion');
  await page.getByRole('button', { name: 'Probar en modo local (sin cuenta)' }).click();
  await expect(page.getByRole('status', { name: 'Modo de prueba local' })).toBeVisible();
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Abrir menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Navegación principal' });
  await expect(menu.getByText('Los cambios quedan en esta sesión de prueba.')).toBeVisible();
  await expect(menu.getByText('Sin cuenta conectada')).toBeVisible();
  await expect(menu).toHaveCSS('scrollbar-width', 'none');
});

test('busca turnos en móvil con texto de 16 píxeles y conserva la escala al salir', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'turnos');

  const search = page.getByRole('searchbox', { name: 'Buscar turnos, consultas y recetas' });
  await search.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS('font-size', '16px');
  await search.fill('turno de prueba');
  await search.blur();
  await expect(search).not.toBeFocused();
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});

test('guarda un turno en móvil y muestra la ficha sin recortes', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/?sin-sesion');
  await page.getByRole('button', { name: 'Probar en modo local (sin cuenta)' }).click();
  await navigateTo(page, 'turnos');
  await page.getByRole('button', { name: 'Nuevo turno' }).click();

  const dialog = page.getByRole('dialog', { name: 'Agendar turno' });
  const professional = dialog.getByLabel('Profesional');
  const reason = dialog.getByLabel('Motivo de la consulta');
  const name = 'ProfesionalDePrueba'.repeat(5);
  const longReason = 'MotivoDePrueba'.repeat(10);
  await dialog.getByLabel('Fecha').fill('2024-03-01');
  await dialog.getByLabel('Hora', { exact: true }).fill('10:30');
  await professional.fill(name);
  await expect(professional).toHaveCSS('font-size', '16px');
  await reason.fill(longReason);
  await expect(reason).toHaveCSS('font-size', '16px');
  await dialog.getByRole('button', { name: 'Guardar turno' }).click();
  await expect(dialog).toBeHidden();

  const card = page.locator('.appointment-card').filter({ hasText: name });
  await expect(card).toContainText(longReason);
  const trigger = card.getByRole('button', { name: `Ver turno de ${name}` });
  if (hasTouch) await trigger.tap();
  else await trigger.click();
  const detail = page.getByRole('dialog', { name: 'Detalle del turno' });
  const detailClose = detail.getByRole('button', { name: 'Cerrar' });
  await expect(detail).toContainText(longReason);
  await expect(detailClose).toBeFocused();
  await expect(detailClose).toHaveCSS('outline-style', 'none');
  await expect
    .poll(() => detail.evaluate(element => element.scrollWidth - element.clientWidth))
    .toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  if (hasTouch) await page.touchscreen.tap(2, 2);
  else await page.mouse.click(2, 2);
  await expect(detail).toBeHidden();

  const cardOutline = () =>
    trigger.evaluate(element => getComputedStyle(element, '::after').outlineStyle);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveCSS('outline-style', 'none');
  expect(await cardOutline()).toBe('none');

  // Touching or clicking outside after closing must not reveal a restored focus ring.
  const sectionHeading = page.locator('#appointments-title');
  if (hasTouch) await sectionHeading.tap();
  else await sectionHeading.dispatchEvent('pointerdown');
  await expect(trigger).toHaveCSS('outline-style', 'none');
  expect(await cardOutline()).toBe('none');

  await trigger.press('Enter');
  await expect(detail).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveCSS('outline-style', 'none');
  expect(await cardOutline()).toBe('none');

  await page.keyboard.press('Tab');
  await trigger.focus();
  expect(await cardOutline()).toBe('solid');

  await trigger.press('Enter');
  await expect(detail).toBeVisible();
  await expect(detailClose).toBeFocused();
  await expect(detailClose).toHaveCSS('outline-style', 'solid');
  await expect(detailClose).toHaveCSS('outline-offset', '-3px');
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();

  if (hasTouch) {
    await trigger.press('Enter');
    await expect(detail).toBeVisible();
    await detail.getByRole('button', { name: 'Cerrar' }).tap();
    await expect(detail).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS('outline-style', 'none');
    expect(await cardOutline()).toBe('none');

    const main = page.getByRole('main');
    await page.keyboard.press('Tab');
    await main.focus();
    await expect(main).toHaveCSS('outline-style', 'none');
    // Open without moving focus so the native dialog restores it to main.
    await page
      .getByRole('button', { name: 'Nuevo turno' })
      .evaluate((button: HTMLButtonElement) => button.click());
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancelar' }).tap();
    await expect(dialog).toBeHidden();
    await expect(main).toBeFocused();
    await expect(main).toHaveCSS('outline-style', 'none');
  }
});

test('busca en la Biblioteca móvil y muestra la fecha y las acciones de acceso', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');

  const library = page.getByRole('region', { name: 'Biblioteca' });
  const table = library.getByRole('table');
  const rows = table.locator('tbody tr:not(.year-divider-row)');
  await expect(library.getByRole('searchbox', { name: 'Buscar estudios' })).toBeVisible();
  await expect(rows).toHaveCount(3);
  await expect(table.getByRole('columnheader', { name: 'Estado' })).toHaveCount(0);
  for (const [label, icon] of [
    ['Abrir informe de Mamografía bilateral', '#i-file'],
    ['Abrir visor de Resonancia de rodilla', '#i-image'],
    ['Abrir informe de Orden de laboratorio', '#i-file'],
  ]) {
    const link = table.getByRole('link', { name: new RegExp(`^${label}`) });
    await expect(link).toBeVisible();
    await expect(link).toHaveCSS('opacity', '1');
    await expect(link).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(link).toHaveText('');
    await expect(link.locator('svg')).toBeVisible();
    await expect(link.locator('use')).toHaveAttribute('href', icon!);
  }
  await expect(table.locator('time[datetime="2026-11-12"]')).toBeVisible();
  await expect(table.getByText('Dr. Gómez', { exact: false })).toBeVisible();
  expect(await table.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  await openLibraryFilters(page);
  await library.getByRole('combobox', { name: 'Filtrar por tipo de estudio' }).click();
  await library.getByRole('option', { name: /^Mamografía\b/ }).click();
  await library.getByRole('combobox', { name: 'Filtrar por tipo de estudio' }).click();
  await library.getByRole('option', { name: /^Resonancia\b/ }).click();
  const specialty = library.getByRole('combobox', { name: 'Filtrar por especialidad' });
  await specialty.selectOption('Endocrinología');
  await expect(rows).toHaveCount(2);
  await expect(specialty.locator('option')).toHaveCount(2);
  await expect(rows.last()).toContainText('Resonancia de rodilla');
  const clearButton = library.locator('.library-clear-filters');
  await expect(clearButton).toBeVisible();
  await clearButton.click();
  await expect(specialty).toHaveValue('');
  await expect(rows).toHaveCount(3);

  await expect(library.getByRole('combobox', { name: 'Filtrar por institución' })).toHaveCount(0);
  await library.getByRole('searchbox', { name: 'Buscar estudios' }).fill('sin coincidencias');
  await expect(library.getByText('No hay resultados')).toBeVisible();
  await library.locator('.library-clear-filters').click();
  await expect(rows).toHaveCount(3);
});

test('imprime todas las páginas del archivo adjunto desde Compartir', async ({
  page,
  browserName,
}) => {
  const stream = (content: string) =>
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  const attachment = Buffer.from(
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 6 0 R >>',
      stream('1 0 0 rg 0 0 595 842 re f'),
      stream('0 0 1 rg 0 0 842 595 re f'),
    ]),
    'base64'
  );
  await page.route('https://www.googleapis.com/drive/v3/files/study-1?**', route => {
    const url = new URL(route.request().url());
    return url.searchParams.get('alt') === 'media'
      ? route.fulfill({ body: attachment, contentType: 'application/pdf' })
      : route.fulfill({ json: files[0] });
  });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  const library = page.getByRole('region', { name: 'Biblioteca' });
  const share = library.getByRole('button', { name: 'Compartir Mamografía bilateral' });
  await share.focus();
  await page.keyboard.press('Enter');
  const shareDialog = page.getByRole('dialog', { name: 'Compartir estudio' });
  await shareDialog.getByRole('button', { name: 'Imprimir archivo' }).click();
  const preview = page.getByRole('dialog', { name: 'Preparar impresión' });
  await expect(shareDialog).toBeHidden();
  await expect(preview.getByRole('img', { name: 'Página 1 del archivo adjunto' })).toBeVisible();
  await expect(preview.getByRole('img', { name: 'Página 2 del archivo adjunto' })).toBeVisible();
  await expect(preview.getByRole('radio')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Imprimir', exact: true })).toBeEnabled();

  await page.emulateMedia({ media: 'print' });
  const output = page.locator('.study-print-output');
  await expect(output.locator('img')).toHaveCount(2);
  await expect(output.locator('img').first()).toBeVisible();
  await expect(preview).toBeHidden();
  if (browserName === 'chromium') {
    const printed = await page.pdf({ format: 'A4' });
    const pages = await page.evaluate(async encoded => {
      const path = '/vendor/pdf/pdf.min.mjs';
      const { getDocument, GlobalWorkerOptions, OPS } = await import(path);
      GlobalWorkerOptions.workerSrc = '/vendor/pdf/pdf.worker.min.mjs';
      const loading = getDocument({
        data: Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0)),
      });
      try {
        const document = await loading.promise;
        return await Promise.all(
          Array.from({ length: document.numPages }, async (_, index) => {
            const page = await document.getPage(index + 1);
            const { fnArray } = await page.getOperatorList();
            return fnArray.includes(OPS.paintImageXObject);
          })
        );
      } finally {
        await loading.destroy();
      }
    }, printed.toString('base64'));
    expect(pages).toEqual([true, true]);
  }
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute('data-print-invoked', 'true');
  });
  await preview.getByRole('button', { name: 'Imprimir', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-print-invoked', 'true');
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(share).toBeFocused();
  await expect(
    library.getByRole('link', { name: /Abrir informe de Mamografía bilateral/ })
  ).toHaveAttribute('data-printed', 'false');
});

test('previsualiza una imagen y distingue un adjunto que no se puede cargar', async ({ page }) => {
  await page.goto('/');
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 30;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'blue';
    context.fillRect(0, 0, 30, 30);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  let unavailable = false;
  await page.route('https://www.googleapis.com/drive/v3/files/study-3?**', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('alt') !== 'media') return route.fulfill({ json: files[2] });
    return unavailable
      ? route.fulfill({ status: 404 })
      : route.fulfill({ body: Buffer.from(jpeg, 'base64'), contentType: 'image/jpeg' });
  });
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  const row = page.getByRole('row').filter({ hasText: 'Orden de laboratorio' });
  const startPrint = async () => {
    await row.getByRole('button', { name: 'Compartir Orden de laboratorio' }).click();
    await page
      .getByRole('dialog', { name: 'Compartir estudio' })
      .getByRole('button', { name: 'Imprimir archivo' })
      .click();
  };
  await startPrint();
  const preview = page.getByRole('dialog', { name: 'Preparar impresión' });
  const image = preview.getByRole('img', { name: 'Página 1 del archivo adjunto' });
  await expect(image).toHaveJSProperty('naturalWidth', 30);
  const blobUrl = await image.getAttribute('src');
  await preview.getByRole('button', { name: 'Cerrar' }).click();
  await expect(preview).toBeHidden();
  expect(blobUrl).toMatch(/^blob:/);
  await expect
    .poll(() =>
      page.evaluate(
        url =>
          fetch(url!).then(
            () => false,
            () => true
          ),
        blobUrl
      )
    )
    .toBe(true);

  unavailable = true;
  await startPrint();
  await expect(preview.getByRole('alert')).toContainText('No se pudo preparar el archivo adjunto');
  await expect(preview.getByRole('button', { name: 'Imprimir', exact: true })).toBeDisabled();
  await expect(preview.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.study-print-output')).toBeAttached();
  await expect(page.getByRole('region', { name: 'Biblioteca' })).toBeHidden();
});

test('revisa estudios relacionados con teclado y conserva el tema', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  const library = page.getByRole('region', { name: 'Biblioteca' });
  const detail = library.getByRole('button', { name: 'Ver detalle de Mamografía bilateral' });
  await detail.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: 'Mamografía bilateral' })
    .getByRole('button', { name: 'Editar' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Editar estudio' });
  await expect(editor).toBeVisible();
  await expect(editor.locator('#current-report-name')).toHaveText(
    '2026-11-12 Mamografía bilateral.pdf'
  );
  await expect(editor.getByRole('combobox', { name: 'Especialidad' })).toContainText(
    'Endocrinología'
  );
  await expect(editor.getByRole('region', { name: 'Estudios relacionados' })).toContainText(
    'Resonancia de rodilla'
  );
  await expect(editor.getByText('Otros estudios de Mamografía')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(detail).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const toggle = page.getByRole('button', { name: /Cambiar a modo/ });
  const before = await page.locator('html').getAttribute('data-theme');
  await toggle.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', before!);
  await expect(library.getByText('Mamografía bilateral').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
});

test('muestra todos los iconos del estudio en un ancho de 320 píxeles', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const study = files[0]!;
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const description = JSON.stringify({
      ...JSON.parse(study.description),
      viewer: 'https://example.com/visor',
    });
    return query.includes('estudio-v1')
      ? route.fulfill({ json: { files: [{ ...study, description }] } })
      : route.fallback();
  });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  const library = page.getByRole('region', { name: 'Biblioteca' });
  await expect(library.locator('#library-title')).toBeVisible();
  const row = library.getByRole('row').filter({ hasText: 'Mamografía bilateral' });
  const actions = [
    row.getByRole('link', { name: /^Abrir informe de Mamografía bilateral/ }),
    row.getByRole('link', { name: /^Abrir visor de Mamografía bilateral/ }),
    row.getByRole('button', { name: 'Compartir Mamografía bilateral' }),
  ];
  for (const action of actions) {
    await expect(action.locator('svg')).toBeVisible();
    const box = (await action.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(32);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  await expect(row.getByText('Más acciones', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Seleccionar estudios' }).click();
  await row.locator('time').click();
  await expect(
    row.getByRole('button', { name: 'Seleccionar Mamografía bilateral' })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('dialog', { name: 'Mamografía bilateral' })).toBeHidden();
  await page.getByRole('button', { name: 'Cancelar selección' }).click();
  await row.locator('time').click();
  await page
    .getByRole('dialog', { name: 'Mamografía bilateral' })
    .getByRole('button', { name: 'Eliminar' })
    .click();
  const confirm = page.getByRole('dialog', { name: 'Eliminar estudio' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await expect(row).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
});

test('marca y desmarca una copia física desde el detalle y elimina el estudio', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'cronologia');
  const library = page.getByRole('region', { name: 'Biblioteca' });
  const title = 'Ecografía abdominal completa';
  const row = library.getByRole('row').filter({ hasText: title });
  const detail = page.getByRole('dialog', { name: title, exact: true });
  const editor = page.getByRole('dialog', { name: 'Editar estudio' });
  const edit = async () => {
    await row.getByRole('button', { name: `Ver detalle de ${title}` }).click();
    await detail.getByRole('button', { name: 'Editar' }).click();
  };
  const image = editor.getByRole('checkbox', { name: 'Tengo la imagen impresa' });
  const unavailableImage = row.getByRole('img', {
    name: 'Imagen sin impresión registrada. Sin enlace al visor.',
  });
  await expect(unavailableImage).toHaveCSS('opacity', /^0\./);
  await edit();
  await editor.locator('summary').filter({ hasText: 'Copias impresas' }).click();
  await image.check();
  await editor.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(editor).toBeHidden();
  const printedImage = row.getByRole('img', { name: 'Imagen impresa. Sin enlace al visor.' });
  await expect(printedImage).toBeVisible();
  await expect(printedImage.locator('use')).toHaveCount(1);
  await expect(printedImage.locator('use')).toHaveAttribute('href', '#i-image');
  await expect(printedImage).toHaveCSS('color', 'rgb(46, 107, 80)');
  await expect(printedImage).toHaveCSS('opacity', /^0\./);

  await edit();
  await expect(image).toBeChecked();
  await image.uncheck();
  await editor.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(unavailableImage).toBeVisible();

  await row.getByRole('button', { name: `Ver detalle de ${title}` }).click();
  await detail.getByRole('button', { name: 'Eliminar' }).click();
  await page
    .getByRole('dialog', { name: 'Eliminar estudio' })
    .getByRole('button', { name: 'Eliminar estudio' })
    .click();
  await expect(row).toHaveCount(0);
  await expect(library.getByRole('heading', { name: 'Estudios guardados' })).toBeFocused();
});

test('muestra el inicio de Biblioteca al navegar desde Resumen desplazado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Actividad de salud' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 350));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(250);
  await navigateTo(page, 'cronologia');

  const heading = page.getByRole('heading', { name: 'Biblioteca', level: 1 });
  const header = page.getByRole('banner');
  await expect
    .poll(async () => (await heading.boundingBox())!.y - (await header.boundingBox())!.height)
    .toBeGreaterThan(0);
});

test('mantiene las secciones secundarias legibles en ambos temas', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const sections = [
    ['resumen', '#resumen'],
    ['portales', '#portals-title'],
    ['operaciones', '#operations-title'],
    ['episodios', '#episodes-title'],
    ['turnos', '#appointments-title'],
    ['intake', '#intake-title'],
  ];
  for (const theme of ['light', 'dark']) {
    const html = page.locator('html');
    if ((await html.getAttribute('data-theme')) !== theme)
      await page.getByRole('button', { name: /Cambiar a modo/ }).click();
    await expect(html).toHaveAttribute('data-theme', theme);
    for (const [view, selector] of sections) {
      await navigateTo(page, view!);
      await expect(page.locator(selector!)).toBeVisible();
      if (await page.locator('#menuBtn').isVisible())
        await expect(page.locator('#sidebar')).toBeHidden();
      if (view !== 'resumen') {
        await expect(page.locator('#library')).toHaveCSS('padding-top', '24px');
        await expect(page.locator('#library')).toHaveCSS('padding-bottom', '40px');
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
    }
  }
});

test('abre y cierra formularios y acciones del archivo', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  const forms = [
    ['portales', '.portals-head button', '#portal-dialog'],
    ['operaciones', '.operations-head button', '#operation-dialog'],
    ['turnos', '.events-head button', '#event-dialog'],
    ['turnos', '.appointments-head button', '#appointment-dialog'],
    ['episodios', '.episodes-head button', '#episode-dialog'],
  ];
  for (const [view, trigger, dialog] of forms) {
    await navigateTo(page, view!);
    if (dialog === '#event-dialog')
      await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
    await page.locator(trigger!).click();
    await expect(page.locator(dialog!)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator(dialog!)).toBeHidden();
  }
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Compartir Mamografía bilateral' }).click();
  await expect(page.locator('#share')).toBeVisible();
  await page.keyboard.press('Escape');
  await navigateTo(page, 'export');
  await expect(page.locator('#export')).toBeVisible();
  await expect(page.locator('#export-title')).toBeInViewport();
  await expect(page.locator('#export-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Recuperar informe' }).click();
  await expect(page.locator('#recovery')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('agrega una especialidad y selecciona vínculos sin ampliar la lista del modal', async ({
  page,
}) => {
  const template = files[0]!;
  const extra = Array.from({ length: 40 }, (_, index) => ({
    ...template,
    id: `study-extra-${index}`,
    name: `2026-11-12 Informe de control ${index}.pdf`,
    description: JSON.stringify({
      ...JSON.parse(template.description),
      title: `Estudio de prueba ${index}`,
      reportName: `informe-${index}.pdf`,
    }),
  }));
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return query.includes('estudio-v1')
      ? route.fulfill({ json: { files: [...files, ...extra] } })
      : route.fallback();
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'turnos');
  await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
  await page.locator('.events-head').getByRole('button', { name: 'Registrar sin turno' }).click();
  const dialog = page.getByRole('dialog', { name: 'Agregar consulta o receta' });
  const specialty = dialog.getByRole('textbox', { name: 'Especialidad' });
  await specialty.fill('Cardiología');
  await specialty.press('Tab');
  await expect(dialog.getByLabel('Buscar estudios relacionados')).toBeHidden();
  await dialog.getByText('Estudios relacionados', { exact: true }).click();
  const studySearch = dialog.getByLabel('Buscar estudios relacionados');
  const options = dialog.locator('.event-related-options').first();
  expect(await options.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await expect(dialog.getByRole('button', { name: 'Guardar evento' })).toBeInViewport({ ratio: 1 });
  await studySearch.fill('estudio de prueba 39');
  await expect(options.getByRole('button')).toHaveCount(1);
  await dialog.getByRole('button', { name: /Estudio de prueba 39/ }).click();
  await expect(
    dialog.getByRole('button', { name: /Estudio de prueba 39/, pressed: true })
  ).toBeVisible();
  await studySearch.fill('sin coincidencia');
  await expect(dialog.getByText('Sin coincidencias')).toBeVisible();
  await dialog.getByText('Estudios relacionados', { exact: true }).click();
  await dialog.getByText('Documentos relacionados', { exact: true }).click();
  await dialog.getByLabel('Buscar documentos relacionados').fill('informe-38.pdf');
  const documentOption = dialog.getByRole('button', {
    name: '2026-11-12 Informe de control 38.pdf',
    exact: true,
  });
  await expect(documentOption).toBeVisible();
  await documentOption.click();
  await dialog.getByText('Documentos relacionados', { exact: true }).click();

  const data = await dialog
    .locator('form')
    .evaluate(form => [...new FormData(form as HTMLFormElement).entries()]);
  expect(data).toEqual(
    expect.arrayContaining([
      ['specialty', 'Cardiología'],
      ['studyId', 'study-extra-39'],
      ['documentId', 'study-extra-38'],
    ])
  );
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
  await page.locator('.events-head').getByRole('button', { name: 'Registrar sin turno' }).click();
  await expect(specialty).toHaveValue('');
  await expect(dialog.getByLabel('Buscar estudios relacionados')).toBeHidden();
});

test('muestra registros largos completos en las secciones secundarias', async ({ page }) => {
  test.setTimeout(60_000);
  const name = 'Institución de atención integral y seguimiento clínico especializado';
  const entries: Record<string, object> = {
    'portal-v1': {
      name,
      displayName: name,
      url: 'https://example.com',
      notes: 'Información de acceso para consultas.',
    },
    'operacion-v1': {
      name,
      date: '2024-01-01',
      surgeon: 'Dra. Pérez',
      institution: name,
      type: 'Procedimiento',
      notes: 'Seguimiento posterior.',
    },
    'evento-medico-v1': {
      kind: 'consultation',
      date: '2024-01-01',
      doctor: name,
      notes: 'Indicaciones para el seguimiento.',
      studyIds: ['study-1'],
      documentIds: [],
    },
    'episodio-v1': { illness: name, observations: [], medications: [], closed: true },
  };
  await page.route('https://www.googleapis.com/drive/v3/files?**', async route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const type = Object.keys(entries).find(key => query.includes(key));
    if (!type) return route.fallback();
    await route.fulfill({
      json: {
        files: [
          {
            id: 'sample-' + type,
            version: '1',
            trashed: false,
            modifiedTime: '2024-01-01T00:00:00Z',
            mimeType: 'application/json',
            appProperties: { misEstudios: type },
            description: JSON.stringify(entries[type]),
          },
        ],
      },
    });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  for (const [view, selector] of [
    ['portales', '.portal-card-title h3'],
    ['operaciones', '.operation-title h3'],
    ['turnos', '.event-title'],
    ['episodios', '.episode-card h3'],
  ]) {
    await navigateTo(page, view!);
    if (view === 'turnos') await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
    const title = page.locator(selector!);
    await expect(title).toHaveText(name);
    await expect(title).toBeVisible();
    expect(await title.evaluate(element => getComputedStyle(element).textOverflow)).not.toBe(
      'ellipsis'
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  }
});

test('abre la vinculación de estudios sin desborde horizontal en móvil', async ({ page }) => {
  const name = 'ProcedimientoDePrueba'.repeat(5);
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    if (!query.includes('operacion-v1')) return route.fallback();
    return route.fulfill({
      json: {
        files: [
          {
            id: 'operation-1',
            version: '1',
            trashed: false,
            modifiedTime: '2024-01-01T00:00:00Z',
            mimeType: 'application/json',
            appProperties: { misEstudios: 'operacion-v1' },
            description: JSON.stringify({ name, date: '2024-01-01', type: 'Cirugía de prueba' }),
          },
        ],
      },
    });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'operaciones');
  await page.getByRole('button', { name: 'Vincular estudios', exact: true }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vincular estudios' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});

test('usa campos de 16 píxeles en la búsqueda global y en Operaciones en móvil', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Buscar en el archivo' }).click();
  const globalSearch = page.getByRole('combobox', { name: 'Buscar en el archivo' });
  await expect(globalSearch).toBeFocused();
  await expect(globalSearch).toHaveCSS('font-size', '16px');
  await page.keyboard.press('Escape');

  await navigateTo(page, 'operaciones');
  const operationSearch = page.getByRole('searchbox', { name: 'Buscar operaciones' });
  await operationSearch.click();
  await expect(operationSearch).toHaveCSS('font-size', '16px');
  await page.locator('.operations-head').getByRole('button', { name: 'Agregar operación' }).click();
  const form = page.getByRole('dialog', { name: 'Agregar operación' });
  await expect(form.getByLabel('Nombre (obligatorio)')).toHaveCSS('font-size', '16px');
  await expect(form.getByLabel('Notas')).toHaveCSS('font-size', '16px');
});

test('Escape cierra el selector de tipos y conserva el borrador', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Agregar estudio' }).click();
  const editor = page.getByRole('dialog', { name: 'Agregar estudio' });
  await editor.getByRole('textbox', { name: 'Nombre del estudio' }).fill('Borrador de prueba');
  const types = editor.getByRole('combobox', { name: 'Tipos de estudio' });
  const typesFilter = editor.getByRole('textbox', { name: 'Filtrar o agregar tipo de estudio' });
  await types.click();
  await expect(types).toHaveAttribute('aria-expanded', 'true');
  await expect(typesFilter).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeVisible();
  await expect(types).toHaveAttribute('aria-expanded', 'false');
  await types.click();
  await expect(typesFilter).toBeFocused();
  await typesFilter.fill('Mam');
  await editor.getByRole('option', { name: /^Mamografía\b/ }).click();
  await expect(types).toHaveAttribute('aria-expanded', 'false');
  await expect(editor.getByRole('textbox', { name: 'Nombre del estudio' })).toHaveValue(
    'Borrador de prueba'
  );
});

test('mantiene los resultados de búsqueda global en Biblioteca', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Buscar en el archivo' }).click();
  const globalSearch = page.getByRole('dialog', { name: 'Búsqueda global' });
  await globalSearch.getByRole('combobox', { name: 'Buscar en el archivo' }).fill('2026');
  await expect(globalSearch.getByRole('option', { name: /Mamografía bilateral/ })).toBeVisible();
  await globalSearch.getByRole('option', { name: 'Buscar «2026» en la biblioteca' }).click();
  const search = page.getByRole('searchbox', { name: 'Buscar estudios' });
  await expect(search).toHaveValue('2026');
  await expect(
    page.getByRole('button', { name: 'Ver detalle de Mamografía bilateral' })
  ).toBeVisible();
  await search.fill('inexistente');
  await expect(page.getByRole('heading', { name: 'No hay resultados' })).toBeVisible();
  await page.getByRole('button', { name: 'Limpiar filtros' }).click();
  await expect(search).toHaveValue('');
  await expect(
    page.getByRole('button', { name: 'Ver detalle de Mamografía bilateral' })
  ).toBeVisible();
});

test('el modo local conserva la biblioteca al cancelar el editor', async ({ page }) => {
  await page.goto('/?sin-sesion');
  await page.getByRole('button', { name: 'Probar en modo local (sin cuenta)' }).click();
  await expect(page.getByRole('status', { name: 'Modo de prueba local' })).toBeVisible();
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Agregar estudio' }).click();
  await page
    .getByRole('dialog', { name: 'Agregar estudio' })
    .getByRole('button', { name: 'Cancelar' })
    .click();
  await expect(page.getByRole('region', { name: 'Biblioteca' })).toBeVisible();
  await expect(page.getByText('Ecografía abdominal completa')).toBeVisible();
});

test('protege los cambios y el archivo al cerrar el editor', async ({ page }) => {
  await page.goto('/');
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Agregar estudio' }).click();
  const editor = page.getByRole('dialog', { name: 'Agregar estudio' });
  await editor.getByRole('textbox', { name: 'Nombre del estudio' }).fill('Estudio de prueba');
  const attachment = Buffer.from(
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>',
    ]),
    'base64'
  );
  await editor
    .locator('input[name="report"]')
    .setInputFiles({ name: 'prueba.pdf', mimeType: 'application/pdf', buffer: attachment });
  await expect(editor.locator('#selected-report')).toContainText('prueba.pdf');
  await page.keyboard.press('Escape');
  const confirmation = page.getByRole('dialog', { name: '¿Descartar cambios?' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(editor.getByRole('textbox', { name: 'Nombre del estudio' })).toHaveValue(
    'Estudio de prueba'
  );
  await expect(editor.locator('#selected-report')).toContainText('prueba.pdf');
  await editor.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Descartar cambios' }).click();
  await expect(editor).toBeHidden();
});

test('permite desplazar un documento ampliado hasta ambos bordes', async ({
  page,
  browserName,
  hasTouch,
}) => {
  const attachment = Buffer.from(
    textLabPdf([
      ['Determinacion', 'Resultado', 'Unidad', 'Referencia'],
      ['Sodio', '140', 'mmol/L', '135 - 145'],
    ]),
    'base64'
  );
  await page.route('https://www.googleapis.com/drive/v3/files/study-1?**', route =>
    new URL(route.request().url()).searchParams.get('alt') === 'media'
      ? route.fulfill({ contentType: 'application/pdf', body: attachment })
      : route.fulfill({ json: files[0] })
  );

  await page.goto('/');
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Ver detalle de Mamografía bilateral' }).click();
  await page.getByRole('button', { name: 'Abrir informe', exact: true }).click();
  const stage = page.getByRole('region', { name: 'Página del documento' });
  const image = stage.getByRole('img');
  await expect(image).toBeVisible();
  await image.evaluate((element: HTMLImageElement) => element.decode());

  await page.getByRole('button', { name: 'Acercar', exact: true }).click();
  await page.getByRole('button', { name: 'Acercar', exact: true }).click();
  const size = () =>
    stage.evaluate(element => ({
      offset: element.scrollLeft,
      available: element.scrollWidth - element.clientWidth,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
    }));
  expect((await size()).available).toBeGreaterThan(20);
  expect((await image.boundingBox())!.x).toBeGreaterThanOrEqual((await size()).left);

  await stage.scrollIntoViewIfNeeded();
  const box = (await stage.boundingBox())!;
  const start = box.x + box.width * 0.75;
  const finish = box.x + box.width * 0.25;
  const y = box.y + Math.min(box.height * 0.4, 60);
  if (hasTouch && browserName === 'chromium') {
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: start, y }],
    });
    for (const step of [0.25, 0.5, 0.75, 1]) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: start + (finish - start) * step, y }],
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(start, y);
    await page.mouse.down();
    await page.mouse.move(finish, y, { steps: 5 });
    await page.mouse.up();
  }
  await expect.poll(async () => (await size()).offset).toBeGreaterThan(20);

  await page.getByRole('button', { name: 'Rotar 90 grados' }).click();
  await expect(image).toHaveAttribute('data-quarter-turn', 'true');
  await stage.evaluate(element => {
    element.scrollLeft = element.scrollWidth;
  });
  const right = (await image.boundingBox())!;
  expect(right.x + right.width).toBeLessThanOrEqual((await size()).right + 1);
  await stage.evaluate(element => {
    element.scrollLeft = 0;
  });
  expect((await image.boundingBox())!.x).toBeGreaterThanOrEqual((await size()).left - 1);
});

test('extrae resultados de laboratorio de un PDF guardado y de un adjunto nuevo', async ({
  page,
}) => {
  const rows = [
    ['Determinacion', 'Resultado', 'Unidad', 'Referencia'],
    ['Creatinina', '0,95', 'mg/dL', '0,6 - 1,2'],
    ['Sodio', '140', 'mmol/L', '135 - 145'],
    ['Potasio', '4,5', 'mmol/L', '3,5 - 5,1'],
    ['Potasio', '4,7', 'mmol/L', '3,5 - 5,1'],
  ];
  const attachment = Buffer.from(textLabPdf(rows), 'base64');
  let saved = { ...files[0]! };
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return query.includes('estudio-v1')
      ? route.fulfill({ json: { files: [saved, ...files.slice(1)] } })
      : route.fallback();
  });
  await page.route('https://www.googleapis.com/drive/v3/files/study-1?**', route => {
    if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
      return route.fulfill({ contentType: 'application/pdf', body: attachment });
    }
    if (route.request().method() === 'PATCH') {
      const { description } = route.request().postDataJSON() as { description: string };
      saved = { ...saved, version: '2', description };
    }
    return route.fulfill({ json: saved });
  });

  await page.goto('/');
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Ver detalle de Mamografía bilateral' }).click();
  await page
    .getByRole('dialog', { name: 'Mamografía bilateral' })
    .getByRole('button', { name: 'Editar' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Editar estudio' });
  const extract = editor.getByRole('button', { name: 'Extraer resultados de laboratorio' });
  await extract.click();
  const review = editor.getByRole('group', { name: 'Resultados encontrados' });
  const creatinine = review.getByRole('checkbox', { name: /Creatinina.*0,95.*Página 1/ });
  const sodium = review.getByRole('checkbox', { name: /Sodio.*140.*Página 1/ });
  const potassium = review.getByRole('checkbox', { name: /Potasio.*4,5.*Página 1/ });
  const otherPotassium = review.getByRole('checkbox', { name: /Potasio.*4,7.*Página 1/ });
  await expect(creatinine).toBeVisible();
  await expect(editor.getByRole('spinbutton', { name: 'Valor del biomarcador' })).toHaveCount(0);
  await potassium.check();
  await review.getByRole('button', { name: 'Seleccionar todo', exact: true }).click();
  await expect(creatinine).toBeChecked();
  await expect(sodium).toBeChecked();
  await expect(potassium).toBeChecked();
  await expect(otherPotassium).not.toBeChecked();
  await review.getByRole('button', { name: 'Deseleccionar todo', exact: true }).click();
  await expect(review.locator('input:checked')).toHaveCount(0);
  await creatinine.check();
  await review.getByRole('button', { name: 'Agregar resultados seleccionados (1)' }).click();
  const value = editor.getByRole('spinbutton', { name: 'Valor del biomarcador' });
  await expect(value).toHaveValue('0.95');
  await editor.getByLabel('Indicador del biomarcador').fill('Creatinina corregida');
  await value.fill('0.96');

  await editor.locator('input[name="report"]').setInputFiles({
    name: 'laboratorio.pdf',
    mimeType: 'application/pdf',
    buffer: attachment,
  });
  await expect(review).toHaveCount(0);
  await extract.click();
  await expect(sodium).toBeVisible();
  await expect(creatinine).toHaveCount(0);
  await expect(value).toHaveValue('0.96');

  await editor.getByRole('button', { name: 'Quitar archivo seleccionado' }).click();
  await extract.click();
  await review.getByRole('button', { name: 'Seleccionar todo', exact: true }).click();
  await expect(sodium).toBeChecked();
  await expect(potassium).not.toBeChecked();
  await expect(otherPotassium).not.toBeChecked();
  await editor.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(editor).toBeHidden();
  expect(JSON.parse(saved.description).biomarkers).toEqual([
    {
      indicator: 'Creatinina corregida',
      value: 0.96,
      unit: 'mg/dL',
      reference: '0,6 - 1,2',
      source: { indicator: 'Creatinina', unit: 'mg/dL' },
    },
    {
      indicator: 'Sodio',
      value: 140,
      unit: 'mmol/L',
      reference: '135 - 145',
      source: { indicator: 'Sodio', unit: 'mmol/L' },
    },
  ]);
  await navigateTo(page, 'laboratorio');
  await expect(page.locator('.lab-table-row').getByText(/^Creatinina corregida$/i)).toBeVisible();
  await expect(page.getByText('0,96 mg/dL').first()).toBeVisible();
  await expect(page.locator('.lab-table-row').getByText('Sodio', { exact: true })).toBeVisible();
});

test('lee informes archivados en lote y guarda solo los resultados nuevos que se confirmaron', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const headings = ['Determinacion', 'Resultado', 'Unidad', 'Referencia'];
  const attachment = textLabPdf([
    headings,
    ['Creatinina', '0,95', 'mg/dL', '0,6 - 1,2'],
    ['Sodio', '140', 'mmol/L', '135 - 145'],
    ['Potasio', '4,5', 'mmol/L', '3,5 - 5,1'],
    ['Potasio', '4,7', 'mmol/L', '3,5 - 5,1'],
  ]);
  const corrected = {
    indicator: 'Creatinina corregida',
    value: 0.96,
    unit: 'mg/dL',
    source: { indicator: 'Creatinina', unit: 'mg/dL' },
  };
  const fileFor = (index: number, title: string, mimeType: string, biomarkers?: unknown[]) => ({
    ...files[index]!,
    mimeType,
    description: JSON.stringify({
      ...JSON.parse(files[index]!.description),
      title,
      hasPdf: mimeType === 'application/pdf',
      biomarkers,
    }),
  });
  const archived = new Map([
    ['study-1', fileFor(0, 'Informe de texto', 'application/pdf', [corrected])],
    ['study-2', fileFor(1, 'Informe escaneado', 'application/pdf')],
    ['study-3', fileFor(2, 'Foto de laboratorio', 'image/jpeg')],
  ]);
  const media = new Map<string, string>([['study-1', attachment]]);
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return query.includes('estudio-v1')
      ? route.fulfill({ json: { files: [...archived.values()] } })
      : route.fallback();
  });
  const patched: string[] = [];
  await page.route(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/study-\d+\?/, route => {
    const url = new URL(route.request().url());
    const id = url.pathname.split('/').at(-1)!;
    const file = archived.get(id);
    if (!file) return route.fallback();
    if (url.searchParams.get('alt') === 'media') {
      const encoded = media.get(id)!;
      return route.fulfill({ contentType: file.mimeType, body: Buffer.from(encoded, 'base64') });
    }
    if (route.request().method() === 'PATCH') {
      const { description } = route.request().postDataJSON() as { description: string };
      const updated = { ...file, description, version: String(Number(file.version) + 1) };
      patched.push(id);
      archived.set(id, updated);
      return route.fulfill({ json: updated });
    }
    return route.fulfill({ json: file });
  });

  await page.goto('/');
  const jpeg = await page.evaluate(
    rows => {
      const canvas = document.createElement('canvas');
      canvas.width = 1550;
      canvas.height = 420;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'black';
      ctx.font = '42px Arial';
      rows.forEach((row, line) =>
        row.forEach((cell, column) =>
          ctx.fillText(cell, [55, 500, 780, 1080][column]!, 100 + line * 110)
        )
      );
      return canvas.toDataURL('image/jpeg', 0.98).split(',')[1]!;
    },
    [headings, ['Cloro', '102', 'mmol/L', '96 - 106']]
  );
  media.set('study-2', scannedPdf(jpeg, 1550, 420));
  media.set('study-3', jpeg);

  await navigateTo(page, 'laboratorio');
  await page.getByRole('button', { name: 'Procesar informes existentes' }).click();
  const batch = page.getByRole('dialog', { name: 'Procesar informes existentes' });
  await batch.getByRole('button', { name: 'Leer informes' }).click();
  const saveButton = batch.getByRole('button', { name: 'Guardar resultados (3)' });
  await expect(saveButton).toBeVisible({ timeout: 50_000 });
  expect(patched).toEqual([]);
  await expect(batch.getByText(/2 filas para resolver a mano/)).toBeVisible();
  await batch
    .getByRole('button', { name: 'Deseleccionar todos los informes', exact: true })
    .click();
  await expect(batch.getByRole('button', { name: 'Guardar resultados (0)' })).toBeDisabled();
  await batch.getByRole('button', { name: 'Seleccionar todos los informes', exact: true }).click();
  await expect(saveButton).toBeEnabled();
  await batch.getByText(/Foto de laboratorio.*1 resultado nuevo/).click();
  await batch.getByRole('checkbox', { name: 'Incluir Foto de laboratorio' }).uncheck();
  await batch.getByRole('button', { name: 'Guardar resultados (2)' }).click();
  await expect(batch.getByText(/Se guardaron 2 resultados en 2 informes/)).toBeVisible();
  expect(patched.sort()).toEqual(['study-1', 'study-2']);
  expect(JSON.parse(archived.get('study-1')!.description).biomarkers).toEqual([
    corrected,
    {
      indicator: 'Sodio',
      value: 140,
      unit: 'mmol/L',
      reference: '135 - 145',
      source: { indicator: 'Sodio', unit: 'mmol/L', page: 1, pendingReview: true },
    },
  ]);
  await batch.getByRole('button', { name: 'Cerrar', exact: true }).last().click();
  await expect(page.getByRole('button', { name: /Revisión \(/ })).toHaveCount(0);
  await page.getByLabel('Buscar indicador').fill('Sodio');
  await page.getByRole('button', { name: /Evolución de Sodio/ }).click();
  const series = page.getByRole('dialog', { name: 'Sodio' });
  await expect(series).toBeVisible();
  await series.getByRole('button', { name: 'Informe' }).first().click();
  const report = page.getByRole('dialog', { name: 'Informe de texto' });
  await expect(report).toBeVisible();
  await report.getByRole('button', { name: 'Cerrar' }).first().click();
  await page.getByLabel('Buscar indicador').fill('');

  await page.getByRole('button', { name: 'Procesar informes existentes' }).click();
  await batch.getByRole('button', { name: 'Leer informes' }).click();
  const saveRemaining = batch.getByRole('button', { name: 'Guardar resultados (1)' });
  await expect(saveRemaining).toBeVisible({ timeout: 50_000 });
  const photo = archived.get('study-3')!;
  archived.set('study-3', { ...photo, version: '2' });
  patched.length = 0;
  await saveRemaining.click();
  await expect(batch.getByText(/Quedó 1 informe sin guardar/)).toBeVisible();
  expect(patched).toEqual([]);
});

test('permite conservar y descartar el borrador con teclado', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await navigateTo(page, 'cronologia');
  const trigger = page.getByRole('button', { name: 'Nuevo estudio' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Agregar estudio' });
  const title = editor.getByRole('textbox', { name: 'Nombre del estudio' });
  await title.focus();
  await page.keyboard.type('Borrador por teclado');
  await expect(title).toHaveValue('Borrador por teclado');
  await page.keyboard.press('Escape');
  const confirmation = page.getByRole('dialog', { name: '¿Descartar cambios?' });
  const keep = confirmation.getByRole('button', { name: 'Seguir editando' });
  await expect(keep).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirmation).toBeHidden();
  await expect(title).toHaveValue('Borrador por teclado');
  await expect(title).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(keep).toBeFocused();
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(confirmation.getByRole('button', { name: 'Descartar cambios' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editor).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('permite buscar y abrir estudios con teclado en móvil', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await navigateTo(page, 'cronologia');
  const recent = page.getByRole('button', {
    name: 'Ver detalle de Mamografía bilateral',
    exact: true,
  });
  await recent.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Mamografía bilateral' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(recent).toBeFocused();
  await page.keyboard.press('Control+k');
  const global = page.getByRole('combobox', { name: 'Buscar en el archivo' });
  await expect(global).toBeFocused();
  await page.keyboard.type('2026');
  await page.keyboard.press('Enter');
  const librarySearch = page.getByRole('searchbox', { name: 'Buscar estudios' });
  await expect(librarySearch).toHaveValue('2026');
  await librarySearch.focus();
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toBeFocused();
});

for (const scheme of ['light', 'dark'] as const)
  test(`comprueba contraste en las vistas móviles actualizadas (${scheme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('#resumen .kpi-card')).toHaveCount(4);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(axe.source);
    const checkContrast = async () => {
      const violations = await page.evaluate(async () => {
        const result = await (window as unknown as { axe: typeof axe }).axe.run(document, {
          runOnly: ['color-contrast'],
        });
        return result.violations.map(item => ({
          id: item.id,
          nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })),
        }));
      });
      expect(violations).toEqual([]);
    };
    await checkContrast();
    await page.getByRole('button', { name: 'Buscar en el archivo' }).click();
    await page.getByRole('combobox', { name: 'Buscar en el archivo' }).fill('2026');
    await checkContrast();
    await page.keyboard.press('Escape');
    await navigateTo(page, 'cronologia');
    await checkContrast();
    await page.getByRole('searchbox', { name: 'Buscar estudios' }).fill('inexistente');
    await checkContrast();
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await page.getByRole('button', { name: 'Nuevo estudio' }).click();
    await checkContrast();
    await page.getByRole('textbox', { name: 'Nombre del estudio' }).fill('Borrador');
    await page.keyboard.press('Escape');
    await checkContrast();
  });

test('presenta el archivo primero y alinea los campos de estudio en dos filas cuando hay espacio', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Nuevo estudio' }).click();
  const editor = page.getByRole('dialog', { name: 'Agregar estudio' });
  const attachment = editor.getByText('Seleccionar archivo', { exact: true });
  const type = editor.getByRole('combobox', { name: 'Tipos de estudio' });
  const specialty = editor.getByRole('combobox', { name: 'Especialidad' });
  const name = editor.getByRole('textbox', { name: 'Nombre del estudio' });
  const date = editor.getByRole('textbox', { name: 'Fecha del estudio' });
  await expect(attachment).toBeInViewport();
  expect((await attachment.boundingBox())!.y).toBeLessThan((await type.boundingBox())!.y);
  expect((await type.boundingBox())!.y).toBeLessThan((await name.boundingBox())!.y);
  await page.setViewportSize({ width: 1100, height: 900 });
  const [typeBox, specialtyBox, nameBox, dateBox] = await Promise.all(
    [type, specialty, name, date].map(field => field.boundingBox())
  );
  expect(typeBox!.y).toBe(specialtyBox!.y);
  expect(typeBox!.width).toBeGreaterThan(specialtyBox!.width);
  expect(typeBox!.width).toBeCloseTo(nameBox!.width, 0);
  expect(specialtyBox!.width).toBeCloseTo(dateBox!.width, 0);
  const copies = editor.locator('details').filter({ hasText: 'Copias impresas' });
  await expect(copies).not.toHaveAttribute('open', '');
  await copies.locator('summary').click();
  await copies.getByRole('checkbox', { name: 'Tengo el informe impreso' }).check();
  await expect(copies.getByRole('checkbox', { name: 'Tengo el informe impreso' })).toBeChecked();
});

test('permite desplazar el editor solo en vertical y mantiene visibles sus acciones', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 320 : 800, height: 600 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  const library = page.getByRole('region', { name: 'Biblioteca' });
  await library.getByRole('button', { name: 'Ver detalle de Mamografía bilateral' }).click();
  await page
    .getByRole('dialog', { name: 'Mamografía bilateral' })
    .getByRole('button', { name: 'Editar' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Editar estudio' });
  const content = editor.locator('.editor-content');
  const actions = editor.locator('.dialog-actions');
  await expect(editor).toBeVisible();
  const title = editor.getByRole('textbox', { name: 'Nombre del estudio' });
  const longTitle = 'Estudio de laboratorio con resultados de seguimiento '.repeat(4).slice(0, 160);
  await title.fill(longTitle);
  await expect(title).toHaveValue(longTitle);
  await expect
    .poll(() => content.evaluate(element => element.scrollWidth - element.clientWidth))
    .toBe(0);

  const reportText =
    'BT /F1 16 Tf 50 750 Td (Fecha: 09/02/2024 - Informe de laboratorio sintetico para pruebas de lectura.) Tj ET';
  const attachment = Buffer.from(
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Length ${reportText.length} >>\nstream\n${reportText}\nendstream`,
    ]),
    'base64'
  );
  await editor.locator('input[name="report"]').setInputFiles({
    name: `${'informe-de-laboratorio-'.repeat(8)}resultados.pdf`,
    mimeType: 'application/pdf',
    buffer: attachment,
  });
  await expect(editor.locator('#detection')).toHaveAttribute('data-state', 'review');
  await expect(title).toHaveValue(longTitle);
  await expect
    .poll(() => content.evaluate(element => element.scrollWidth - element.clientWidth))
    .toBe(0);
  const removeReport = editor.getByRole('button', { name: 'Quitar archivo seleccionado' });
  await removeReport.scrollIntoViewIfNeeded();
  await expect(removeReport).toBeInViewport({ ratio: 1 });
  const geometry = await content.evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return {
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    };
  });
  expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);
  expect(geometry.scrollTop).toBeGreaterThan(0);
  const contentBounds = await content.boundingBox();
  const actionsBounds = await actions.boundingBox();
  expect(contentBounds!.y + contentBounds!.height).toBeLessThanOrEqual(actionsBounds!.y);
  const viewer = editor.getByLabel('Enlace al visor web');
  await viewer.scrollIntoViewIfNeeded();
  await expect(viewer).toBeInViewport();
  await expect(editor.getByRole('button', { name: 'Guardar cambios' })).toBeInViewport();
});

test('registra la consulta con varios adjuntos y muestra sus notas a demanda', async ({
  page,
  isMobile,
  browserName,
}) => {
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'turnos');

  await page.getByRole('button', { name: 'Nuevo turno' }).click();
  const dialog = page.locator('#appointment-dialog');
  await dialog.getByLabel('Fecha').fill('2024-03-01');
  await dialog.getByLabel('Hora', { exact: true }).fill('10:30');
  await dialog.getByLabel('Profesional').fill('Dra. Pérez');
  await dialog.getByLabel('Especialidad').fill('Otorrinolaringología');
  await dialog.getByLabel('Lugar o dirección').fill('Consultorio 12');
  await dialog.getByLabel('Cobertura').selectOption('partial');
  await dialog.getByRole('checkbox', { name: /Ecografía abdominal completa/ }).check();
  await expect(dialog.getByLabel('Notas de la consulta')).toHaveCount(0);
  await expect(dialog.locator('input[type=file]')).toHaveCount(0);
  await dialog.getByLabel('Motivo de la consulta').fill('Control de audición');
  await dialog.getByRole('button', { name: 'Guardar turno' }).click();
  await expect(dialog).toBeHidden();

  const card = page.locator('.appointment-card').filter({ hasText: 'Dra. Pérez' });
  const detail = page.getByRole('dialog', { name: 'Detalle del turno' });
  const view = card.getByRole('button', { name: 'Ver turno de Dra. Pérez' });
  await expect(card.getByText('10:30', { exact: true })).toBeVisible();
  await card.click({ position: { x: 8, y: 8 } });
  await expect(detail).toBeVisible();
  await expect(dialog).toBeHidden();
  await detail.getByRole('button', { name: 'Editar datos del turno' }).click();
  await expect(dialog).toHaveAccessibleName('Editar turno');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await detail.getByRole('button', { name: 'Registrar consulta' }).click();
  await expect(dialog).toHaveAccessibleName('Registrar consulta');
  await expect(dialog.getByLabel('Estado')).toHaveValue('completed');
  await expect(
    dialog.locator('.form-grid input, .form-grid select, .form-grid textarea, input[type=file]')
  ).toHaveCount(5);
  await expect(dialog.getByRole('group', { name: 'Estudios de la consulta' })).toBeVisible();
  await dialog.getByLabel('Importe').fill('1250');
  const notes = 'Control en una semana\n- Llevar estudios\n- Confirmar horario';
  await dialog.getByLabel('Notas de la consulta').fill(notes);
  const file = {
    name: 'receta.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\n'),
  };
  await dialog
    .getByLabel(/Adjuntar recetas/)
    .setInputFiles([file, { ...file, name: 'receta-2.pdf' }]);
  await dialog.getByLabel(/Adjuntar recetas/).setInputFiles({ ...file, name: 'receta-3.pdf' });
  await dialog.getByLabel(/Adjuntar órdenes/).setInputFiles({ ...file, name: 'orden.pdf' });
  const prescriptionName = dialog.getByLabel('Nombre del archivo: 2024-03-01 Pérez Receta 1.pdf', {
    exact: true,
  });
  const orderName = dialog.getByLabel('Nombre del archivo: 2024-03-01 Pérez Orden 1.pdf', {
    exact: true,
  });
  await expect(prescriptionName).toHaveValue('2024-03-01 Pérez Receta 1');
  await expect(orderName).toHaveValue('2024-03-01 Pérez Orden 1');
  await prescriptionName.fill('Receta control');
  const orderFilename =
    'Orden clínica para control de audición, evaluación otorrinolaringológica y estudios complementarios.pdf';
  await orderName.fill(orderFilename.replace(/pdf$/, 'PDF'));
  await dialog
    .getByLabel('Nombre del archivo: 2024-03-01 Pérez Receta 3.pdf', { exact: true })
    .fill('');
  const notice = dialog.getByRole('button', {
    name: 'Configurar aviso para 2024-03-01 Pérez Receta 1.pdf',
  });
  const remove = dialog.getByRole('button', { name: 'Quitar 2024-03-01 Pérez Receta 1.pdf' });
  await expect(notice).toHaveText('');
  await expect(notice.locator('use')).toHaveAttribute('href', '#i-calendar-clock');
  await expect(remove).toHaveText('');
  await expect(remove.locator('use')).toHaveAttribute('href', '#i-close');
  const [nameRect, noticeRect, removeRect, rowRect] = await Promise.all([
    prescriptionName.boundingBox(),
    notice.boundingBox(),
    remove.boundingBox(),
    dialog
      .locator('.appointment-attachment-edit')
      .filter({
        has: page.getByLabel('Nombre del archivo: 2024-03-01 Pérez Receta 1.pdf', { exact: true }),
      })
      .boundingBox(),
  ]);
  expect(
    Math.abs(noticeRect!.y + noticeRect!.height / 2 - (removeRect!.y + removeRect!.height / 2))
  ).toBeLessThan(1);
  if (isMobile) {
    const actionsCenter = (noticeRect!.x + removeRect!.x + removeRect!.width) / 2;
    expect(Math.abs(actionsCenter - (rowRect!.x + rowRect!.width / 2))).toBeLessThan(1);
  } else {
    expect(
      Math.abs(noticeRect!.y + noticeRect!.height / 2 - (nameRect!.y + nameRect!.height / 2))
    ).toBeLessThan(1);
  }
  await notice.click();
  const reminderDialog = page.getByRole('dialog', { name: 'Agregar recordatorio' });
  await reminderDialog.getByLabel('Fecha del aviso').fill('2090-03-01');
  await reminderDialog.getByLabel('Hora del aviso').fill('11:30');
  await reminderDialog.getByRole('button', { name: 'Guardar aviso' }).click();
  await expect(reminderDialog).toBeHidden();
  await expect(
    dialog.getByRole('button', { name: 'Editar aviso para 2024-03-01 Pérez Receta 1.pdf' })
  ).toBeVisible();
  expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  await dialog.getByRole('button', { name: 'Guardar consulta' }).click();
  await expect(dialog).toBeHidden();
  const prescriptions = detail.getByRole('region', { name: 'Recetas' });
  const orders = detail.getByRole('region', { name: 'Órdenes de estudio' });
  await expect(prescriptions.getByRole('button', { name: /Descargar/ })).toHaveCount(3);
  await expect(
    prescriptions.getByRole('button', { name: 'Editar aviso para Receta control.pdf' })
  ).toBeVisible();
  await expect(prescriptions.locator('time')).toContainText('11:30');
  await expect(
    prescriptions.getByRole('button', { name: 'Descargar 2024-03-01 Pérez Receta 3.pdf' })
  ).toBeVisible();
  await expect(orders.getByRole('button', { name: `Descargar ${orderFilename}` })).toBeVisible();
  const consult = detail.getByRole('region', { name: 'Consulta', exact: true });
  await expect(consult.getByText('Control en una semana', { exact: false })).toHaveCSS(
    'white-space',
    'pre-wrap'
  );
  expect(await consult.locator('.appointment-detail-notes').textContent()).toBe(notes);
  const content = detail.getByRole('region', { name: 'Datos del turno' });
  const heading = detail.getByRole('heading', { name: 'Detalle del turno' });
  const close = detail.getByRole('button', { name: 'Cerrar' });
  const edit = detail.getByRole('button', { name: 'Editar consulta' });
  const lastAttachment = orders.getByRole('button', { name: `Descargar ${orderFilename}` });
  const firstDownload = prescriptions.getByRole('button', { name: 'Descargar Receta control.pdf' });
  const viewport = page.viewportSize()!;
  if (!isMobile) {
    await page.setViewportSize({ width: 1280, height: 720 });
    const columns = await detail
      .locator('dl')
      .evaluate(element => getComputedStyle(element).gridTemplateColumns);
    expect(columns.split(' ')).toHaveLength(3);
    const [prescriptionAction, orderAction] = await Promise.all([
      firstDownload.boundingBox(),
      lastAttachment.boundingBox(),
    ]);
    expect(Math.abs(prescriptionAction!.x - orderAction!.x)).toBeLessThan(1);
  }

  await page.setViewportSize({ width: isMobile ? 320 : 1280, height: 430 });
  await expect(detail).toHaveCSS('scrollbar-width', 'none');
  expect(await content.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  const orderLabel = orders.getByText(orderFilename, { exact: true });
  const fileNameFits = await orderLabel.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right } = element.getBoundingClientRect();
    return [...range.getClientRects()].every(
      rect => rect.left >= left - 1 && rect.right <= right + 1
    );
  });
  expect(fileNameFits).toBe(true);
  await expect(content).toHaveCSS('scrollbar-width', 'none');
  await expect(page.locator('html')).toHaveCSS('scrollbar-width', 'auto');
  await expect
    .poll(() => content.evaluate(element => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(0);
  await expect(content).toBeInViewport({ ratio: 1 });
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(edit).toBeInViewport({ ratio: 1 });
  await content.focus();
  await content.press('End');
  await expect(lastAttachment).toBeInViewport({ ratio: 1 });
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(edit).toBeInViewport({ ratio: 1 });
  expect(await detail.evaluate(element => element.scrollTop)).toBe(0);

  await page.setViewportSize(viewport);
  await close.click();
  await expect(view).toBeFocused();

  await page
    .getByRole('searchbox', { name: 'Buscar turnos, consultas y recetas' })
    .fill('control de audicion');
  await expect(card).toContainText('Realizado');
  await expect(card).toContainText('Control de audición');
  await expect(card).toContainText('Otorrinolaringología');
  await expect(card).toContainText('Consultorio 12');
  await expect(card).toContainText('Importe: $1.250');
  await expect(card).toContainText('Cobertura: Parcial');
  await expect(card).not.toContainText('Ecografía abdominal completa');
  await expect(card.getByRole('button', { name: 'Ver notas' })).toHaveCount(0);
  await expect(card.getByRole('region', { name: 'Notas de la consulta' })).toHaveCount(0);
  if (!isMobile) await card.hover();
  await expect(card.getByRole('region', { name: 'Notas de la consulta' })).toHaveCount(0);

  await view.focus();
  await view.press('Enter');
  await expect(detail).toBeVisible();
  await expect(dialog).toBeHidden();
  await detail.getByRole('button', { name: 'Editar datos del turno' }).click();
  await expect(dialog.getByLabel('Motivo de la consulta')).toHaveValue('Control de audición');
  await expect(
    dialog.getByRole('checkbox', { name: /Ecografía abdominal completa/ })
  ).toBeChecked();
  await expect(dialog.getByLabel('Notas de la consulta')).toHaveCount(0);
  await expect(dialog.locator('input[type=file]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Guardar turno' }).click();
  await expect(dialog).toBeHidden();

  await detail.getByRole('button', { name: 'Editar consulta' }).click();
  await expect(dialog.getByLabel('Notas de la consulta')).toHaveValue(notes);
  const removePrescription = dialog.getByRole('button', {
    name: 'Quitar 2024-03-01 Pérez Receta 2.pdf',
  });
  const pendingRemoval = dialog.getByText('Se quitará al guardar', { exact: true });
  await removePrescription.focus();
  await removePrescription.press('Enter');
  await expect(pendingRemoval).toBeVisible();
  const undoRemoval = dialog.getByRole('button', {
    name: 'Deshacer la quita de 2024-03-01 Pérez Receta 2.pdf',
  });
  await expect(undoRemoval).toBeFocused();
  await undoRemoval.press('Enter');
  await expect(pendingRemoval).toHaveCount(0);
  await expect(removePrescription).toBeFocused();
  await removePrescription.click();
  await dialog.getByRole('button', { name: 'Guardar consulta' }).click();
  await expect(dialog).toBeHidden();
  await expect(prescriptions.getByRole('button', { name: /Descargar/ })).toHaveCount(2);
  await expect(lastAttachment).toBeVisible();
  await expect(
    prescriptions.getByRole('button', { name: 'Editar aviso para Receta control.pdf' })
  ).toBeVisible();
  await expect(prescriptions.locator('time')).toContainText('11:30');
  const downloads = [
    [
      prescriptions.getByRole('button', { name: 'Descargar Receta control.pdf' }),
      'Receta control.pdf',
    ],
    [lastAttachment, orderFilename],
  ] as const;
  for (const [button, filename] of downloads) {
    const download = page.waitForEvent('download');
    await button.click();
    const expected: string[] = [filename];
    // Linux WebKit may replace spaces in the suggested filename (Playwright #44130).
    if (browserName === 'webkit' && process.platform === 'linux')
      expected.push(filename.replaceAll(' ', '_'));
    expect(expected).toContain((await download).suggestedFilename().normalize('NFC'));
  }
});

test('guarda la fecha de finalización y permite seleccionar vínculos al crear y editar un episodio', async ({
  page,
  hasTouch,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();
  await navigateTo(page, 'episodios');

  await page.locator('.episodes-head').getByRole('button').click();
  const dialog = page.locator('#episode-dialog');
  await dialog.getByLabel('Enfermedad').fill('Otitis de prueba');
  await dialog.getByLabel('Fecha', { exact: true }).fill('2024-03-09');
  await dialog.getByLabel('Texto libre').fill('Primera observación');
  await dialog.getByLabel('Temperatura (°C)').fill('39');
  await dialog.getByLabel('Episodio finalizado').check();
  const expectFormToFit = async () => {
    await expect(dialog.getByLabel('Enfermedad')).toHaveCSS('font-size', '16px');
    await expect(dialog.getByRole('button', { name: 'Guardar episodio' })).toBeInViewport({
      ratio: 1,
    });
    const overflowing = await dialog.evaluate(element => {
      const boxes = [
        element,
        ...element.querySelectorAll(
          'form, fieldset, .observation-block, .symptom-row, .medication-row'
        ),
      ];
      return boxes
        .filter(box => box.scrollWidth > box.clientWidth)
        .map(box => box.className || box.tagName);
    });
    expect(overflowing).toEqual([]);
    for (const date of await dialog.locator('input[type="date"]').all()) {
      const fits = await date.evaluate(input => {
        const { left, right } = input.getBoundingClientRect();
        const label = input.closest('label')!.getBoundingClientRect();
        return left >= label.left - 1 && right <= label.right + 1;
      });
      expect(fits).toBe(true);
    }
  };
  await expectFormToFit();
  await dialog.getByLabel('Fecha de finalización').fill('2024-03-12');
  await dialog.getByRole('button', { name: '+ Síntoma', exact: true }).click();
  await dialog.getByLabel('Nombre del síntoma').first().fill('Dolor de oído');
  await dialog.getByLabel('Intensidad del síntoma').first().fill('2');
  const studySummary = dialog.getByText('Estudios relacionados', { exact: true });
  const study = dialog.getByRole('button', { name: /Ecografía abdominal completa/ });
  await studySummary.click();
  await expect(study).toHaveAttribute('aria-pressed', 'false');
  await expect(study.locator('svg')).toHaveCSS('visibility', 'hidden');
  if (hasTouch) await study.getByText(/Ecografía abdominal completa/).tap();
  else await study.getByText(/Ecografía abdominal completa/).click();
  await expect(study).toHaveAttribute('aria-pressed', 'true');
  await expect(study.locator('svg')).toHaveCSS('visibility', 'visible');
  await dialog.getByRole('button', { name: 'Guardar episodio' }).click();
  await expect(dialog).toBeHidden();

  const card = page.locator('.episode-card').filter({ hasText: 'Otitis de prueba' });
  await expect(card).toContainText('Finalizado · 4 días');
  await expect(card).toContainText('39 °C');
  await expect(card).toContainText('2/5');
  await expect(card.locator('time[datetime="2024-03-12"]')).toBeVisible();
  await card.getByRole('button', { name: 'Ver detalle completo', exact: true }).click();
  await card.locator('.directory-actions-trigger').click();
  const main = page.getByRole('main');
  await main.focus();
  // Simulate opening the editor while the page itself is the focus target.
  await card
    .getByRole('button', { name: 'Editar', exact: true })
    .evaluate((button: HTMLButtonElement) => button.click());
  await expect(dialog.getByLabel('Fecha de finalización')).toHaveValue('2024-03-12');
  await expectFormToFit();
  const symptomRow = dialog.locator('.symptom-row').first();
  const intensity = (await symptomRow.getByLabel('Intensidad del síntoma').boundingBox())!;
  const remove = (await symptomRow.getByRole('button', { name: 'Quitar síntoma' }).boundingBox())!;
  expect(remove.y).toBeLessThan(intensity.y + intensity.height);
  await studySummary.click();
  await expect(study).toHaveAttribute('aria-pressed', 'true');
  await study.press('Space');
  await expect(study).toHaveAttribute('aria-pressed', 'false');
  await dialog.getByRole('button', { name: 'Guardar episodio' }).click();
  await expect(dialog).toBeHidden();
  await expect(main).toBeFocused();
  await expect(main).toHaveCSS('outline-style', 'none');
  await expect(
    card.getByRole('button', { name: /Estudio: Ecografía abdominal completa/ })
  ).toHaveCount(0);

  const episodes = page.getByRole('region', { name: 'Episodios de salud' });
  await episodes.locator('.episode-statistics > summary').click();
  await episodes.getByRole('button', { name: 'Todo el tiempo' }).click();
  await episodes.getByRole('button', { name: 'Ver análisis completo' }).click();
  const analysis = episodes.getByRole('region', { name: 'Análisis detallado' });
  await expect(analysis.getByRole('heading', { name: 'Episodio más largo' })).toBeVisible();
  await expect(
    analysis.getByRole('heading', { name: 'Tabla completa de enfermedades' })
  ).toBeVisible();
  await expect(episodes.getByText(/severidad/i)).toHaveCount(0);
});

test('elige y guarda una especialidad al editar un estudio anterior', async ({
  page,
}, testInfo) => {
  let existing = files.find(file => file.id === 'study-3')!;
  await page.route('https://www.googleapis.com/drive/v3/files/study-3?**', async route => {
    if (route.request().method() === 'PATCH') {
      const { description } = route.request().postDataJSON();
      existing = { ...existing, description, version: '2', modifiedTime: new Date().toISOString() };
    }
    await route.fulfill({ json: existing });
  });
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return query.includes('estudio-v1')
      ? route.fulfill({
          json: { files: files.map(file => (file.id === existing.id ? existing : file)) },
        })
      : route.fallback();
  });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  const edit = async () => {
    await page.getByRole('button', { name: 'Ver detalle de Orden de laboratorio' }).click();
    await page
      .getByRole('dialog', { name: 'Orden de laboratorio' })
      .getByRole('button', { name: 'Editar' })
      .click();
  };
  await edit();

  const editor = page.getByRole('dialog', { name: 'Editar estudio' });
  const specialty = editor.getByRole('combobox', { name: 'Especialidad' });
  await expect(specialty).toContainText('Elegí o agregá');
  await specialty.click();
  const option = editor.getByRole('option', { name: 'Cardiología', exact: true });
  if (testInfo.project.use.hasTouch) await option.tap({ timeout: 3500 });
  else await option.click({ timeout: 3500 });
  await expect(specialty).toContainText('Cardiología');
  await expect(option).toBeHidden();
  await editor.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(editor).toBeHidden();
  expect(JSON.parse(existing.description).specialty).toBe('Cardiología');

  await page.reload();
  await expect(page.locator('#library-title')).toBeVisible();
  await edit();
  await expect(specialty).toContainText('Cardiología');
});

test('filtra Biblioteca por año, profesional y especialidad y restaura los filtros al volver', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await navigateTo(page, 'cronologia');
  await openLibraryFilters(page);
  const year = page.getByRole('combobox', { name: 'Filtrar por año' });
  const doctor = page.getByRole('combobox', { name: 'Filtrar por profesional' });
  const specialty = page.getByRole('combobox', { name: 'Filtrar por especialidad' });
  await year.selectOption('2026');
  await doctor.selectOption('Dra. Pérez');
  await specialty.selectOption('Endocrinología');
  await expect(page.locator('.library-table .study-title')).toHaveText(['Mamografía bilateral']);
  await expect(page).toHaveURL(/#\/cronologia\?.*anio=2026/);

  await navigateTo(page, 'turnos');
  await page.goBack();
  await openLibraryFilters(page);
  await expect(year).toHaveValue('2026');
  await expect(doctor).toHaveValue('Dra. Pérez');
  await expect(specialty).toHaveValue('Endocrinología');
  await expect(page.locator('.library-table .study-title')).toHaveCount(1);
  await page.goForward();
  await expect(page.locator('#appointments-title')).toBeVisible();
});

test('abre un estudio en su vista de lectura desde la búsqueda global', async ({
  page,
  hasTouch,
}) => {
  await page.goto('/');
  const search = page.getByRole('button', { name: 'Buscar en el archivo' });
  const detail = page.getByRole('dialog', { name: 'Mamografía bilateral' });
  const editor = page.getByRole('dialog', { name: 'Editar estudio' });
  const clickOutside = () => (hasTouch ? page.touchscreen.tap(2, 2) : page.mouse.click(2, 2));
  const openStudy = async () => {
    await search.click();
    await page.getByRole('combobox', { name: 'Buscar en el archivo' }).fill('Mamografía bilateral');
    await page.getByRole('option', { name: /^Mamografía bilateral/ }).click();
    await expect(detail).toBeVisible();
  };

  await openStudy();
  await expect(editor).toBeHidden();
  await detail.click({ position: { x: 4, y: 4 } });
  await expect(detail).toBeVisible();
  await clickOutside();
  await expect(detail).toBeHidden();
  await expect(search).toBeFocused();

  await openStudy();
  await detail.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(editor).toBeVisible();
  await clickOutside();
  await expect(editor).toBeVisible();
});

test('navega y agrega un estudio desde la barra inferior móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  const navigation = page.getByRole('navigation', { name: 'Navegación móvil' });
  await expect(navigation).toHaveCSS('padding-inline-start', '12px');
  await expect(navigation).toHaveCSS('padding-inline-end', '12px');
  await expect(navigation).toHaveCSS('padding-block-start', '8px');
  await navigation.getByRole('button', { name: 'Biblioteca' }).click();
  await expect(navigation.getByRole('button', { name: 'Biblioteca' })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await navigation.getByRole('button', { name: 'Nuevo estudio' }).click();
  await expect(page.getByRole('dialog', { name: 'Agregar estudio' })).toBeVisible();
});

test('guarda preferencias y usa la vista inicial elegida en una nueva carga', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  const menu = page.getByRole('button', { name: 'Abrir menú' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: 'Preferencias', exact: true }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferencias' });
  await preferences.getByRole('combobox', { name: 'Tema', exact: true }).selectOption('dark');
  await preferences
    .getByRole('combobox', { name: 'Vista inicial', exact: true })
    .selectOption('cronologia');
  await preferences
    .getByRole('combobox', { name: 'Estudios por página', exact: true })
    .selectOption('25');
  await preferences.getByLabel(/Modo consultorio/).check();
  await preferences.getByRole('button', { name: 'Guardar preferencias' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-consultation-mode', 'true');

  await page.goto('/?inicio=preferencias');
  await expect(page.locator('#library-title')).toBeVisible();
  await expect(page).toHaveURL(/#\/cronologia$/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('mantiene dentro de Laboratorio el historial y el acceso al detalle', async ({ page }) => {
  const title = 'Informe ficticio de laboratorio Seguimiento interdisciplinario de prueba';
  const longToken = 'IdentificadorFicticioSinSeparadores'.repeat(5);
  const studies = Array.from({ length: 6 }, (_, index) => ({
    ...files[1],
    id: `lab-${index}`,
    description: JSON.stringify({
      title: index === 0 ? title : index === 1 ? longToken : `Estudio ficticio ${index}`,
      date: `2026-11-2${8 - index}`,
      types: ['Laboratorio'],
      biomarkers: [
        { indicator: 'Indicador ficticio A', value: 10 + index, unit: 'u/L' },
        { indicator: 'Indicador ficticio B', value: 20 - index, unit: 'mg/L' },
      ],
    }),
  }));
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return query.includes('estudio-v1')
      ? route.fulfill({ json: { files: studies } })
      : route.fallback();
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#/laboratorio');
  const rows = page.locator('.lab-table-row');
  await expect(rows).toHaveCount(2);
  for (const [width, height] of [
    [320, 700],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const row of await rows.all()) {
      await expect(row.getByRole('button', { name: /Evolución de/ })).toBeVisible();
      await expect(row.getByRole('button', { name: /^Favorito:/ })).toBeVisible();
      expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    const navigation = page.getByRole('navigation', { name: 'Navegación móvil' });
    for (const control of await navigation
      .getByRole('link')
      .or(navigation.getByRole('button'))
      .all()) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
  }
  const trigger = rows.first().getByRole('button', { name: /Evolución de/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Indicador ficticio A' });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('group', { name: /Evolución temporal/ })).toBeVisible();
  await dialog.getByLabel('Período').selectOption('3a');
  await expect(dialog.getByLabel('Período')).toHaveValue('3a');
  await dialog.getByLabel('Período').selectOption('all');
  const history = dialog.locator('.lab-history > li');
  await expect(history).toHaveCount(6);
  await history.first().getByRole('button', { name: 'Informe' }).click();
  const report = page.getByRole('dialog', { name: title });
  await expect(report).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(report).toBeHidden();
  if (await dialog.isVisible()) await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('abre los filtros avanzados de Biblioteca en escritorio', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1024 });
  await page.goto('/#/cronologia');
  await openLibraryFilters(page);
  const filters = page.getByRole('search', { name: 'Filtrar estudios' });
  await expect(filters).toBeVisible();
  const controls = await filters.getByRole('combobox').all();
  expect(controls).toHaveLength(4);
  const boxes = await Promise.all(controls.map(control => control.boundingBox()));
  expect(new Set(boxes.map(box => box?.y)).size).toBe(1);
  await expect(page.locator('.library-table .study-title').first()).toHaveText(
    'Mamografía bilateral'
  );
});

test('las fichas comparables comparten ancho y tipografía en el directorio y seguimiento', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Compara el ancho de las grillas de escritorio');
  await page.setViewportSize({ width: 1024, height: 860 });
  await page.goto('/?sin-sesion');
  await page.locator('#enter-demo').click();

  const measurements = [];
  for (const [view, selector, title] of [
    ['portales', '.portal-card', '.portal-card-title h3'],
    ['medicos', '.portal-card', '.portal-card-title h4'],
    ['operaciones', '.operation-card', '.operation-title h3'],
    ['turnos', '.appointment-card', '.appointment-card-top h4'],
    ['turnos', '.event-card', '.event-title'],
  ]) {
    await navigateTo(page, view!);
    if (selector === '.event-card')
      await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
    const card = page.locator(selector!).first();
    await expect(card).toBeVisible();
    const width = (await card.boundingBox())!.width;
    if (view === 'turnos') measurements.push(width);
    await expect(card.locator(title!)).toHaveCSS('font-size', '15px');
  }
  for (const width of measurements) expect(width).toBeCloseTo(measurements[0]!, 0);
});

test('distribuye Turnos y Operaciones según el ancho útil y la cantidad de fichas', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Mide una matriz de anchos CSS sobre el mismo navegador de escritorio');
  let quantity = 1;
  const longName = 'SeguimientoInterdisciplinarioFicticio'.repeat(3);
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const marker = ['operacion-v1', 'turno-v1', 'evento-medico-v1'].find(value =>
      query.includes(`'${value}'`)
    );
    if (!marker) return route.fallback();
    const records = Array.from({ length: quantity }, (_, index) => {
      const date = `2099-05-0${index + 1}`;
      const description =
        marker === 'operacion-v1'
          ? {
              name: index % 2 ? longName : `Operación ficticia ${index}`,
              date,
              notes: index % 2 ? 'Nota de ejemplo para seguimiento. '.repeat(4) : '',
            }
          : marker === 'evento-medico-v1'
            ? {
                kind: index % 2 ? 'prescription' : 'consultation',
                date,
                doctor: index % 2 ? longName : `Profesional ficticio ${index}`,
                notes: 'Nota de seguimiento.',
                studyIds: ['study-1'],
              }
            : {
                professional: index % 2 ? longName : `Profesional ficticio ${index}`,
                date,
                time: '10:30',
                timeZone: 'America/Argentina/Buenos_Aires',
                status: 'scheduled',
                cost: null,
                coverage: null,
                studyIds: index % 2 ? [] : ['study-1'],
                location: index % 2 ? 'Consultorio ficticio de seguimiento' : '',
              };
      return {
        id: `${marker}-${index}`,
        version: '1',
        mimeType: 'application/json',
        appProperties: { misEstudios: marker },
        description: JSON.stringify(description),
      };
    });
    return route.fulfill({ json: { files: records } });
  });

  for (const count of [1, 2, 4, 7]) {
    quantity = count;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?fichas=${count}`);
    for (const [view, selector, footer] of [
      ['turnos', '.appointment-list', '.appointment-actions'],
      ['operaciones', '.operation-grid', '.operation-card-foot'],
    ] as const) {
      await navigateTo(page, view);
      const grid = page.locator(selector);
      const cards = grid.locator(':scope > li');
      await expect(cards).toHaveCount(count);
      const eventCards = page.locator('#events-list > li');
      if (view === 'turnos') {
        await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
        await expect(eventCards).toHaveCount(count);
        await page.getByRole('button', { name: 'Próximos' }).click();
      }
      await page.evaluate(() => document.fonts.ready.then(() => true));
      for (const [width, height] of [
        [390, 844],
        [768, 1024],
        [1025, 768],
        [1440, 900],
        [1920, 1080],
      ] as const) {
        await page.setViewportSize({ width, height });
        const { available, gap } = await grid.evaluate(element => ({
          available: element.getBoundingClientRect().width,
          gap: parseFloat(getComputedStyle(element).columnGap),
        }));
        const items = await cards.evaluateAll(
          (nodes, selector) =>
            nodes.map(node => {
              const box = node.getBoundingClientRect();
              const foot = node.querySelector(selector)?.getBoundingClientRect();
              return {
                top: box.top,
                bottom: box.bottom,
                width: box.width,
                height: box.height,
                overflow: node.scrollWidth - node.clientWidth,
                footerBottom: foot?.height ? foot.bottom : undefined,
              };
            }),
          footer
        );
        const firstRow = items.filter(item => item.top === items[0]!.top);
        const tracks = Math.max(1, Math.floor((available + gap) / (368 + gap)));
        const expectedColumns = Math.min(tracks, count);
        const trackWidth = (available - gap * (tracks - 1)) / tracks;
        expect(firstRow).toHaveLength(expectedColumns);
        if (view === 'operaciones' && expectedColumns > 1) {
          expect(new Set(firstRow.map(item => item.height)).size).toBeGreaterThan(1);
        }
        if (view === 'turnos') {
          await page.getByRole('button', { name: 'Órdenes y recetas' }).click();
          const events = await eventCards.evaluateAll(nodes =>
            nodes.map(node => {
              const { top, width } = node.getBoundingClientRect();
              return { top, width, overflow: node.scrollWidth - node.clientWidth };
            })
          );
          expect(events.filter(event => event.top === events[0]!.top)).toHaveLength(
            expectedColumns
          );
          for (const event of events) {
            expect(event.width).toBeCloseTo(trackWidth, 1);
            expect(event.overflow).toBe(0);
          }
          await expect(eventCards.first().getByRole('button', { name: 'Editar' })).toHaveCSS(
            'height',
            width <= 720 ? '44px' : '36px'
          );
          await page.getByRole('button', { name: 'Próximos' }).click();
          if (count >= 2 && width >= 1440) {
            const appointmentFooter = grid.locator('.appointment-actions:has(button)').first();
            await expect(appointmentFooter).toHaveCSS('padding-top', '6px');
          }
        }
        for (const item of items) {
          expect(item.width).toBeCloseTo(trackWidth, 1);
          expect(item.overflow).toBe(0);
          if (item.footerBottom !== undefined)
            expect(item.footerBottom).toBeLessThanOrEqual(item.bottom);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      if (count === 7 && view === 'turnos') {
        const withDocs = cards
          .filter({ has: page.getByRole('button', { name: 'Documentos' }) })
          .first();
        await withDocs.getByRole('button', { name: 'Documentos' }).click();
        await expect(page.getByRole('dialog', { name: 'Documentos' })).toBeVisible();
        await page.keyboard.press('Escape');
        await withDocs.getByRole('button', { name: /^Ver turno de/ }).click();
        await expect(page.getByRole('dialog', { name: 'Detalle del turno' })).toBeVisible();
        await page.keyboard.press('Escape');
      }
      if (count === 7 && view === 'operaciones') {
        await cards.first().locator('.directory-actions-trigger').click();
        await cards.first().getByRole('button', { name: 'Editar' }).click();
        await expect(page.getByRole('dialog', { name: 'Editar operación' })).toBeVisible();
        await page.keyboard.press('Escape');
        await cards.first().getByRole('button', { name: 'Vincular estudios' }).click();
        await expect(page.locator('#operation-detail-title')).toBeVisible();
      }
    }
  }
});

for (const populated of [true, false]) {
  test(`muestra la actividad en el Resumen inicial ${populated ? 'con datos largos' : 'con el archivo vacío'}`, async ({
    page,
    browserName,
  }) => {
    const longMedication = 'MedicamentoFicticioConNombreExtenso'.repeat(2);
    const longOperation = 'ProcedimientoInterdisciplinarioFicticio'.repeat(2);
    await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
      if (!populated) return route.fulfill({ json: { files: [] } });
      const query = new URL(route.request().url()).searchParams.get('q') ?? '';
      const records = {
        'operacion-v1': { name: longOperation, date: '2026-10-12' },
        'perfil-v1': {
          regularMedications: [{ name: longMedication }, { name: 'Otro medicamento ficticio' }],
        },
        'turno-v1': {
          professional: 'Profesional de prueba',
          date: '2099-05-01',
          time: '10:30',
          timeZone: 'America/Argentina/Buenos_Aires',
          status: 'scheduled',
          cost: null,
          coverage: null,
        },
      };
      const marker = (Object.keys(records) as (keyof typeof records)[]).find(value =>
        query.includes(`'${value}'`)
      );
      if (!marker) return route.fallback();
      return route.fulfill({
        json: {
          files: [
            {
              id: marker,
              version: '1',
              mimeType: 'application/json',
              appProperties: { misEstudios: marker },
              description: JSON.stringify(records[marker]),
            },
          ],
        },
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const activity = page.getByRole('heading', { name: 'Actividad de salud' });
    const kpis = page.locator('.kpi-card');
    await expect(kpis).toHaveCount(populated ? 4 : 0);
    if (populated) {
      await expect(kpis.filter({ hasText: 'Medicamentos actuales' })).toContainText(longMedication);
      await expect(kpis.filter({ hasText: 'Operaciones' })).toContainText(longOperation);
      await expect(page.getByText('Profesional de prueba', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText('No hay turnos próximos.')).toBeVisible();
      await expect(
        page.getByText('Todavía no hay actividad de salud en este período.')
      ).toBeVisible();
    }
    await page.getByRole('heading', { name: 'Próximo turno' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('heading', { name: 'Próximo turno' })).toBeInViewport();
    await expect(activity).toBeVisible();
    await page.setViewportSize({ width: 320, height: 700 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    for (const card of await kpis.all()) {
      await expect(card.locator('.kpi-label')).toHaveCSS('font-size', '12px');
      expect(await card.evaluate(element => element.scrollWidth === element.clientWidth)).toBe(
        true
      );
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    if (browserName === 'chromium' && populated) {
      await kpis.first().getByRole('button').focus();
      await page.keyboard.press('Tab');
      await expect(kpis.nth(1).getByRole('button')).toBeFocused();
      await expect(kpis.nth(1)).toHaveCSS('outline-style', 'solid');
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    const chart = (await page.locator('.chart-card').boundingBox())!;
    const recent = (await page.getByRole('heading', { name: 'Próximo turno' }).boundingBox())!;
    expect(chart.y).toBeGreaterThan(recent.y);
    if (populated) expect(chart.y).toBeGreaterThan((await kpis.last().boundingBox())!.y);
  });
}

test('mantiene títulos principales legibles en los directorios y seguimiento', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  for (const [view, heading] of [
    ['medicos', '.portals-head h2'],
    ['portales', '.portals-head h2'],
    ['operaciones', '.operations-head h2'],
    ['turnos', '.appointments-head h2'],
    ['episodios', '.episodes-head h2'],
    ['laboratorio', '.laboratory-head h2'],
    ['historia', '.clinical-timeline-head h2'],
    ['perfil', '.health-profile-head h2'],
  ] as const) {
    await navigateTo(page, view);
    await expect(page.locator(heading)).toHaveCSS('font-size', '24px');
  }
});

test('alinea botones, tarjetas de turnos y resultados de laboratorio en móvil', async ({
  page,
}) => {
  const labStudy = {
    id: 'study-lab-1',
    version: '1',
    modifiedTime: '2026-11-27T00:00:00Z',
    trashed: false,
    mimeType: 'application/pdf',
    appProperties: { misEstudios: 'estudio-v1' },
    description: JSON.stringify({
      title: 'Análisis de laboratorio',
      specialty: 'Clínica médica',
      date: '2026-11-27',
      types: ['Laboratorio'],
      doctor: 'Dr. Guzmán',
      portal: 'Laboratorio Central',
      viewer: '',
      reportName: 'lab.pdf',
      hasPdf: true,
      biomarkers: [
        { indicator: 'URICEMIA', value: 5.3, unit: 'mg/dL', reference: '2,0 a 6,2' },
        { indicator: 'CLORO PLASMATICO', value: 105, unit: 'mEq/L', reference: '90,0 a 116,0' },
        {
          indicator: 'CREATININA PLASMATICA ENDOGENA',
          value: 0.9,
          unit: 'mg/dL',
          reference: 'Hasta 1,30',
        },
        { indicator: 'POTASIO PLASMATICO', value: 3.6, unit: 'mEq/L', reference: '3,5 a 5,0' },
        { indicator: 'SODIO PLASMATICO', value: 138.7, unit: 'mEq/L', reference: '135,0 a 150,0' },
      ],
    }),
  };
  const completedAppointment = {
    id: 'turno-mobile-1',
    version: '1',
    mimeType: 'application/json',
    appProperties: { misEstudios: 'turno-v1' },
    description: JSON.stringify({
      professional: 'Guzmán, Eduardo',
      specialty: 'Inmunología',
      date: '2026-12-11',
      time: '18:45',
      timeZone: 'America/Argentina/Buenos_Aires',
      location: 'Céspedes 2646, 7A. Colegiales',
      reason: 'Llevarle los resultados de los estudios de sangre',
      status: 'completed',
      cost: 150000,
      coverage: 'partial',
      reimbursementStatus: 'pending',
      studyIds: ['study-lab-1'],
    }),
  };
  await page.route('https://www.googleapis.com/drive/v3/files?**', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    if (query.includes("'estudio-v1'")) return route.fulfill({ json: { files: [labStudy] } });
    if (query.includes("'turno-v1'"))
      return route.fulfill({ json: { files: [completedAppointment] } });
    return route.fulfill({ json: { files: [] } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#resumen')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const resumenButtons = page.locator('.summary-home > .resumen-actions > .button');
  await expect(resumenButtons).toHaveCount(4);
  const resumenBoxes = await Promise.all((await resumenButtons.all()).map(b => b.boundingBox()));
  for (const box of resumenBoxes) {
    expect(box!.width).toBeCloseTo(resumenBoxes[0]!.width, 0);
    expect(box!.height).toBeCloseTo(resumenBoxes[0]!.height, 0);
  }
  expect(new Set(resumenBoxes.map(b => Math.round(b!.x))).size).toBe(2);
  expect(new Set(resumenBoxes.map(b => Math.round(b!.y))).size).toBe(2);

  const periodTabs = page.locator('.resumen-period-tabs .summary-tab');
  await expect(periodTabs).toHaveCount(3);
  const periodBoxes = await Promise.all((await periodTabs.all()).map(b => b.boundingBox()));
  for (const box of periodBoxes) {
    expect(box!.width).toBeCloseTo(periodBoxes[0]!.width, 0);
    expect(box!.height).toBeCloseTo(periodBoxes[0]!.height, 0);
    expect(box!.height).toBeLessThanOrEqual(36);
  }
  const activeStyle = await periodTabs.nth(0).evaluate(el => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderColor };
  });
  const idleStyle = await periodTabs.nth(1).evaluate(el => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderColor };
  });
  expect(activeStyle.bg).not.toBe(idleStyle.bg);
  expect(activeStyle.border).not.toBe(idleStyle.border);
  await periodTabs.nth(1).click();
  await expect(periodTabs.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(periodTabs.nth(1)).toHaveCSS('background-color', activeStyle.bg);
  await expect(periodTabs.nth(1)).toHaveCSS('border-color', activeStyle.border);

  await navigateTo(page, 'turnos');
  const tabButtons = page.locator('.appointments .appointment-tabs .button');
  await expect(tabButtons).toHaveCount(4);
  const tabBoxes = await Promise.all((await tabButtons.all()).map(b => b.boundingBox()));
  for (const box of tabBoxes) {
    expect(box!.width).toBeCloseTo(tabBoxes[0]!.width, 0);
    expect(box!.height).toBeCloseTo(tabBoxes[0]!.height, 0);
  }

  const switchButtons = page.locator('.appointments .appointment-view-switch .button');
  await expect(switchButtons).toHaveCount(2);
  const switchBoxes = await Promise.all((await switchButtons.all()).map(b => b.boundingBox()));
  expect(switchBoxes[1]!.width).toBeCloseTo(switchBoxes[0]!.width, 0);
  expect(switchBoxes[1]!.height).toBeCloseTo(switchBoxes[0]!.height, 0);

  await page.getByRole('button', { name: 'Consultas anteriores' }).click();
  const card = page.locator('.appointment-card').first();
  await expect(card).toBeVisible();
  const dateBox = (await card.locator('.appointment-date').boundingBox())!;
  const headingBox = (await card.locator('.appointment-card-top h4').boundingBox())!;
  const statusBox = (await card.locator('.appointment-card-top .status-pill').boundingBox())!;
  const detailsBox = (await card.locator('.appointment-card-details').boundingBox())!;
  const editBox = (await card.getByRole('button', { name: 'Editar consulta' }).boundingBox())!;
  const docsBox = (await card.getByRole('button', { name: 'Documentos' }).boundingBox())!;
  expect(statusBox.y).toBeLessThan(headingBox.y + headingBox.height);
  expect(detailsBox.x).toBeCloseTo(dateBox.x, 0);
  expect(editBox.x).toBeCloseTo(dateBox.x, 0);
  expect(docsBox.x - (editBox.x + editBox.width)).toBeGreaterThanOrEqual(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await navigateTo(page, 'cronologia');
  await page.getByRole('button', { name: 'Ver detalle de Análisis de laboratorio' }).click();
  const dialog = page.locator('.study-detail-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ver resultados de laboratorio' }).click();
  await expect(dialog.getByRole('heading', { name: 'Resultados de laboratorio' })).toBeVisible();

  const headerButtons = dialog.locator('.study-results-actions .button');
  await expect(headerButtons).toHaveCount(2);
  const headerBoxes = await Promise.all((await headerButtons.all()).map(b => b.boundingBox()));
  expect(headerBoxes[1]!.width).toBeCloseTo(headerBoxes[0]!.width, 0);
  expect(headerBoxes[1]!.height).toBeCloseTo(headerBoxes[0]!.height, 0);
  const titleBox = (await dialog
    .getByRole('heading', { name: 'Resultados de laboratorio' })
    .boundingBox())!;
  expect(titleBox.y - (headerBoxes[0]!.y + headerBoxes[0]!.height)).toBeGreaterThanOrEqual(10);

  const evoButtons = dialog.locator('.study-results-group li > .button');
  await expect(evoButtons).toHaveCount(5);
  const evoBoxes = await Promise.all((await evoButtons.all()).map(b => b.boundingBox()));
  const firstRight = evoBoxes[0]!.x + evoBoxes[0]!.width;
  for (let i = 0; i < evoBoxes.length; i++) {
    expect(evoBoxes[i]!.x + evoBoxes[i]!.width).toBeCloseTo(firstRight, 0);
    if (i > 0) {
      expect(
        evoBoxes[i]!.y - (evoBoxes[i - 1]!.y + evoBoxes[i - 1]!.height)
      ).toBeGreaterThanOrEqual(16);
    }
  }
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
});
