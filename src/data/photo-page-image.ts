import {validateDocument} from './pdf-analysis';

export interface PhotoPoint {
    x: number;
    y: number;
}

export type PhotoCrop = readonly [PhotoPoint, PhotoPoint, PhotoPoint, PhotoPoint];

export interface PhotoAdjustment {
    crop: PhotoCrop;
    reduceShadows: boolean;
}

export const FULL_PHOTO: PhotoCrop = [
    {x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: 0, y: 1},
];

export function isFullPhoto(crop: PhotoCrop): boolean {
    return crop.every(({x, y}, index) => x === FULL_PHOTO[index]?.x && y === FULL_PHOTO[index]?.y);
}

export function isValidPhotoCrop(crop: PhotoCrop): boolean {
    return crop.every((a, index) => {
        const b = crop[(index + 1) % 4]!;
        const c = crop[(index + 2) % 4]!;
        return a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1 &&
            (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.001;
    });
}

export async function loadPhotoPage(file: File): Promise<HTMLImageElement> {
    const type = await validateDocument(file);
    if (type === 'application/pdf') throw new Error('Elegí fotos en formato JPEG o PNG.');
    const url = URL.createObjectURL(file.type === type ? file : new Blob([file], {type}));
    const image = new Image();
    try {
        image.src = url;
        await image.decode();
        return image;
    } finally {
        URL.revokeObjectURL(url);
    }
}

function photoContext(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', {alpha: false});
    if (!context) throw new Error('No se pudo preparar la imagen.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    return context;
}

function fitSize(width: number, height: number, maxSide: number): [number, number] {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

function straightenPhoto(
    image: HTMLImageElement, canvas: HTMLCanvasElement, crop: PhotoCrop, maxSide: number,
): CanvasRenderingContext2D {
    const naturalWidth = image.naturalWidth;
    const naturalHeight = image.naturalHeight;
    const xs = crop.map(point => point.x * naturalWidth);
    const ys = crop.map(point => point.y * naturalHeight);
    const cropLeft = Math.max(0, Math.floor(Math.min(...xs)) - 1);
    const cropTop = Math.max(0, Math.floor(Math.min(...ys)) - 1);
    const cropRight = Math.min(naturalWidth, Math.ceil(Math.max(...xs)) + 1);
    const cropBottom = Math.min(naturalHeight, Math.ceil(Math.max(...ys)) + 1);
    const cropWidth = Math.max(1, cropRight - cropLeft);
    const cropHeight = Math.max(1, cropBottom - cropTop);

    // Keep enough source pixels for tighter crops while bounding memory on phones.
    const [sourceWidth, sourceHeight] = fitSize(cropWidth, cropHeight, maxSide * 1.5);
    const source = document.createElement('canvas');
    let pixels: Uint8ClampedArray;
    try {
        const sourceContext = photoContext(source, sourceWidth, sourceHeight);
        sourceContext.drawImage(
            image,
            cropLeft, cropTop, cropWidth, cropHeight,
            0, 0, sourceWidth, sourceHeight,
        );
        pixels = sourceContext.getImageData(0, 0, sourceWidth, sourceHeight).data;
    } finally {
        source.width = source.height = 0;
    }

    const [origTopLeft, origTopRight, origBottomRight, origBottomLeft] = crop;
    const distance = (a: PhotoPoint, b: PhotoPoint) =>
        Math.hypot((a.x - b.x) * naturalWidth, (a.y - b.y) * naturalHeight);
    const [width, height] = fitSize(
        (distance(origTopLeft, origTopRight) + distance(origBottomLeft, origBottomRight)) / 2,
        (distance(origTopLeft, origBottomLeft) + distance(origTopRight, origBottomRight)) / 2,
        maxSide,
    );
    const context = photoContext(canvas, width, height);
    const output = context.createImageData(width, height);

    const localCrop = crop.map(point => ({
        x: (point.x * naturalWidth - cropLeft) / cropWidth,
        y: (point.y * naturalHeight - cropTop) / cropHeight,
    })) as unknown as PhotoCrop;
    const [topLeft, topRight, bottomRight, bottomLeft] = localCrop;

    // Map the output unit square back into the quadrilateral with a projective transform.
    const sideX = topRight.x - bottomRight.x;
    const sideY = topRight.y - bottomRight.y;
    const baseX = bottomLeft.x - bottomRight.x;
    const baseY = bottomLeft.y - bottomRight.y;
    const skewX = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x;
    const skewY = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y;
    const determinant = sideX * baseY - baseX * sideY;
    const perspectiveX = (skewX * baseY - baseX * skewY) / determinant;
    const perspectiveY = (sideX * skewY - skewX * sideY) / determinant;
    const acrossX = topRight.x - topLeft.x + perspectiveX * topRight.x;
    const acrossY = topRight.y - topLeft.y + perspectiveX * topRight.y;
    const downX = bottomLeft.x - topLeft.x + perspectiveY * bottomLeft.x;
    const downY = bottomLeft.y - topLeft.y + perspectiveY * bottomLeft.y;

    for (let y = 0, offset = 0; y < height; y++) {
        const v = (y + 0.5) / height;
        for (let x = 0; x < width; x++, offset += 4) {
            const u = (x + 0.5) / width;
            const denominator = 1 + perspectiveX * u + perspectiveY * v;
            const sourceX = Math.max(0, Math.min(sourceWidth - 1,
                (topLeft.x + acrossX * u + downX * v) / denominator * sourceWidth - 0.5));
            const sourceY = Math.max(0, Math.min(sourceHeight - 1,
                (topLeft.y + acrossY * u + downY * v) / denominator * sourceHeight - 0.5));
            const left = Math.floor(sourceX);
            const top = Math.floor(sourceY);
            const right = Math.min(sourceWidth - 1, left + 1);
            const bottom = Math.min(sourceHeight - 1, top + 1);
            const dx = sourceX - left;
            const dy = sourceY - top;
            for (let channel = 0; channel < 3; channel++) {
                const upper = pixels[(top * sourceWidth + left) * 4 + channel]! * (1 - dx) +
                    pixels[(top * sourceWidth + right) * 4 + channel]! * dx;
                const lower = pixels[(bottom * sourceWidth + left) * 4 + channel]! * (1 - dx) +
                    pixels[(bottom * sourceWidth + right) * 4 + channel]! * dx;
                output.data[offset + channel] = upper * (1 - dy) + lower * dy;
            }
            output.data[offset + 3] = 255;
        }
    }
    context.putImageData(output, 0, 0);
    return context;
}

function estimatePaper(
    values: Float32Array, width: number, height: number, scratch: Float32Array,
): Float32Array {
    const estimate = new Float32Array(values.length);
    // Separable 5x5 grayscale closing suppresses thin dark print before estimating paper color.
    function passHorizontal(input: Float32Array, output: Float32Array, combine: typeof Math.min, initial: number) {
        for (let y = 0; y < height; y++) {
            const row = y * width;
            for (let x = 0; x < width; x++) {
                let value = initial;
                for (let nx = Math.max(0, x - 2); nx <= Math.min(width - 1, x + 2); nx++) {
                    value = combine(value, input[row + nx]!);
                }
                output[row + x] = value;
            }
        }
    }
    function passVertical(input: Float32Array, output: Float32Array, combine: typeof Math.min, initial: number) {
        for (let y = 0; y < height; y++) {
            const minY = Math.max(0, y - 2);
            const maxY = Math.min(height - 1, y + 2);
            for (let x = 0; x < width; x++) {
                let value = initial;
                for (let ny = minY; ny <= maxY; ny++) {
                    value = combine(value, input[ny * width + x]!);
                }
                output[y * width + x] = value;
            }
        }
    }
    passHorizontal(values, scratch, Math.max, 0);
    passVertical(scratch, estimate, Math.max, 0);
    passHorizontal(estimate, scratch, Math.min, 255);
    passVertical(scratch, estimate, Math.min, 255);
    return estimate;
}

function reducePaperShadows(context: CanvasRenderingContext2D) {
    const {width, height} = context.canvas;
    const [mapWidth, mapHeight] = fitSize(width, height, 160);
    const map = document.createElement('canvas');
    let colors: Uint8ClampedArray;
    try {
        const sample = photoContext(map, mapWidth, mapHeight);
        sample.imageSmoothingQuality = 'high';
        sample.drawImage(context.canvas, 0, 0, mapWidth, mapHeight);
        colors = sample.getImageData(0, 0, mapWidth, mapHeight).data;
    } finally {
        map.width = map.height = 0;
    }
    const mapPixels = mapWidth * mapHeight;
    const channelValues = new Float32Array(mapPixels);
    const scratch = new Float32Array(mapPixels);
    const papers = [0, 1, 2].map(channel => {
        for (let index = 0; index < mapPixels; index++) {
            channelValues[index] = colors[index * 4 + channel]!;
        }
        return estimatePaper(channelValues, mapWidth, mapHeight, scratch);
    });
    const pixels = context.getImageData(0, 0, width, height);
    for (let y = 0, offset = 0; y < height; y++) {
        const mapY = Math.max(0, (y + 0.5) * mapHeight / height - 0.5);
        const top = Math.floor(mapY);
        const bottom = Math.min(mapHeight - 1, top + 1);
        const dy = mapY - top;
        for (let x = 0; x < width; x++, offset += 4) {
            const mapX = Math.max(0, (x + 0.5) * mapWidth / width - 0.5);
            const left = Math.floor(mapX);
            const right = Math.min(mapWidth - 1, left + 1);
            const dx = mapX - left;
            const i00 = top * mapWidth + left;
            const i10 = top * mapWidth + right;
            const i01 = bottom * mapWidth + left;
            const i11 = bottom * mapWidth + right;
            const bg0 = (papers[0]![i00]! * (1 - dx) + papers[0]![i10]! * dx) * (1 - dy) +
                (papers[0]![i01]! * (1 - dx) + papers[0]![i11]! * dx) * dy;
            const bg1 = (papers[1]![i00]! * (1 - dx) + papers[1]![i10]! * dx) * (1 - dy) +
                (papers[1]![i01]! * (1 - dx) + papers[1]![i11]! * dx) * dy;
            const bg2 = (papers[2]![i00]! * (1 - dx) + papers[2]![i10]! * dx) * (1 - dy) +
                (papers[2]![i01]! * (1 - dx) + papers[2]![i11]! * dx) * dy;
            const bgLum = bg0 * 0.213 + bg1 * 0.715 + bg2 * 0.072;
            const paperWeight = Math.max(0, Math.min(1, (bgLum - 35) / 45));
            const bg = [bg0, bg1, bg2] as const;
            for (let channel = 0; channel < 3; channel++) {
                const value = bg[channel]!;
                const rawGain = value > 1 ? Math.min(2.2, 240 / value) : 1;
                const gain = 1 + (Math.max(1, rawGain) - 1) * paperWeight;
                pixels.data[offset + channel] = pixels.data[offset + channel]! * gain;
            }
        }
    }
    context.putImageData(pixels, 0, 0);
}

export function renderPhotoPage(
    image: HTMLImageElement, canvas: HTMLCanvasElement, maxSide: number, adjustment?: PhotoAdjustment,
): void {
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        throw new Error('No se pudo preparar la imagen.');
    }
    const crop = adjustment?.crop;
    let context: CanvasRenderingContext2D;
    if (crop && !isFullPhoto(crop)) {
        if (!isValidPhotoCrop(crop)) throw new Error('Revisá las esquinas del recorte.');
        context = straightenPhoto(image, canvas, crop, maxSide);
    } else {
        const [width, height] = fitSize(image.naturalWidth, image.naturalHeight, maxSide);
        context = photoContext(canvas, width, height);
        context.drawImage(image, 0, 0, width, height);
    }
    if (adjustment?.reduceShadows) reducePaperShadows(context);
}
