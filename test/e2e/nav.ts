import {expect, type Page} from '@playwright/test';

/**
 * Navigate through the sidebar. On narrow viewports the sidebar is off-canvas, so the menu has to
 * be opened before the item becomes visible.
 */
export async function navigateTo(page: Page, view: string): Promise<void> {
    const item = page.locator(`#nav-${view}`);
    const menu = page.getByRole('button', {name: 'Abrir menú'});
    // After a reload, the signed-in navigation may still be mounting.
    await expect(item.or(menu).filter({visible: true}).first()).toBeVisible();
    if (await menu.isVisible() && await menu.getAttribute('aria-expanded') !== 'true') {
        await menu.click();
        await expect(menu).toHaveAttribute('aria-expanded', 'true');
    }
    await item.click();
    if (await menu.isVisible()) await expect(menu).toHaveAttribute('aria-expanded', 'false');
}

/** Open the filter disclosure only when the compact layout uses it. */
export async function openLibraryFilters(page: Page): Promise<void> {
    await expect(page.locator('.library-controls')).toBeVisible();
    const toggle = page.getByRole('button', {name: 'Filtros', exact: true});
    const filters = page.getByRole('search', {name: 'Filtrar estudios'});
    await expect(toggle.or(filters).filter({visible: true}).first()).toBeVisible();
    if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') {
        await toggle.click();
    }
}
