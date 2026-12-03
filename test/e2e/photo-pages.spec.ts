import {expect, test} from '@playwright/test';

test('converts ordered JPEG and PNG photos into a single readable PDF in the editor', async ({page}) => {
    await page.route('https://accounts.google.com/**', route => route.fulfill({body: '', contentType: 'text/javascript'}));
    await page.addInitScript(() => localStorage.setItem('mis-estudios-onboarding-seen', 'true'));
    await page.goto('/');
    await page.locator('#enter-demo').click();
    await page.getByRole('button', {name: 'Agregar estudio', exact: true}).first().click();
    const editor = page.getByRole('dialog', {name: 'Agregar estudio'});
    const makeImage = (spec: {type: string; color: string}) => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 800;
        const context = canvas.getContext('2d')!;
        context.fillStyle = spec.color;
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL(spec.type).split(',')[1]!;
    };
    const [jpeg, png] = await Promise.all([
        page.evaluate(makeImage, {type: 'image/jpeg', color: 'pink'}),
        page.evaluate(makeImage, {type: 'image/png', color: 'lightblue'}),
    ]);
    await editor.getByText('Crear un PDF con fotos', {exact: true}).click();
    await editor.locator('input[name="gallery-pages"]').setInputFiles([
        {name: 'primera.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64')},
        {name: 'segunda.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')},
    ]);
    const pages = editor.getByRole('list', {name: 'Páginas del PDF'});
    await expect(pages.getByRole('listitem')).toHaveCount(2);
    await pages.getByRole('button', {name: 'Subir segunda.png'}).click();
    await expect(pages.getByRole('listitem').first()).toContainText('segunda.png');
    await editor.getByRole('button', {name: 'Crear PDF de 2 páginas'}).click();
    await expect(editor.locator('#selected-report')).toContainText('Informe - 2 páginas.pdf');
    await expect(editor.locator('#detection')).toHaveAttribute('data-state', 'review', {timeout: 30000});
});
