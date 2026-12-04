import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
    FULL_PHOTO,
    isFullPhoto,
    isValidPhotoCrop,
    loadPhotoPage,
    renderPhotoPage,
} from '@data/photo-page-image';
import type {PhotoCrop} from '@data/photo-page-image';
import {createPhotoPagesPdf, MAX_PHOTO_PAGES} from '@data/photo-pages-pdf';

interface PixelSource {
    width: number;
    height: number;
    data: Uint8ClampedArray;
}

const JPEG_HEADER = new Uint8Array([255, 216, 255, 224]);
const PNG_HEADER = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function createFakeImage(
    width: number,
    height: number,
    paint: (x: number, y: number) => [number, number, number],
    imagePixels: WeakMap<HTMLImageElement, PixelSource>,
): HTMLImageElement {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const [r, g, b] = paint(x, y);
            const offset = (y * width + x) * 4;
            data[offset] = r;
            data[offset + 1] = g;
            data[offset + 2] = b;
            data[offset + 3] = 255;
        }
    }
    const img = document.createElement('img');
    Object.defineProperties(img, {
        naturalWidth: {configurable: true, value: width},
        naturalHeight: {configurable: true, value: height},
    });
    imagePixels.set(img, {width, height, data});
    return img;
}

function installCanvasHarness() {
    const canvasPixels = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();
    const imagePixels = new WeakMap<HTMLImageElement, PixelSource>();
    const createdCanvases: HTMLCanvasElement[] = [];

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
        const el = origCreateElement(tagName, options);
        if (tagName.toLowerCase() === 'canvas') createdCanvases.push(el as HTMLCanvasElement);
        return el;
    }) as typeof document.createElement);

    const ensureBuffer = (canvas: HTMLCanvasElement): Uint8ClampedArray => {
        const expected = canvas.width * canvas.height * 4;
        let buffer = canvasPixels.get(canvas);
        if (!buffer || buffer.length !== expected) {
            buffer = new Uint8ClampedArray(expected);
            canvasPixels.set(canvas, buffer);
        }
        return buffer;
    };

    const parseColor = (style: string): [number, number, number] => {
        if (style === '#fff' || style === '#ffffff') return [255, 255, 255];
        return [0, 0, 0];
    };

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
        this: HTMLCanvasElement,
        contextId: string,
    ) {
        if (contextId !== '2d') return null;
        let fillStyle = '#000';
        const ctx = {
            canvas: this,
            imageSmoothingQuality: 'low' as ImageSmoothingQuality,
            get fillStyle() {
                return fillStyle;
            },
            set fillStyle(value: string) {
                fillStyle = value;
            },
            fillRect(rx: number, ry: number, rw: number, rh: number) {
                const canvas = ctx.canvas;
                const buffer = ensureBuffer(canvas);
                const [r, g, b] = parseColor(fillStyle);
                const x0 = Math.max(0, Math.floor(rx));
                const y0 = Math.max(0, Math.floor(ry));
                const x1 = Math.min(canvas.width, Math.ceil(rx + rw));
                const y1 = Math.min(canvas.height, Math.ceil(ry + rh));
                for (let y = y0; y < y1; y++) {
                    for (let x = x0; x < x1; x++) {
                        const offset = (y * canvas.width + x) * 4;
                        buffer[offset] = r;
                        buffer[offset + 1] = g;
                        buffer[offset + 2] = b;
                        buffer[offset + 3] = 255;
                    }
                }
            },
            createImageData(w: number, h: number) {
                return {width: w, height: h, data: new Uint8ClampedArray(w * h * 4), colorSpace: 'srgb'} as ImageData;
            },
            getImageData(sx: number, sy: number, sw: number, sh: number) {
                const canvas = ctx.canvas;
                const buffer = ensureBuffer(canvas);
                const data = new Uint8ClampedArray(sw * sh * 4);
                for (let y = 0; y < sh; y++) {
                    for (let x = 0; x < sw; x++) {
                        const srcOffset = ((sy + y) * canvas.width + (sx + x)) * 4;
                        const dstOffset = (y * sw + x) * 4;
                        data[dstOffset] = buffer[srcOffset] ?? 0;
                        data[dstOffset + 1] = buffer[srcOffset + 1] ?? 0;
                        data[dstOffset + 2] = buffer[srcOffset + 2] ?? 0;
                        data[dstOffset + 3] = buffer[srcOffset + 3] ?? 255;
                    }
                }
                return {width: sw, height: sh, data, colorSpace: 'srgb'} as ImageData;
            },
            putImageData(imageData: ImageData, dx: number, dy: number) {
                const canvas = ctx.canvas;
                const buffer = ensureBuffer(canvas);
                for (let y = 0; y < imageData.height; y++) {
                    for (let x = 0; x < imageData.width; x++) {
                        const dstX = dx + x;
                        const dstY = dy + y;
                        if (dstX < 0 || dstY < 0 || dstX >= canvas.width || dstY >= canvas.height) continue;
                        const srcOffset = (y * imageData.width + x) * 4;
                        const dstOffset = (dstY * canvas.width + dstX) * 4;
                        buffer[dstOffset] = imageData.data[srcOffset]!;
                        buffer[dstOffset + 1] = imageData.data[srcOffset + 1]!;
                        buffer[dstOffset + 2] = imageData.data[srcOffset + 2]!;
                        buffer[dstOffset + 3] = imageData.data[srcOffset + 3]!;
                    }
                }
            },
            drawImage(source: HTMLImageElement | HTMLCanvasElement, ...args: number[]) {
                const canvas = ctx.canvas;
                const srcInfo: PixelSource | undefined = source instanceof HTMLCanvasElement
                    ? {width: source.width, height: source.height, data: ensureBuffer(source)}
                    : imagePixels.get(source);
                if (!srcInfo || srcInfo.width <= 0 || srcInfo.height <= 0) return;

                let sx = 0;
                let sy = 0;
                let sw = srcInfo.width;
                let sh = srcInfo.height;
                let dx = 0;
                let dy = 0;
                let dw = canvas.width;
                let dh = canvas.height;
                if (args.length === 4) {
                    [dx, dy, dw, dh] = args as [number, number, number, number];
                } else if (args.length === 8) {
                    [sx, sy, sw, sh, dx, dy, dw, dh] = args as [
                        number, number, number, number, number, number, number, number,
                    ];
                }
                const buffer = ensureBuffer(canvas);
                for (let y = 0; y < dh; y++) {
                    const srcY = Math.min(srcInfo.height - 1, Math.max(0, Math.floor(sy + (y + 0.5) * sh / dh)));
                    for (let x = 0; x < dw; x++) {
                        const srcX = Math.min(srcInfo.width - 1, Math.max(0, Math.floor(sx + (x + 0.5) * sw / dw)));
                        const srcOffset = (srcY * srcInfo.width + srcX) * 4;
                        const dstOffset = ((dy + y) * canvas.width + (dx + x)) * 4;
                        buffer[dstOffset] = srcInfo.data[srcOffset]!;
                        buffer[dstOffset + 1] = srcInfo.data[srcOffset + 1]!;
                        buffer[dstOffset + 2] = srcInfo.data[srcOffset + 2]!;
                        buffer[dstOffset + 3] = srcInfo.data[srcOffset + 3]!;
                    }
                }
            },
        };
        return ctx as unknown as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext);

    return {
        imagePixels,
        createdCanvases,
        pixelAt(canvas: HTMLCanvasElement, x: number, y: number): [number, number, number] {
            const buffer = canvasPixels.get(canvas)!;
            const offset = (y * canvas.width + x) * 4;
            return [buffer[offset]!, buffer[offset + 1]!, buffer[offset + 2]!];
        },
    };
}

