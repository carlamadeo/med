// A self-contained synthetic report. No patient documents or Google credentials are used.
export function pdf(objects: string[]) {
    let content = '%PDF-1.4\n';
    const offsets = [0];
    for (const [index, object] of objects.entries()) {
        offsets.push(Buffer.byteLength(content, 'latin1'));
        content += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = Buffer.byteLength(content, 'latin1');
    content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    content += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(content, 'latin1').toString('base64');
}

export function textLabPdf(rows: string[][]): string {
    const text = rows.map((row, index) => row.map((cell, column) =>
        `1 0 0 1 ${[50, 230, 330, 430][column]} ${740 - index * 25} Tm (${cell}) Tj`).join(' ')).join(' ');
    const stream = `BT /F1 12 Tf ${text} ET`;
    return pdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ]);
}

export function scannedPdf(jpeg: string, width: number, height: number): string {
    const image = Buffer.from(jpeg, 'base64').toString('latin1');
    const pageHeight = Math.round(595 * height / width);
    const paint = `q 595 0 0 ${pageHeight} 0 0 cm /Im1 Do Q`;
    return pdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 ${pageHeight}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>`,
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n${image}\nendstream`,
        `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`,
    ]);
}
