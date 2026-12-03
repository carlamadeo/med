import {CONFIG, type Config} from '@core/config';

const PICKER_SCRIPT_URL = 'https://apis.google.com/js/api.js';
const ALLOWED_PICKER_MIMES = 'application/pdf,image/jpeg,image/png';

export interface PickedDriveFolder {
    id: string;
    name: string;
}

export interface PickedDriveDocument {
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
}

interface PickerDocument {
    id?: string;
    name?: string;
    mimeType?: string;
    sizeBytes?: number;
}

interface PickerCallbackData {
    action?: string;
    docs?: PickerDocument[];
}

interface PickerDocsView {
    setIncludeFolders(include: boolean): PickerDocsView;
    setSelectFolderEnabled(enabled: boolean): PickerDocsView;
    setMimeTypes(mimes: string): PickerDocsView;
}

interface PickerBuilder {
    addView(view: PickerDocsView): PickerBuilder;
    enableFeature(feature: string): PickerBuilder;
    setOAuthToken(token: string): PickerBuilder;
    setDeveloperKey(key: string): PickerBuilder;
    setAppId(appId: string): PickerBuilder;
    setLocale(locale: string): PickerBuilder;
    setCallback(cb: (data: PickerCallbackData) => void): PickerBuilder;
    build(): { setVisible(visible: boolean): void };
}

interface PickerNamespace {
    Action: { PICKED: string; CANCEL: string };
    Feature: { MULTISELECT_ENABLED: string };
    ViewId: { DOCS: string; FOLDERS: string };
    DocsView: new (viewId?: string) => PickerDocsView;
    PickerBuilder: new () => PickerBuilder;
}

declare global {
    interface Window {
        gapi?: {
            load(module: string, options: { callback: () => void; onerror?: () => void }): void;
        };
    }
}

function getPickerNamespace(): PickerNamespace | undefined {
    return (window as unknown as { google?: { picker?: PickerNamespace } }).google?.picker;
}

let loaderPromise: Promise<void> | null = null;

export function extractGoogleAppId(clientId: string = CONFIG.GOOGLE_CLIENT_ID): string {
    const match = /^(\d+)-[\w-]+\.apps\.googleusercontent\.com$/.exec(clientId.trim());
    return match?.[1] ?? '';
}

export function isGooglePickerConfigured(config: Pick<Config, 'GOOGLE_API_KEY' | 'GOOGLE_CLIENT_ID'> = CONFIG): boolean {
    return Boolean(config.GOOGLE_API_KEY.trim() && extractGoogleAppId(config.GOOGLE_CLIENT_ID));
}

export function resetGooglePickerLoaderForTests(): void {
    loaderPromise = null;
}

export function loadGooglePickerApi(): Promise<void> {
    if (getPickerNamespace()) return Promise.resolve();
    if (loaderPromise) return loaderPromise;

    loaderPromise = new Promise<void>((resolve, reject) => {
        const initPicker = () => {
            if (getPickerNamespace()) {
                resolve();
                return;
            }
            if (!window.gapi?.load) {
                loaderPromise = null;
                reject(new Error('No se pudo inicializar Google Picker.'));
                return;
            }
            window.gapi.load('picker', {
                callback: () => {
                    if (getPickerNamespace()) resolve();
                    else {
                        loaderPromise = null;
                        reject(new Error('Google Picker no quedó disponible.'));
                    }
                },
                onerror: () => {
                    loaderPromise = null;
                    reject(new Error('No se pudo cargar Google Picker.'));
                },
            });
        };

        if (window.gapi?.load) {
            initPicker();
            return;
        }

        const existing = document.querySelector<HTMLScriptElement>(`script[src="${PICKER_SCRIPT_URL}"]`);
        if (existing) {
            existing.addEventListener('load', initPicker, {once: true});
            existing.addEventListener('error', () => {
                loaderPromise = null;
                reject(new Error('No se pudo cargar el script de Google Picker.'));
            }, {once: true});
            return;
        }

        const script = document.createElement('script');
        script.src = PICKER_SCRIPT_URL;
        script.async = true;
        script.onload = initPicker;
        script.onerror = () => {
            loaderPromise = null;
            reject(new Error('No se pudo cargar el script de Google Picker.'));
        };
        document.head.append(script);
    });

    return loaderPromise;
}

async function openPicker(
    token: string,
    configure: (picker: PickerNamespace, builder: PickerBuilder) => void,
    config: Pick<Config, 'GOOGLE_API_KEY' | 'GOOGLE_CLIENT_ID'> = CONFIG,
): Promise<PickerDocument[] | null> {
    const appId = extractGoogleAppId(config.GOOGLE_CLIENT_ID);
    const apiKey = config.GOOGLE_API_KEY.trim();
    if (!appId || !apiKey) {
        throw new Error('Falta configurar GOOGLE_API_KEY o GOOGLE_CLIENT_ID para Google Picker.');
    }
    await loadGooglePickerApi();
    const picker = getPickerNamespace();
    if (!picker) throw new Error('Google Picker no está disponible.');

    return new Promise<PickerDocument[] | null>((resolve) => {
        const builder = new picker.PickerBuilder()
            .setOAuthToken(token)
            .setDeveloperKey(apiKey)
            .setAppId(appId)
            .setLocale('es')
            .setCallback((data: PickerCallbackData) => {
                if (data.action === picker.Action.PICKED) {
                    resolve(data.docs ?? []);
                } else if (data.action === picker.Action.CANCEL) {
                    resolve(null);
                }
            });
        configure(picker, builder);
        builder.build().setVisible(true);
    });
}

export async function pickDriveFolder(
    token: string,
    config: Pick<Config, 'GOOGLE_API_KEY' | 'GOOGLE_CLIENT_ID'> = CONFIG,
): Promise<PickedDriveFolder | null> {
    const docs = await openPicker(token, (picker, builder) => {
        const view = new picker.DocsView(picker.ViewId.FOLDERS)
            .setIncludeFolders(true)
            .setSelectFolderEnabled(true)
            .setMimeTypes('application/vnd.google-apps.folder');
        builder.addView(view);
    }, config);
    const first = docs?.[0];
    if (!first?.id) return null;
    return {id: first.id, name: first.name || 'Carpeta seleccionada'};
}

export async function pickDriveDocuments(
    token: string,
    config: Pick<Config, 'GOOGLE_API_KEY' | 'GOOGLE_CLIENT_ID'> = CONFIG,
): Promise<PickedDriveDocument[]> {
    const docs = await openPicker(token, (picker, builder) => {
        const view = new picker.DocsView(picker.ViewId.DOCS)
            .setMimeTypes(ALLOWED_PICKER_MIMES);
        builder.addView(view).enableFeature(picker.Feature.MULTISELECT_ENABLED);
    }, config);
    if (!docs?.length) return [];
    return docs
        .filter((item): item is PickerDocument & { id: string } => Boolean(item.id))
        .map(item => ({
            id: item.id,
            name: item.name || 'Documento',
            mimeType: item.mimeType || 'application/pdf',
            sizeBytes: Number(item.sizeBytes) || 0,
        }));
}
