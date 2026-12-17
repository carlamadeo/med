import {expect, test, type Page} from '@playwright/test';

const longType = 'Ecografía ficticia de seguimiento interdisciplinario';
const longDoctor = 'Profesional ficticio de seguimiento interdisciplinario';
const longInstitution = 'Institución ficticia de diagnóstico interdisciplinario';

function record(marker: string, id: string, description: object) {
    return {id, version: '1', trashed: false, mimeType: 'application/json',
        appProperties: {misEstudios: marker}, description: JSON.stringify(description)};
}

const files = {
    'estudio-v1': [
        record('estudio-v1', 'estudio-ficticio', {title: 'Informe ficticio de seguimiento', date: '2025-08-19',
            types: [longType], doctor: longDoctor, portal: longInstitution, specialty: 'Diagnóstico por imágenes'}),
        record('estudio-v1', 'segundo-estudio', {title: 'Control ficticio', date: '2026-08-19',
            types: ['Laboratorio'], doctor: 'Profesional de prueba', portal: 'Centro de prueba', specialty: 'Clínica general'}),
    ],
    'evento-medico-v1': [record('evento-medico-v1', 'consulta-ficticia', {
        date: '2026-08-20', doctor: 'Profesional de consulta ficticia', kind: 'consultation',
    })],
    'operacion-v1': [record('operacion-v1', 'operacion-ficticia', {
        date: '2026-08-20', name: 'Operación ficticia de prueba',
    })],
    'turno-v1': [record('turno-v1', 'turno-ficticio', {
        date: '2099-08-20', time: '10:30', timeZone: 'UTC', professional: 'Profesional de turno ficticio',
        status: 'scheduled', coverage: null, cost: null,
    })],
};

type Marker = keyof typeof files;

async function mockArchive(page: Page, mode?: (marker: Marker) => 'error' | 'empty' | undefined) {
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === 'http://localhost:4189') return route.continue();
        if (url.hostname === 'accounts.google.com') return route.fulfill({body: ''});
        if (url.hostname !== 'www.googleapis.com') return route.abort();
        if (url.pathname === '/drive/v3/about') {
            return route.fulfill({json: {user: {me: true, permissionId: 'cuenta-ficticia'}}});
        }
        if (url.pathname === '/drive/v3/files') {
            const query = url.searchParams.get('q') ?? '';
            const marker = (Object.keys(files) as Marker[]).find(key => query.includes(`'${key}'`));
            const state = marker && mode?.(marker);
            if (state === 'error') return route.fulfill({status: 503, json: {error: {message: 'Falla ficticia'}}});
            return route.fulfill({json: {files: marker && state !== 'empty' ? files[marker] : []}});
        }
        return route.fulfill({status: 404, body: ''});
    });
    await page.addInitScript(() => {
        sessionStorage.setItem('mis-estudios:drive-session:123-test.apps.googleusercontent.com',
            JSON.stringify({accessToken: 'synthetic-token', expires: Date.now() + 3600000}));
        localStorage.setItem('mis-estudios-onboarding-seen', 'true');
    });
}

test.use({serviceWorkers: 'block'});

