import {afterEach, describe, expect, it, vi} from 'vitest';
import {
    extractGoogleAppId,
    isGooglePickerConfigured,
    pickDriveDocuments,
    pickDriveFolder,
    resetGooglePickerLoaderForTests,
} from '@data/google-picker';

function stubGooglePicker(action: 'picked' | 'cancel', docs: Array<{id?: string; name?: string; mimeType?: string}>) {
    let capturedCallback: ((data: {action: string; docs?: typeof docs}) => void) | undefined;
    const setVisible = vi.fn();

    class FakeDocsView {
        setIncludeFolders = vi.fn().mockReturnThis();
        setSelectFolderEnabled = vi.fn().mockReturnThis();
        setMimeTypes = vi.fn().mockReturnThis();
    }

    class FakePickerBuilder {
        addView = vi.fn().mockReturnThis();
        enableFeature = vi.fn().mockReturnThis();
        setOAuthToken = vi.fn().mockReturnThis();
        setDeveloperKey = vi.fn().mockReturnThis();
        setAppId = vi.fn().mockReturnThis();
        setTitle = vi.fn().mockReturnThis();
        setLocale = vi.fn().mockReturnThis();
        setCallback = vi.fn((cb: (data: {action: string; docs?: typeof docs}) => void) => {
            capturedCallback = cb;
            return this;
        });
        build = vi.fn(() => ({
            setVisible: (visible: boolean) => {
                setVisible(visible);
                if (visible) capturedCallback?.({action, docs});
            },
        }));
    }

    (window as unknown as {gapi?: unknown}).gapi = {
        load: (_name: string, opts: {callback: () => void}) => opts.callback(),
    };
    (window as unknown as {google?: Record<string, unknown>}).google = {
        picker: {
            Action: {PICKED: 'picked', CANCEL: 'cancel'},
            Feature: {MULTISELECT_ENABLED: 'multi', SUPPORT_DRIVES: 'drives'},
            ViewId: {DOCS: 'DOCS', FOLDERS: 'FOLDERS'},
            DocsView: FakeDocsView,
            PickerBuilder: FakePickerBuilder,
        },
    };
    return {setVisible};
}

afterEach(() => {
    delete (window as unknown as {gapi?: unknown}).gapi;
    delete (window as unknown as {google?: Record<string, unknown>}).google;
    resetGooglePickerLoaderForTests();
    vi.restoreAllMocks();
});

describe('google-picker', () => {
    it('extracts app ID and checks configuration', () => {
        expect(extractGoogleAppId('987654321-abc.apps.googleusercontent.com')).toBe('987654321');
        expect(extractGoogleAppId('invalid')).toBe('');
        expect(isGooglePickerConfigured({
            GOOGLE_API_KEY: 'AIzaTestKey123',
            GOOGLE_CLIENT_ID: '987654321-abc.apps.googleusercontent.com',
        })).toBe(true);
        expect(isGooglePickerConfigured({
            GOOGLE_API_KEY: '',
            GOOGLE_CLIENT_ID: '987654321-abc.apps.googleusercontent.com',
        })).toBe(false);
    });

    it('returns the selected folder or null when cancelled', async () => {
        const cfg = {
            GOOGLE_API_KEY: 'AIzaTestKey123',
            GOOGLE_CLIENT_ID: '123456789-test.apps.googleusercontent.com',
        };
        stubGooglePicker('picked', [{id: 'folder-1', name: 'Estudios médicos'}]);
        await expect(pickDriveFolder('token-1', cfg)).resolves.toEqual({
            id: 'folder-1',
            name: 'Estudios médicos',
        });

        stubGooglePicker('cancel', []);
        await expect(pickDriveFolder('token-1', cfg)).resolves.toBeNull();
    });

    it('returns selected documents and filters incomplete items', async () => {
        const cfg = {
            GOOGLE_API_KEY: 'AIzaTestKey123',
            GOOGLE_CLIENT_ID: '123456789-test.apps.googleusercontent.com',
        };
        stubGooglePicker('picked', [
            {id: 'doc-1', name: 'laboratorio.pdf', mimeType: 'application/pdf'},
            {id: 'doc-2', name: 'rx.jpg', mimeType: 'image/jpeg'},
            {name: 'sin-id.pdf'},
        ]);
        await expect(pickDriveDocuments('token-1', cfg)).resolves.toEqual([
            {id: 'doc-1', name: 'laboratorio.pdf', mimeType: 'application/pdf', sizeBytes: 0},
            {id: 'doc-2', name: 'rx.jpg', mimeType: 'image/jpeg', sizeBytes: 0},
        ]);
    });
});
