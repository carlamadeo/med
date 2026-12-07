import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, describe, expect, it} from 'vitest';
import {AccessSection} from '@presentation/components/AccessSection';

const publicDir = resolve(process.cwd(), 'public');

function readPublic(file: string): string {
    return readFileSync(resolve(publicDir, file), 'utf8');
}

describe('public legal pages', () => {
    it('ships privacy policy, terms of service, and shared legal stylesheet', () => {
        expect(existsSync(resolve(publicDir, 'legal.css'))).toBe(true);
        expect(existsSync(resolve(publicDir, 'privacidad.html'))).toBe(true);
        expect(existsSync(resolve(publicDir, 'terminos.html'))).toBe(true);
    });

    it.each([
        ['privacidad.html', 'Política de privacidad'],
        ['terminos.html', 'Términos y condiciones'],
    ])('%s uses relative assets, strict CSP, and Spanish metadata', (file, heading) => {
        const html = readPublic(file);
        expect(html).toContain('<html lang="es-AR">');
        expect(html).toContain('http-equiv="Content-Security-Policy"');
        expect(html).toContain('href="./legal.css"');
        expect(html).toContain('href="./icon.svg"');
        expect(html).toContain('href="./"');
        expect(html).toContain(`<h1>${heading}</h1>`);
    });

    it('privacidad.html documents requested Google scopes and limited use policy', () => {
        const html = readPublic('privacidad.html');
        expect(html).toContain('https://www.googleapis.com/auth/drive.file');
        expect(html).toContain('https://www.googleapis.com/auth/calendar.app.created');
        expect(html).toContain('Google API Services User Data Policy');
        expect(html).toContain('href="./terminos.html"');
    });

    it('terminos.html includes the non-medical-advice disclaimer and privacy link', () => {
        const html = readPublic('terminos.html');
        expect(html).toContain('No brinda diagnóstico');
        expect(html).toContain('href="./privacidad.html"');
    });
});

describe('AccessSection legal links', () => {
    let container: HTMLElement | null = null;

    afterEach(async () => {
        if (container) {
            const target = container;
            container = null;
            await act(() => render(null, target));
            target.remove();
        }
    });

    it('renders links to the privacy policy and terms of service', async () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        await act(() => {
            render(
                h(AccessSection, {
                    onConnect: () => undefined,
                    error: null,
                    bootFailed: false,
                    configured: true,
                }),
                container!,
            );
        });

        const privacyLink = container.querySelector<HTMLAnchorElement>('a[href="./privacidad.html"]');
        const termsLink = container.querySelector<HTMLAnchorElement>('a[href="./terminos.html"]');
        expect(privacyLink?.textContent).toBe('Política de privacidad');
        expect(termsLink?.textContent).toBe('Términos y condiciones');
    });
});