describe('photo-page-image', () => {
    let origCreateObjectURL: typeof URL.createObjectURL | undefined;
    let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;
    let origDecode: (() => Promise<void>) | undefined;

    beforeEach(() => {
        origCreateObjectURL = URL.createObjectURL;
        origRevokeObjectURL = URL.revokeObjectURL;
        origDecode = HTMLImageElement.prototype.decode;
    });

    afterEach(() => {
        URL.createObjectURL = origCreateObjectURL as typeof URL.createObjectURL;
        URL.revokeObjectURL = origRevokeObjectURL as typeof URL.revokeObjectURL;
        if (origDecode) HTMLImageElement.prototype.decode = origDecode;
        else delete (HTMLImageElement.prototype as {decode?: unknown}).decode;
    });

    it('detects full photo crops and validates convex quadrilateral geometry', () => {
        expect(isFullPhoto(FULL_PHOTO)).toBe(true);
        expect(isFullPhoto([{x: 0.05, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}])).toBe(false);

        expect(isValidPhotoCrop(FULL_PHOTO)).toBe(true);
        expect(isValidPhotoCrop([{x: 0.1, y: 0.1}, {x: 0.9, y: 0.15}, {x: 0.85, y: 0.9}, {x: 0.15, y: 0.85}])).toBe(true);

        // Concave quadrilateral
        expect(isValidPhotoCrop([{x: 0, y: 0}, {x: 1, y: 0}, {x: 0.3, y: 0.3}, {x: 0, y: 1}])).toBe(false);
        // Crossed / counter-clockwise
        expect(isValidPhotoCrop([{x: 0, y: 0}, {x: 0, y: 1}, {x: 1, y: 1}, {x: 1, y: 0}])).toBe(false);
        // Out of bounds
        expect(isValidPhotoCrop([{x: -0.01, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}])).toBe(false);
        // NaN coordinate
        expect(isValidPhotoCrop([{x: Number.NaN, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}])).toBe(false);
        // Near-zero area degenerate crop
        expect(isValidPhotoCrop([{x: 0.5, y: 0.5}, {x: 0.51, y: 0.5}, {x: 0.51, y: 0.51}, {x: 0.5, y: 0.51}])).toBe(false);
    });

    it('loads valid images and rejects PDFs while revoking object URLs', async () => {
        const revokeSpy = vi.fn();
        URL.createObjectURL = vi.fn(() => 'blob:mock-photo');
        URL.revokeObjectURL = revokeSpy;
        HTMLImageElement.prototype.decode = vi.fn().mockResolvedValue(undefined);

        const pdf = new File(['%PDF-1.4'], 'doc.pdf', {type: 'application/pdf'});
        await expect(loadPhotoPage(pdf)).rejects.toThrow('JPEG o PNG');

        const photo = new File([JPEG_HEADER], 'foto.jpg', {type: 'image/jpeg'});
        const loaded = await loadPhotoPage(photo);
        expect(loaded.src).toBe('blob:mock-photo');
        expect(revokeSpy).toHaveBeenCalledWith('blob:mock-photo');
    });

    it('rejects zero-dimension images and invalid crops in renderPhotoPage', () => {
        const harness = installCanvasHarness();
        const emptyImage = createFakeImage(0, 0, () => [255, 255, 255], harness.imagePixels);
        const canvas = document.createElement('canvas');
        expect(() => renderPhotoPage(emptyImage, canvas, 900)).toThrow('No se pudo preparar la imagen.');

        const validImage = createFakeImage(100, 100, () => [255, 255, 255], harness.imagePixels);
        const badCrop: PhotoCrop = [{x: 0, y: 0}, {x: 1, y: 0}, {x: 0.2, y: 0.2}, {x: 0, y: 1}];
        expect(() => renderPhotoPage(validImage, canvas, 900, {crop: badCrop, reduceShadows: false}))
            .toThrow('Revisá las esquinas del recorte.');
    });

    it('crops a tight sub-region via projective warp without downsampling away source detail and frees temp canvas', () => {
        const harness = installCanvasHarness();
        // 400x400 image with a 100x100 bright green sheet centered in [150..250, 150..250] on red desk
        const image = createFakeImage(400, 400, (x, y) => {
            if (x >= 150 && x < 250 && y >= 150 && y < 250) {
                return x >= 198 && x <= 202 && y >= 198 && y <= 202 ? [10, 10, 10] : [220, 240, 220];
            }
            return [200, 20, 20];
        }, harness.imagePixels);
        const out = document.createElement('canvas');
        const crop: PhotoCrop = [
            {x: 150 / 400, y: 150 / 400},
            {x: 250 / 400, y: 150 / 400},
            {x: 250 / 400, y: 250 / 400},
            {x: 150 / 400, y: 250 / 400},
        ];
        renderPhotoPage(image, out, 120, {crop, reduceShadows: false});
        expect(out.width).toBe(100);
        expect(out.height).toBe(100);
        // Corners of the cropped sheet should contain paper, not red desk.
        expect(harness.pixelAt(out, 5, 5)[1]).toBeGreaterThan(200);
        expect(harness.pixelAt(out, 94, 94)[1]).toBeGreaterThan(200);
        // Center ink dot preserved at tight crop resolution.
        expect(harness.pixelAt(out, 50, 50)[0]).toBeLessThan(30);
        // Temporary source canvas was released.
        const tempCanvases = harness.createdCanvases.filter(c => c !== out);
        expect(tempCanvases.length).toBe(1);
        expect(tempCanvases[0]!.width).toBe(0);
        expect(tempCanvases[0]!.height).toBe(0);
    });

    it('reduces shadows per channel while preserving thin dark ink and dark non-paper regions, and frees map canvas', () => {
        const harness = installCanvasHarness();
        // 160x160 image:
        // - Top half (y < 80): warm shadowed paper (140, 120, 90) with a 2px black ink line at y = 40
        // - Bottom half (y >= 80): very dark region (20, 20, 20) such as a dark header or desk
        const image = createFakeImage(160, 160, (x, y) => {
            if (y >= 80) return [20, 20, 20];
            if (y >= 39 && y <= 40 && x >= 20 && x <= 140) return [15, 15, 15];
            return [140, 120, 90];
        }, harness.imagePixels);
        const out = document.createElement('canvas');
        renderPhotoPage(image, out, 160, {crop: FULL_PHOTO, reduceShadows: true});

        // Shadowed warm paper should be lightened and neutralized closer to white.
        const [paperR, paperG, paperB] = harness.pixelAt(out, 40, 20);
        expect(paperR).toBeGreaterThan(220);
        expect(paperG).toBeGreaterThan(215);
        expect(paperB).toBeGreaterThan(180);

        // Thin dark ink line should stay dark.
        const [inkR] = harness.pixelAt(out, 60, 40);
        expect(inkR).toBeLessThan(45);

        // Very dark region (bgLum = 20 <= 35) should not be washed out.
        const [darkR, darkG, darkB] = harness.pixelAt(out, 80, 120);
        expect(darkR).toBeLessThanOrEqual(25);
        expect(darkG).toBeLessThanOrEqual(25);
        expect(darkB).toBeLessThanOrEqual(25);

        // Temporary map canvas was released.
        const tempCanvases = harness.createdCanvases.filter(c => c !== out);
        expect(tempCanvases.length).toBe(1);
        expect(tempCanvases[0]!.width).toBe(0);
        expect(tempCanvases[0]!.height).toBe(0);
    });
});

