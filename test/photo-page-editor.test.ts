import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {useRef} from 'preact/hooks';
import axe from 'axe-core';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as photoImage from '@data/photo-page-image';
import {FULL_PHOTO} from '@data/photo-page-image';
import type {PhotoAdjustment} from '@data/photo-page-image';
import {PhotoPageEditor} from '@presentation/components/PhotoPageEditor';
import {useFocusTrap} from '@presentation/utils/focusTrap';

const JPEG_BYTES = new Uint8Array([255, 216, 255, 224]);

function mockEditorEnvironment() {
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (this: HTMLElement) {
        return this.closest('[hidden]') ? null : document.body;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
        const ctx = {
            canvas: this,
            fillStyle: '#fff',
            strokeStyle: '#000',
            lineWidth: 1,
            lineCap: 'butt',
            lineJoin: 'miter',
            imageSmoothingQuality: 'high',
            fillRect: vi.fn(),
            drawImage: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
            translate: vi.fn(),
            scale: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
            createImageData: (w: number, h: number) => ({
                width: w,
                height: h,
                data: new Uint8ClampedArray(w * h * 4),
                colorSpace: 'srgb',
            }) as ImageData,
            getImageData: (_sx: number, _sy: number, sw: number, sh: number) => ({
                width: sw,
                height: sh,
                data: new Uint8ClampedArray(sw * sh * 4).fill(200),
                colorSpace: 'srgb',
            }) as ImageData,
            putImageData: vi.fn(),
        };
        return ctx as unknown as CanvasRenderingContext2D;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const captured = new Map<Element, Set<number>>();
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
        configurable: true,
        value(this: HTMLElement, id: number) {
            if (!captured.has(this)) captured.set(this, new Set());
            captured.get(this)!.add(id);
        },
    });
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', {
        configurable: true,
        value(this: HTMLElement, id: number) {
            return captured.get(this)?.has(id) ?? false;
        },
    });

    const loadedImage = document.createElement('img');
    Object.defineProperties(loadedImage, {
        naturalWidth: {configurable: true, value: 800},
        naturalHeight: {configurable: true, value: 1000},
    });
    vi.spyOn(photoImage, 'loadPhotoPage').mockResolvedValue(loadedImage);
}

