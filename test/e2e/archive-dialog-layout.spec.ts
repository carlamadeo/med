import {readFile} from 'node:fs/promises';
import {expect, test, type Page} from '@playwright/test';
import JSZip from 'jszip';
import {navigateTo} from './nav';
import {pdf} from './pdf-fixture';

const report = Buffer.from(pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
]), 'base64');

const reports = Array.from({length: 8}, (_, index) => {
    const name = `InformeFicticioDeSeguimientoInterdisciplinarioSinSeparadoresDiagnosticoComplementarioDeLargaDuracion${index + 1}.pdf`;
    return {
        id: `informe-ficticio-${index}`, name, version: '1', trashed: false, mimeType: 'application/pdf',
        appProperties: {misEstudios: 'estudio-v1'},
        description: JSON.stringify({
            title: index === 7 ? `SeguimientoInterdisciplinarioFicticioSinSeparadores${'DiagnosticoComplementario'.repeat(4)}`
                : `Informe ficticio ${index + 1}`,
            date: `2026-08-0${index + 1}`, types: ['Laboratorio'],
            reportName: name, hasPdf: true, viewer: 'https://example.invalid/visor',
        }),
    };
});

const client = '123-test.apps.googleusercontent.com';
const sessionKey = 'mis-estudios:drive-session:' + client;

async function mockArchive(page: Page, startSignedIn = true) {
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === 'http://localhost:4189') return route.continue();
        if (url.hostname === 'accounts.google.com') return route.fulfill({
            contentType: 'text/javascript',
            body: `
                window.google = {accounts: {oauth2: {
                    initTokenClient: ({callback}) => ({requestAccessToken: () => {
                        const denied = sessionStorage.getItem('oauth-ficticio-denegado') === 'true';
                        setTimeout(() => callback(denied ? {error:'access_denied'} : {
                            access_token:'token-ficticio', expires_in:3600
                        }), 0);
                    }}),
                    hasGrantedAllScopes: (_, ...scopes) =>
                        scopes.every(scope => scope === 'https://www.googleapis.com/auth/drive.file'),
                    revoke: (_, done) => done()
                }}};
            `,
        });
        if (url.hostname !== 'www.googleapis.com') return route.abort();
        if (url.pathname === '/drive/v3/about') {
            return route.fulfill({json: {user: {me: true, permissionId: 'cuenta-ficticia'}}});
        }
        if (url.pathname === '/drive/v3/files') {
            const query = url.searchParams.get('q') ?? '';
            return route.fulfill({json: {files: query.includes("'estudio-v1'") ? reports : []}});
        }
        const selected = reports.find(({id}) => url.pathname === `/drive/v3/files/${id}`);
        if (!selected) return route.fulfill({status: 404, body: ''});
        if (url.searchParams.get('alt') === 'media') return route.fulfill({contentType: 'application/pdf', body: report});
        return route.fulfill({json: selected});
    });
    await page.addInitScript(({key, signedIn}) => {
        if (signedIn) sessionStorage.setItem(key, JSON.stringify({accessToken: 'token-ficticio', expires: Date.now() + 3600000}));
        localStorage.setItem('mis-estudios-onboarding-seen', 'true');
    }, {key: sessionKey, signedIn: startSignedIn});
}

test.use({serviceWorkers: 'block'});

