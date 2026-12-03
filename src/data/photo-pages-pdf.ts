import {validateDocument} from './pdf-analysis';

const MAX_SIDE = 2000;
const MAX_BYTES = 20 * 1024 * 1024;
export const MAX_PHOTO_PAGES = 20;

interface EncodedPage {
    width: number;
    height: number;
    jpeg: Blob;
}

async function encodePhoto(file: File, signal: AbortSignal): Promise<EncodedPage> {
    const type = await validateDocument(file);
    if (type === 'application/pdf') throw new Error('Elegí fotos en formato JPEG o PNG.');
    signal.throwIfAborted();
    const url = URL.createObjectURL(new Blob([file], {type}));
    const image = new Image();
    try {
        image.src = url;
        await image.decode();
        signal.throwIfAborted();
        const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d', {alpha: false});
        if (!context) throw new Error('No se pudo preparar la imagen.');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const jpeg = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(blob => {
                if (blob?.type === 'image/jpeg') resolve(blob);
                else reject(new Error('No se pudo preparar la imagen.'));
            }, 'image/jpeg', 0.86);
        });
        signal.throwIfAborted();
        return {width: canvas.width, height: canvas.height, jpeg};
    } finally {
        URL.revokeObjectURL(url);
    }
}

function createPdf(pages: EncodedPage[]): File {
    // All structural text is ASCII, so string lengths equal byte offsets in the PDF.
    const parts: BlobPart[] = ['%PDF-1.4\n'];
    let length = String(parts[0]).length;
    const offsets: number[] = [0];
    const write = (...chunks: (string | Blob)[]) => {
        for (const chunk of chunks) {
            parts.push(chunk);
            length += typeof chunk === 'string' ? chunk.length : chunk.size;
        }
    };
    const object = (...chunks: (string | Blob)[]) => {
        const number = offsets.length;
        offsets.push(length);
        write(`${number} 0 obj\n`, ...chunks, '\nendobj\n');
    };

    object('<< /Type /Catalog /Pages 2 0 R >>');
    const children = pages.map((_, index) => `${index * 3 + 3} 0 R`).join(' ');
    object(`<< /Type /Pages /Count ${pages.length} /Kids [${children}] >>`);
    for (const {width, height, jpeg} of pages) {
        const landscape = width > height;
        const [pageWidth, pageHeight] = landscape ? [842, 595] : [595, 842];
        const fit = Math.min((pageWidth - 24) / width, (pageHeight - 24) / height);
        const drawWidth = Math.round(width * fit);
        const drawHeight = Math.round(height * fit);
        const x = (pageWidth - drawWidth) / 2;
        const y = (pageHeight - drawHeight) / 2;
        const imageId = offsets.length + 1;
        const contentId = imageId + 1;
        object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Photo ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
        object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`, jpeg, '\nendstream');
        const content = `q ${drawWidth} 0 0 ${drawHeight} ${x} ${y} cm /Photo Do Q`;
        object(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    }
    const startXref = length;
    write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (const offset of offsets.slice(1)) write(`${String(offset).padStart(10, '0')} 00000 n \n`);
    write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`);

    const label = pages.length === 1 ? '1 página' : `${pages.length} páginas`;
    return new File(parts, `Informe - ${label}.pdf`, {type: 'application/pdf'});
}

export async function createPhotoPagesPdf(files: readonly File[], signal: AbortSignal): Promise<File> {
    if (!files.length || files.length > MAX_PHOTO_PAGES) throw new Error(`Elegí entre 1 y ${MAX_PHOTO_PAGES} fotos.`);
    const pages: EncodedPage[] = [];
    let totalBytes = 0;
    for (const file of files) {
        signal.throwIfAborted();
        try {
            const page = await encodePhoto(file, signal);
            totalBytes += page.jpeg.size;
            pages.push(page);
        } catch {
            signal.throwIfAborted();
            throw new Error(`No se pudo abrir ${file.name}. Elegí una foto JPEG o PNG válida.`);
        }
        if (totalBytes > MAX_BYTES) throw new Error('El PDF supera el límite de 20 MB.');
    }
    const pdf = createPdf(pages);
    if (pdf.size > MAX_BYTES) throw new Error('El PDF supera el límite de 20 MB.');
    return pdf;
}
