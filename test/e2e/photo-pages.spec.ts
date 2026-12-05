import {expect, test} from '@playwright/test';

test('crops and lightens a photo before creating an ordered, readable PDF', async ({page, isMobile}) => {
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
        if (spec.type === 'image/png') {
            context.fillStyle = '#777';
            context.fillRect(0, 0, 320, 800);
            context.fillStyle = '#151515';
            context.fillRect(40, 400, 240, 4);
        }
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
    await pages.getByRole('button', {name: 'Editar segunda.png'}).click();
    const photoEditor = page.getByRole('dialog', {name: 'Editar foto'});
    const corner = photoEditor.getByRole('button', {name: 'Esquina superior izquierda'});
    await expect(corner).toBeVisible();
    await expect(photoEditor.locator('.photo-crop-outline polygon')).toBeVisible();
    const photoBounds = (await photoEditor.getByRole('img', {name: 'Foto original'}).boundingBox())!;
    const cornerBounds = (await corner.boundingBox())!;
    expect(Math.abs(cornerBounds.x + cornerBounds.width / 2 - photoBounds.x)).toBeLessThan(1);
    await expect(photoEditor.locator('.photo-crop-loupe')).toHaveCount(0);
    await page.mouse.move(photoBounds.x, photoBounds.y);
    await page.mouse.down();
    await page.mouse.move(photoBounds.x + photoBounds.width * 0.02, photoBounds.y + photoBounds.height * 0.01, {steps: 3});
    await expect(photoEditor.locator('.photo-crop-loupe')).toBeVisible();
    await page.mouse.up();
    await expect(photoEditor.locator('.photo-crop-loupe')).toHaveCount(0);
    await corner.press('ArrowDown');
    await photoEditor.getByRole('button', {name: 'Ver resultado'}).click();
    const preview = photoEditor.getByLabel('Vista previa de la foto editada');
    await expect(preview).toHaveAttribute('aria-busy', 'false');
    const measure = () => preview.evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext('2d')!;
        return {
            paper: context.getImageData(canvas.width / 4, canvas.height / 4, 1, 1).data[0]!,
            ink: Math.min(...Array.from({length: 16}, (_, offset) =>
                context.getImageData(canvas.width / 4, canvas.height / 2 - 8 + offset, 1, 1).data[0]!)),
        };
    });
    const original = await measure();
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeLessThan(640);
    await photoEditor.getByRole('checkbox', {name: 'Reducir sombras'}).check();
    await expect(preview).toHaveAttribute('aria-busy', 'false');
    await expect.poll(async () => (await measure()).paper).toBeGreaterThan(original.paper + 50);
    expect((await measure()).ink).toBeLessThan(65);
    await photoEditor.getByRole('button', {name: 'Aplicar cambios'}).click();
    await expect(photoEditor).toBeHidden();
    const editBtn = pages.getByRole('button', {name: 'Editar segunda.png'});
    if (!isMobile) await expect(editBtn).toBeFocused();
    await expect(pages.getByRole('listitem').first()).toContainText('Editada (recorte y menos sombras)');
    await editBtn.click();
    await expect(photoEditor.getByRole('checkbox', {name: 'Reducir sombras'})).toBeChecked();
    await photoEditor.getByRole('button', {name: 'Restablecer'}).click();
    await photoEditor.getByRole('button', {name: 'Cerrar'}).click();
    await expect(photoEditor).toBeHidden();
    await expect(editor).toBeVisible();
    await editor.getByRole('button', {name: 'Crear PDF de 2 páginas'}).click();
    await expect(editor.locator('#selected-report')).toContainText('Informe - 2 páginas.pdf');
    await expect(editor.locator('#detection')).toHaveAttribute('data-state', 'review', {timeout: 30000});
    // The side-by-side document viewer is desktop-only.
    if (isMobile) return;
    await editor.getByRole('button', {name: 'Ver documento al lado'}).click();
    const firstPdfPage = editor.getByRole('img', {name: 'Informe - 2 páginas.pdf, página 1'});
    await expect(firstPdfPage).toBeVisible();
    const brightness = await firstPdfPage.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 40;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0, 40, 40);
        return context.getImageData(12, 10, 1, 1).data[0]!;
    });
    expect(brightness).toBeGreaterThan(190);
    await editor.getByRole('button', {name: 'Siguiente', exact: true}).click();
    await expect(editor.getByRole('img', {name: 'Informe - 2 páginas.pdf, página 2'})).toBeVisible();
});