for (const multiple of [false, true]) {
    test(`muestra completos los nombres largos al compartir ${multiple ? 'ocho estudios' : 'un estudio'}`, async ({page}) => {
        await mockArchive(page);
        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/#/cronologia');
        const rows = page.locator('.study-row');
        await expect(rows).toHaveCount(8);
        if (multiple) {
            await page.getByRole('button', {name: 'Seleccionar estudios'}).click();
            for (const study of await rows.getByRole('button', {name: /^Seleccionar /}).all()) await study.click();
            await page.getByRole('button', {name: 'Compartir seleccionados (8)', exact: true}).click();
        } else {
            await rows.first().getByRole('button', {name: /^Compartir SeguimientoInterdisciplinario/}).click();
        }

        const title = multiple ? 'Compartir estudios' : 'Compartir estudio';
        const dialog = page.getByRole('dialog', {name: title, exact: true});
        const body = dialog.locator('.dialog-scroll-body');
        const heading = dialog.getByRole('heading', {name: title, exact: true});
        const share = dialog.getByRole('button', {name: 'Compartir', exact: true});
        for (const [width, height] of [[320, 700], [390, 844], [667, 375]] as const) {
            await page.setViewportSize({width, height});
            const label = `${width}×${height}`;
            await expect(heading).toBeInViewport({ratio: 1});
            await expect(share).toBeInViewport({ratio: 1});
            const overflow = await body.evaluate(element => {
                const regions = [element, ...element.querySelectorAll('.share-options, .share-study-group')];
                return Math.max(...regions.map(region => region.scrollWidth - region.clientWidth));
            });
            expect(overflow, `Desborde en el selector a ${label}`).toBe(0);
            const clippedText = await body.evaluate(element => {
                const {left, right} = element.getBoundingClientRect();
                const range = document.createRange();
                return [...element.querySelectorAll('#share-copy, .share-study-heading strong, .share-study-date, .share-option-row > span')]
                    .some(node => {
                        range.selectNodeContents(node);
                        return [...range.getClientRects()].some(rect => rect.left < left || rect.right > right);
                    });
            });
            expect(clippedText, `Texto recortado en el selector a ${label}`).toBe(false);
        }
        const lastAttachment = dialog.getByRole('checkbox', {name: /Informe PDF/}).last();
        await lastAttachment.press('Space');
        await expect(lastAttachment).not.toBeChecked();
        await expect(lastAttachment).toBeInViewport({ratio: 1});
        await lastAttachment.press('Space');
        await expect(lastAttachment).toBeChecked();
        await expect(share).toBeInViewport({ratio: 1});
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    });
}

for (const nativeSharing of [true, false]) {
    test(`mantiene el título y el pie al compartir ocho informes de Biblioteca${nativeSharing ? '' : ' sin compartir nativo'}`, async ({page, hasTouch}) => {
        await mockArchive(page);
        await page.addInitScript(supported => {
            Object.defineProperties(navigator, {
                share: {value: supported ? async () => {} : undefined},
                canShare: {value: () => supported},
            });
        }, nativeSharing);
        let failOnce = true;
        await page.route('https://www.googleapis.com/drive/v3/files/*?**', route => {
            const query = new URL(route.request().url()).searchParams;
            if (!failOnce || query.get('alt') !== 'media') return route.fallback();
            failOnce = false;
            return route.fulfill({status: 503, json: {error: {message: 'Falla ficticia de descarga'}}});
        });
        await page.setViewportSize({width: 667, height: 375});
        await page.goto('/#/cronologia');
        const rows = page.locator('.study-row');
        await expect(rows).toHaveCount(8);
        await page.getByRole('button', {name: 'Seleccionar estudios'}).click();
        for (const study of await rows.getByRole('button', {name: /^Seleccionar /}).all()) await study.click();
        const trigger = page.getByRole('button', {name: 'Compartir seleccionados (8)', exact: true});
        await trigger.click();
        const dialog = page.getByRole('dialog', {name: 'Compartir estudios'});
        const heading = dialog.getByRole('heading', {name: 'Compartir estudios'});
        const share = dialog.getByRole('button', {name: 'Compartir', exact: true});
        const warning = dialog.getByRole('alert');
        if (nativeSharing) {
            await expect(warning).toContainText('No se pudo descargar el archivo');
            await expect(warning).toBeFocused();
            await expect(heading).toBeInViewport({ratio: 1});
            const retry = dialog.getByRole('button', {name: 'Reintentar', exact: true});
            await expect(retry).toBeInViewport({ratio: 1});
            await retry.click();
            await expect(warning).toBeHidden();
            await expect(share).toBeEnabled();
        } else {
            await expect(dialog.getByText('Este navegador no permite compartir los informes seleccionados.')).toBeVisible();
            await expect(share).toBeDisabled();
            expect(failOnce).toBe(true);
        }
        await expect(share).toBeInViewport({ratio: 1});
        await expect(heading).toBeInViewport({ratio: 1});
        await expect(dialog.getByRole('button', {name: /^Descargar /})).toHaveCount(0);
        await expect(dialog.getByRole('button', {name: 'Copiar enlace al visor'})).toHaveCount(0);
        const last = dialog.getByRole('checkbox', {name: /Informe PDF/}).last();
        await last.focus();
        await expect(last).toBeInViewport({ratio: 1});
        await expect(share).toBeInViewport({ratio: 1});
        await expect(heading).toBeInViewport({ratio: 1});
        expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
        if (nativeSharing) {
            if (hasTouch) await share.tap();
            else await share.press('Enter');
        } else {
            await page.keyboard.press('Escape');
        }
        await expect(dialog).toBeHidden();
    });
}

