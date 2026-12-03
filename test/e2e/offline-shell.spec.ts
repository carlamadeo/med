import {expect, test} from '@playwright/test';
import {navigateTo} from './nav';
import {pdf} from './pdf-fixture';

test('the application shell reloads offline without caching Drive responses', async ({page, context}) => {
    await page.goto('./');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain('/med/sw.js');
    await page.reload();
    await expect(page.getByRole('heading', {name: 'Mis estudios', level: 1})).toBeVisible();
    expect(await page.evaluate(async () => (await fetch('./vendor/pdf/pdf.min.mjs')).ok)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', {name: 'Mis estudios', level: 1})).toBeVisible();
    expect(await page.evaluate(async () => (await fetch('./vendor/pdf/pdf.min.mjs')).ok)).toBe(true);
    const manifest = await page.evaluate(async () => {
        const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
        return (await fetch(href)).json();
    });
    expect(manifest).toMatchObject({display: 'standalone', start_url: './', scope: './'});
    const icon = page.locator('link[rel="apple-touch-icon"]');
    await expect(icon).toHaveAttribute('href', /apple-touch-icon\.png$/);
    const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await caches.open(name)).keys()))).flat().map((request) => request.url));
    expect(cached).toContain(new URL('./apple-touch-icon.png', page.url()).href);
    expect(cached.every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
});

for (const kind of ['text PDF', 'scanned PDF', 'JPEG'] as const) {
    test(`the production editor reads a ${kind} under the deployed subpath`, async ({page}) => {
        await page.addInitScript(() => localStorage.setItem('mis-estudios-onboarding-seen', 'true'));
        await page.goto('./');
        await page.getByRole('button', {name: 'Probar en modo local (sin cuenta)'}).click();
        await navigateTo(page, 'cronologia');
        await page.getByRole('button', {name: 'Agregar estudio'}).click();
        const editor = page.getByRole('dialog', {name: 'Agregar estudio'});
        const input = editor.getByLabel('Seleccionar archivo');
        const pageObjects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        ];

        if (kind === 'text PDF') {
            const text = 'BT /F1 16 Tf 50 750 Td (Estudio: Ecografia) Tj 0 -30 Td (Fecha: 18/03/2024) Tj 0 -30 Td (Medico: Dra. Ana Perez) Tj 0 -30 Td (Informe sintetico de control para pruebas de lectura.) Tj ET';
            const report = pdf([
                ...pageObjects,
                '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
                '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
                `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
            ]);
            await input.setInputFiles({name: 'informe.pdf', mimeType: 'application/pdf', buffer: Buffer.from(report, 'base64')});
        } else {
            const jpeg = await page.evaluate(() => {
                const canvas = Object.assign(document.createElement('canvas'), {width: 1200, height: 800});
                const context = canvas.getContext('2d')!;
                context.fillStyle = 'white';
                context.fillRect(0, 0, canvas.width, canvas.height);
                context.fillStyle = 'black';
                context.font = '40px Arial';
                ['Estudio: Ecografia', 'Fecha: 18/03/2024', 'Medico: Dra. Ana Perez'].forEach((line, index) => context.fillText(line, 70, 100 + index * 90));
                return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
            });
            const image = Buffer.from(jpeg, 'base64');
            if (kind === 'JPEG') {
                await input.setInputFiles({name: 'informe.jpg', mimeType: 'image/jpeg', buffer: image});
            } else {
                const paint = 'q 595 0 0 397 0 0 cm /Im1 Do Q';
                const scan = pdf([
                    ...pageObjects,
                    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 397] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>',
                    `<< /Type /XObject /Subtype /Image /Width 1200 /Height 800 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n${image.toString('latin1')}\nendstream`,
                    `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`,
                ]);
                await input.setInputFiles({name: 'escaneo.pdf', mimeType: 'application/pdf', buffer: Buffer.from(scan, 'base64')});
            }
        }

        const suggestions = editor.getByRole('region', {name: 'Sugerencias de lectura'});
        await expect(suggestions.getByText('2024-03-18', {exact: true})).toBeVisible({timeout: 20000});
        await expect(suggestions.getByText('Ecografía', {exact: true}).first()).toBeVisible();
    });
}
