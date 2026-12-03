import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {storage} from '@core/storage';
import {driveAuth, driveStudyRepo} from '@data';
import type {Study} from '@domain/models';
import {DocumentViewerDialog} from '@presentation/components/DocumentViewerDialog';
import {resetFakeDrive} from './fake-drive';

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('DocumentViewerDialog', () => {
    const root = document.createElement('div');
    let study: Study;
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;

    beforeEach(async () => {
        resetFakeDrive();
        await storage.clearStudyCache();
        await driveAuth.signOut();
        await driveAuth.signIn();
        HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
            this.setAttribute('open', '');
        };
        HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
            this.removeAttribute('open');
        };
        URL.createObjectURL = vi.fn(() => 'blob:mock-preview');
        URL.revokeObjectURL = vi.fn();
        document.body.append(root);
        const token = await driveAuth.getAccessToken();
        study = await driveStudyRepo.save({
            title: 'Radiografía de tórax',
            date: '2026-05-01',
            types: ['Radiografía'],
            doctor: 'Dr. Imagen',
            specialty: 'Diagnóstico',
            portal: '',
            viewer: '',
            reportName: 'rx.png',
            operationId: '',
            file: new File([PNG_HEADER], 'rx.png', {type: 'image/png'}),
        }, token);
    });

    afterEach(async () => {
        await act(() => render(null, root));
        root.remove();
        URL.createObjectURL = originalCreateObjectUrl;
        URL.revokeObjectURL = originalRevokeObjectUrl;
        Object.defineProperty(navigator, 'onLine', {value: true, configurable: true});
        await driveAuth.signOut();
        vi.restoreAllMocks();
    });

    it('loads an image attachment, controls zoom/rotation, and closes on sign-out', async () => {
        const onClose = vi.fn();
        await act(async () => {
            render(h(DocumentViewerDialog, {study, onClose}), root);
        });

        await vi.waitFor(() => {
            expect(root.querySelector('img.doc-preview-image')).not.toBeNull();
        });

        const zoomIn = root.querySelector<HTMLButtonElement>('button[aria-label="Acercar"]')!;
        const rotateBtn = root.querySelector<HTMLButtonElement>('button[aria-label="Rotar 90 grados"]')!;
        await act(async () => {
            zoomIn.click();
            rotateBtn.click();
        });
        expect(root.textContent).toContain('125%');
        expect(root.querySelector<HTMLImageElement>('img.doc-preview-image')?.style.transform).toContain('rotate(90deg)');

        await act(async () => {
            await driveAuth.signOut();
        });
        expect(onClose).toHaveBeenCalled();
    });

    it('shows a Spanish offline message when navigator.onLine is false', async () => {
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true});
        await act(async () => {
            render(h(DocumentViewerDialog, {study, onClose: vi.fn()}), root);
        });
        await vi.waitFor(() => {
            expect(root.textContent).toContain('Conectate a internet para ver el documento.');
        });
    });
});