test('comparte juntos el informe y el enlace en el celular y copia el enlace en escritorio', async ({page, isMobile}) => {
    await mockArchive(page);
    await page.addInitScript(() => {
        Object.defineProperties(navigator, {
            share: {value: async (data: ShareData) => sessionStorage.setItem('share-test', JSON.stringify({
                files: data.files?.map(file => file.name), url: data.url, text: data.text,
            }))},
            canShare: {value: () => true},
            clipboard: {value: {writeText: async (text: string) => sessionStorage.setItem('copy-test', text)}},
        });
    });
    await page.goto('/#/cronologia');
    const rows = page.locator('.study-row');
    await expect(rows).toHaveCount(8);
    await rows.first().getByRole('button', {name: /^Compartir SeguimientoInterdisciplinario/}).click();
    const dialog = page.getByRole('dialog', {name: 'Compartir estudio', exact: true});
    await dialog.getByRole('checkbox', {name: 'Enlace al visor'}).check();
    const share = dialog.getByRole('button', {name: 'Compartir', exact: true});
    await expect(share).toBeEnabled();
    await share.click();
    await expect(dialog).toBeHidden();
    const result = await page.evaluate(() => ({
        share: JSON.parse(sessionStorage.getItem('share-test') ?? '{}'),
        copied: sessionStorage.getItem('copy-test'),
    }));
    expect(result.share.files).toHaveLength(1);
    expect(result.share.files[0]).toMatch(/\.pdf$/);
    expect(result.share.url).toBe(isMobile ? 'https://example.invalid/visor' : undefined);
    expect(result.copied).toBe(isMobile ? null : 'https://example.invalid/visor');
});

test('mantiene el título y las acciones de Exportar al recorrer el formulario', async ({page, browserName}, testInfo) => {
    await mockArchive(page);
    await page.setViewportSize({width: 320, height: 700});
    await page.goto('/#/cronologia');
    await expect(page.locator('.study-row')).toHaveCount(8);
    await navigateTo(page, 'export');
    const dialog = page.getByRole('dialog', {name: 'Exportar historia'});
    const title = dialog.getByRole('heading', {name: 'Exportar historia'});
    const filename = dialog.getByRole('textbox', {name: /Nombre del archivo/});
    const submit = dialog.getByRole('button', {name: 'Exportar', exact: true});
    await expect(title).toBeFocused();
    for (const [width, height] of [[320, 700], [667, 375], [1024, 768], [1025, 768]] as const) {
        await page.setViewportSize({width, height});
        await title.focus();
        await filename.scrollIntoViewIfNeeded();
        await filename.focus();
        for (const control of [title, filename, submit]) await expect(control).toBeInViewport({ratio: 1});
        expect(await dialog.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0);
    }
    await dialog.getByRole('checkbox', {name: /Archivos PDF e imágenes/}).uncheck();
    await dialog.getByRole('checkbox', {name: /Enlaces a visores/}).uncheck();
    await filename.fill('archivo-ficticio.zip');
    if (browserName !== 'chromium') {
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        return;
    }
    const download = page.waitForEvent('download');
    await submit.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('archivo-ficticio.zip');
    const target = testInfo.outputPath('archivo-ficticio.zip');
    await file.saveAs(target);
    const zip = await JSZip.loadAsync(await readFile(target));
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest.studies).toHaveLength(8);
    expect(manifest.studies.every((study: {viewer: string}) => study.viewer === '')).toBe(true);
    expect(Object.keys(zip.files).some(path => path.endsWith('.pdf'))).toBe(false);
    await expect(dialog).toBeHidden();
});

test('mantiene el acceso privado tras un rechazo y admite un retorno OAuth ficticio', async ({page}) => {
    await mockArchive(page, false);
    await page.goto('/#/cronologia');
    const connect = page.locator('#connect');
    const library = page.locator('#library');
    await expect(connect).toBeVisible();
    await expect(library).toBeHidden();
    await page.evaluate(() => sessionStorage.setItem('oauth-ficticio-denegado', 'true'));
    await connect.click();
    await expect(page.locator('#access-error')).toContainText('autorización');
    await expect(library).toBeHidden();

    await page.evaluate(() => sessionStorage.removeItem('oauth-ficticio-denegado'));
    await connect.click();
    await expect(library).toBeVisible();
    await expect(page.locator('.study-row')).toHaveCount(8);
});