describe('createPhotoPagesPdf', () => {
    let origCreateObjectURL: typeof URL.createObjectURL | undefined;
    let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;
    let origDecode: (() => Promise<void>) | undefined;

    beforeEach(() => {
        origCreateObjectURL = URL.createObjectURL;
        origRevokeObjectURL = URL.revokeObjectURL;
        origDecode = HTMLImageElement.prototype.decode;
    });

    afterEach(() => {
        URL.createObjectURL = origCreateObjectURL as typeof URL.createObjectURL;
        URL.revokeObjectURL = origRevokeObjectURL as typeof URL.revokeObjectURL;
        if (origDecode) HTMLImageElement.prototype.decode = origDecode;
        else delete (HTMLImageElement.prototype as {decode?: unknown}).decode;
    });

    it('rejects empty or oversized page lists and wraps per-file failures', async () => {
        const controller = new AbortController();
        await expect(createPhotoPagesPdf([], controller.signal)).rejects.toThrow('Elegí entre 1');

        const tooMany = Array.from({length: MAX_PHOTO_PAGES + 1}, (_, i) => ({
            file: new File([JPEG_HEADER], `${i}.jpg`, {type: 'image/jpeg'}),
        }));
        await expect(createPhotoPagesPdf(tooMany, controller.signal)).rejects.toThrow(`Elegí entre 1 y ${MAX_PHOTO_PAGES}`);

        URL.createObjectURL = vi.fn(() => 'blob:bad');
        URL.revokeObjectURL = vi.fn();
        await expect(createPhotoPagesPdf([{
            file: new File(['%PDF-1.4'], 'invalido.pdf', {type: 'image/jpeg'}),
        }], controller.signal)).rejects.toThrow('No se pudo preparar invalido.pdf');
    });

    it('creates a valid multi-page PDF and respects abort signals', async () => {
        const harness = installCanvasHarness();
        URL.createObjectURL = vi.fn(() => 'blob:ok');
        URL.revokeObjectURL = vi.fn();
        HTMLImageElement.prototype.decode = vi.fn(async function (this: HTMLImageElement) {
            Object.defineProperties(this, {
                naturalWidth: {configurable: true, value: 400},
                naturalHeight: {configurable: true, value: 600},
            });
            harness.imagePixels.set(this, {
                width: 400,
                height: 600,
                data: new Uint8ClampedArray(400 * 600 * 4).fill(220),
            });
        });
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
            callback: BlobCallback,
            type?: string,
        ) {
            callback(new Blob([JPEG_HEADER], {type: type ?? 'image/jpeg'}));
        });

        const abortCtrl = new AbortController();
        const file1 = new File([JPEG_HEADER], 'p1.jpg', {type: 'image/jpeg'});
        const file2 = new File([PNG_HEADER], 'p2.png', {type: 'image/png'});
        const pdf = await createPhotoPagesPdf([{file: file1}, {file: file2}], abortCtrl.signal);
        expect(pdf.type).toBe('application/pdf');
        expect(pdf.name).toBe('Informe - 2 páginas.pdf');
        const text = await pdf.text();
        expect(text.startsWith('%PDF-1.4')).toBe(true);
        expect(text).toContain('/Count 2');

        const abortedCtrl = new AbortController();
        abortedCtrl.abort();
        await expect(createPhotoPagesPdf([{file: file1}], abortedCtrl.signal)).rejects.toThrow();
    });
});