describe('PhotoPageEditor', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        mockEditorEnvironment();
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
            cb(0);
            return 1;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('traps focus inside nested dialog, blocks Tab leakage to parent dialog, and restores focus on close', async () => {
        const onApply = vi.fn();
        const onCancel = vi.fn();

        function Harness({open}: {open: boolean}) {
            const parentRef = useRef<HTMLDialogElement>(null);
            useFocusTrap(parentRef, true);
            return h(
                'dialog',
                {ref: parentRef, open: true},
                h('button', {type: 'button', id: 'parent-btn'}, 'Botón padre'),
                open
                    ? h(PhotoPageEditor, {
                          page: {file: new File([JPEG_BYTES], 'pagina.jpg', {type: 'image/jpeg'})},
                          onApply,
                          onCancel,
                      })
                    : null,
            );
        }

        await act(async () => {
            render(h(Harness, {open: false}), container);
        });
        const parentBtn = container.querySelector<HTMLButtonElement>('#parent-btn')!;
        parentBtn.focus();
        expect(document.activeElement).toBe(parentBtn);

        await act(async () => {
            render(h(Harness, {open: true}), container);
        });
        const nestedDialog = container.querySelector<HTMLDialogElement>('dialog.photo-page-editor')!;
        await vi.waitFor(() => expect(nestedDialog.querySelector('.photo-crop-frame')).not.toBeNull());
        expect(nestedDialog.open).toBe(true);
        const closeBtn = nestedDialog.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!;
        expect(document.activeElement).toBe(closeBtn);

        const applyBtn = Array.from(nestedDialog.querySelectorAll('button'))
            .find(b => b.textContent === 'Aplicar cambios')!;
        act(() => {
            closeBtn.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'Tab', shiftKey: true, bubbles: true, cancelable: true,
            }));
        });
        expect(document.activeElement).toBe(applyBtn);
        expect(nestedDialog.contains(document.activeElement)).toBe(true);

        act(() => {
            applyBtn.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'Tab', bubbles: true, cancelable: true,
            }));
        });
        expect(document.activeElement).toBe(closeBtn);

        await act(async () => {
            closeBtn.click();
            render(h(Harness, {open: false}), container);
        });
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(parentBtn);
    });

    it('only switches to preview when checking Reduce Shadows, not when unchecking it', async () => {
        const file = new File([JPEG_BYTES], 'pagina.jpg', {type: 'image/jpeg'});
        await act(async () => {
            render(h(PhotoPageEditor, {page: {file}, onApply: vi.fn(), onCancel: vi.fn()}), container);
        });
        const dialog = container.querySelector<HTMLDialogElement>('dialog.photo-page-editor')!;
        await vi.waitFor(() => expect(dialog.querySelector('.photo-crop-frame')).not.toBeNull());
        const adjustBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Ajustar recorte')!;
        const resultBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Ver resultado')!;
        const shadowCheckbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

        expect(adjustBtn.getAttribute('aria-pressed')).toBe('true');

        await act(async () => {
            shadowCheckbox.checked = true;
            shadowCheckbox.dispatchEvent(new Event('change', {bubbles: true}));
        });
        expect(resultBtn.getAttribute('aria-pressed')).toBe('true');

        await act(async () => {
            adjustBtn.click();
        });
        expect(adjustBtn.getAttribute('aria-pressed')).toBe('true');

        await act(async () => {
            shadowCheckbox.checked = false;
            shadowCheckbox.dispatchEvent(new Event('change', {bubbles: true}));
        });
        expect(adjustBtn.getAttribute('aria-pressed')).toBe('true');
        expect(resultBtn.getAttribute('aria-pressed')).toBe('false');
    });

    it('clears previewError when returning to crop view so Apply is not stuck disabled', async () => {
        const file = new File([JPEG_BYTES], 'pagina.jpg', {type: 'image/jpeg'});
        const renderSpy = vi.spyOn(photoImage, 'renderPhotoPage');
        await act(async () => {
            render(h(PhotoPageEditor, {page: {file}, onApply: vi.fn(), onCancel: vi.fn()}), container);
        });
        const dialog = container.querySelector<HTMLDialogElement>('dialog.photo-page-editor')!;
        await vi.waitFor(() => expect(dialog.querySelector('.photo-crop-frame')).not.toBeNull());
        const adjustBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Ajustar recorte')!;
        const resultBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Ver resultado')!;
        const applyBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Aplicar cambios')!;

        renderSpy.mockImplementationOnce(() => {
            throw new Error('render boom');
        });
        await act(async () => {
            resultBtn.click();
        });
        expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('No se pudo generar la vista previa.');
        expect(dialog.querySelector<HTMLCanvasElement>('canvas[aria-label="Vista previa de la foto editada"]')?.hidden)
            .toBe(true);
        expect(applyBtn.disabled).toBe(true);

        await act(async () => {
            adjustBtn.click();
        });
        expect(applyBtn.disabled).toBe(false);
    });

    it('updates SVG crop outline via Shift+Arrow and off-center pointer drag without jumping, and passes axe-core', async () => {
        const file = new File([JPEG_BYTES], 'pagina.jpg', {type: 'image/jpeg'});
        let applied: PhotoAdjustment | undefined;
        await act(async () => {
            render(
                h(PhotoPageEditor, {page: {file}, onApply: adj => { applied = adj; }, onCancel: vi.fn()}),
                container,
            );
        });

        const dialog = container.querySelector<HTMLDialogElement>('dialog.photo-page-editor')!;
        await vi.waitFor(() => expect(dialog.querySelector('.photo-crop-frame')).not.toBeNull());
        const frame = dialog.querySelector<HTMLDivElement>('.photo-crop-frame')!;
        vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
            left: 100, top: 200, width: 200, height: 200, right: 300, bottom: 400, x: 100, y: 200, toJSON: () => ({}),
        });

        const topLeft = dialog.querySelector<HTMLButtonElement>('button[aria-label="Esquina superior izquierda"]')!;
        const polygon = dialog.querySelector<SVGPolygonElement>('.photo-crop-outline polygon')!;
        expect(polygon.getAttribute('points')).toBe('0,0 100,0 100,100 0,100');

        await act(async () => {
            topLeft.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', shiftKey: true, bubbles: true}));
        });
        expect(polygon.getAttribute('points')).toBe('5,0 100,0 100,100 0,100');

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointerdown', {
                isPrimary: false, button: 0, pointerId: 2, clientX: 140, clientY: 240, bubbles: true,
            }));
            topLeft.dispatchEvent(new PointerEvent('pointermove', {
                isPrimary: false, pointerId: 2, clientX: 160, clientY: 260, bubbles: true,
            }));
        });
        expect(polygon.getAttribute('points')).toBe('5,0 100,0 100,100 0,100');

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointerdown', {
                isPrimary: true, button: 0, pointerId: 1, clientX: 120, clientY: 200, bubbles: true,
            }));
            topLeft.dispatchEvent(new PointerEvent('pointermove', {
                isPrimary: true, pointerId: 1, clientX: 140, clientY: 220, bubbles: true,
            }));
            topLeft.dispatchEvent(new PointerEvent('pointerup', {
                isPrimary: true, pointerId: 1, clientX: 140, clientY: 220, bubbles: true,
            }));
        });
        const [firstPoint, ...restPoints] = (polygon.getAttribute('points') ?? '').split(' ');
        const [px, py] = firstPoint!.split(',').map(Number);
        expect(px).toBeCloseTo(15, 5);
        expect(py).toBeCloseTo(10, 5);
        expect(restPoints).toEqual(['100,0', '100,100', '0,100']);

        const results = await axe.run(container, {rules: {'color-contrast': {enabled: false}}});
        const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
        expect(serious).toEqual([]);

        const applyBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Aplicar cambios')!;
        await act(async () => {
            applyBtn.click();
        });
        expect(applied?.crop[0].x).toBeCloseTo(0.15, 5);
        expect(applied?.crop[0].y).toBeCloseTo(0.10, 5);
        expect(applied?.reduceShadows).toBe(false);
        expect(FULL_PHOTO[0].x).toBe(0);
    });

    it('shows a zoomed loupe on the opposite side while dragging a corner and hides it on release or cancel', async () => {
        const file = new File([JPEG_BYTES], 'pagina.jpg', {type: 'image/jpeg'});
        await act(async () => {
            render(
                h(PhotoPageEditor, {page: {file}, onApply: vi.fn(), onCancel: vi.fn()}),
                container,
            );
        });

        const dialog = container.querySelector<HTMLDialogElement>('dialog.photo-page-editor')!;
        await vi.waitFor(() => expect(dialog.querySelector('.photo-crop-frame')).not.toBeNull());
        const frame = dialog.querySelector<HTMLDivElement>('.photo-crop-frame')!;
        vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
            left: 100, top: 200, width: 200, height: 200, right: 300, bottom: 400, x: 100, y: 200, toJSON: () => ({}),
        });

        const topLeft = dialog.querySelector<HTMLButtonElement>('button[aria-label="Esquina superior izquierda"]')!;
        expect(dialog.querySelector('.photo-crop-loupe')).toBeNull();

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointerdown', {
                isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 200, bubbles: true,
            }));
        });
        const loupe = dialog.querySelector<HTMLDivElement>('.photo-crop-loupe');
        expect(loupe).not.toBeNull();
        expect(loupe?.getAttribute('aria-hidden')).toBe('true');
        expect(loupe?.getAttribute('data-side')).toBe('right');

        const results = await axe.run(container, {rules: {'color-contrast': {enabled: false}}});
        const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
        expect(serious).toEqual([]);

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointermove', {
                isPrimary: true, pointerId: 1, clientX: 220, clientY: 220, bubbles: true,
            }));
        });
        expect(dialog.querySelector('.photo-crop-loupe')?.getAttribute('data-side')).toBe('left');

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointerup', {
                isPrimary: true, pointerId: 1, clientX: 220, clientY: 220, bubbles: true,
            }));
        });
        expect(dialog.querySelector('.photo-crop-loupe')).toBeNull();

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointerdown', {
                isPrimary: true, button: 0, pointerId: 2, clientX: 220, clientY: 220, bubbles: true,
            }));
        });
        expect(dialog.querySelector('.photo-crop-loupe')).not.toBeNull();

        await act(async () => {
            topLeft.dispatchEvent(new PointerEvent('pointercancel', {
                isPrimary: true, pointerId: 2, bubbles: true,
            }));
        });
        expect(dialog.querySelector('.photo-crop-loupe')).toBeNull();
    });
});