for (const scenario of [
    {marker: 'evento-medico-v1', route: 'turnos', heading: 'Consultas y recetas sin turno',
        resource: 'consultas y recetas sin turno', empty: 'Todavía no hay consultas ni recetas sin turno.',
        restored: 'Profesional de consulta ficticia', unaffected: 'Profesional de turno ficticio'},
    {marker: 'operacion-v1', route: 'operaciones', heading: 'Operaciones',
        resource: 'operaciones', empty: 'Todavía no hay operaciones guardadas.',
        restored: 'Operación ficticia de prueba', unaffected: ''},
] as const) {
    test(`recupera ${scenario.resource} después de un fallo aislado`, async ({page}) => {
        let state: 'error' | 'empty' | undefined = 'error';
        await mockArchive(page, marker => marker === scenario.marker ? state : undefined);
        await page.goto('/#/' + scenario.route);

        if (scenario.route === 'turnos') {
            await page.getByRole('button', {name: 'Órdenes y recetas'}).click();
        }
        const section = page.getByRole('region', {name: scenario.heading, exact: true});
        const warning = section.getByRole('status').filter({hasText: `No se pudieron actualizar las ${scenario.resource}`});
        const retry = section.getByRole('button', {name: 'Reintentar'});
        await expect(warning).toBeVisible();
        await expect(section.getByText(scenario.empty)).toHaveCount(0);
        if (scenario.unaffected) {
            await page.getByRole('button', {name: 'Próximos', exact: true}).click();
            await expect(page.getByText(scenario.unaffected, {exact: true})).toBeVisible();
            await page.getByRole('button', {name: 'Órdenes y recetas'}).click();
            await expect(warning).toBeVisible();
        }

        await page.goto('/#/historia');
        await expect(page.getByRole('status').filter({hasText: `No se pudieron actualizar las ${scenario.resource}`})).toBeVisible();
        await expect(page.getByText('Informe ficticio de seguimiento', {exact: true})).toBeVisible();
        await page.goto('/#/' + scenario.route);
        if (scenario.route === 'turnos') {
            await page.getByRole('button', {name: 'Órdenes y recetas'}).click();
        }
        await expect(warning).toBeVisible();
        state = undefined;
        await retry.focus();
        await retry.press('Enter');
        await expect(warning).toHaveCount(0);
        await expect(section.getByText(scenario.restored, {exact: true})).toBeVisible();
        await expect(section.getByRole('heading', {name: scenario.heading, exact: true})).toBeFocused();

        state = 'error';
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(warning).toBeVisible();
        await expect(section.getByText(scenario.restored, {exact: true})).toBeVisible();

        state = 'empty';
        await retry.click();
        await expect(section.getByRole('status').filter({hasText: scenario.empty})).toBeVisible();
        await expect(section.getByRole('button', {name: 'Reintentar'})).toHaveCount(0);
    });
}

test('identifica los cuatro filtros en móvil y permite restablecer una selección larga', async ({page, hasTouch}) => {
    let emptyArchive = false;
    await mockArchive(page, marker => emptyArchive && marker === 'estudio-v1' ? 'empty' : undefined);
    await page.setViewportSize({width: 320, height: 700});
    await page.goto('/#/cronologia');
    await page.getByRole('button', {name: 'Filtros', exact: true}).click();
    const filters = page.getByRole('search', {name: 'Filtrar estudios'});
    const type = filters.getByRole('combobox', {name: 'Filtrar por tipo de estudio'});
    const doctor = filters.getByRole('combobox', {name: 'Filtrar por profesional'});
    const specialty = filters.getByRole('combobox', {name: 'Filtrar por especialidad'});
    const table = page.locator('.library-table');
    const title = table.locator('.study-title');
    const captions = ['Tipo de estudio', 'Año', 'Profesional', 'Especialidad'];

    for (const [width, height] of [[320, 700], [390, 844]] as const) {
        await page.setViewportSize({width, height});
        for (const caption of captions) await expect(filters.getByText(caption, {exact: true})).toBeVisible();
        expect(await table.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.setViewportSize({width: 320, height: 700});
    if (hasTouch) {
        await type.tap();
        await filters.getByRole('option', {name: new RegExp(longType)}).tap();
    } else {
        await type.press('Enter');
        const search = filters.getByRole('textbox', {name: 'Filtrar o agregar tipo de estudio'});
        await search.fill('Ecografía');
        await search.press('ArrowDown');
        await search.press('Enter');
    }
    await expect(type).toBeFocused();
    await expect(type).toContainText(longType);
    await filters.getByRole('combobox', {name: 'Filtrar por año'}).selectOption('2025');
    await doctor.focus();
    await doctor.selectOption(longDoctor);
    await expect(doctor).toBeFocused();
    await expect(doctor).toHaveAttribute('data-active', 'true');
    await expect(title).toHaveText(['Informe ficticio de seguimiento']);
    for (const caption of captions) await expect(filters.getByText(caption, {exact: true})).toBeVisible();
    expect(await filters.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
    expect(await table.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.setViewportSize({width: 390, height: 844});
    await specialty.selectOption('Clínica general');
    await expect(page.getByRole('heading', {name: 'No hay resultados'})).toBeVisible();
    const clear = page.getByRole('button', {name: 'Limpiar filtros'});
    if (hasTouch) await clear.tap();
    else await clear.press('Enter');
    await expect(doctor).toHaveValue('');
    await expect(specialty).toHaveValue('');
    await expect(type).toBeFocused();
    for (const caption of captions) await expect(filters.getByText(caption, {exact: true})).toBeVisible();
    await expect(title).toHaveCount(2);

    emptyArchive = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('heading', {name: 'Tu archivo empieza acá'})).toBeVisible();
    await expect(filters).toHaveCount(0);
});
