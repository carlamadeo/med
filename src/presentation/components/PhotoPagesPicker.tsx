import {useState} from 'preact/hooks';
import {isFullPhoto} from '@data/photo-page-image';
import type {PhotoAdjustment} from '@data/photo-page-image';
import {MAX_PHOTO_PAGES} from '@data/photo-pages-pdf';
import type {PhotoPage} from '@data/photo-pages-pdf';
import {PhotoPageEditor} from './PhotoPageEditor';

function adjustmentLabel(adjustment: PhotoAdjustment): string {
    const cropped = !isFullPhoto(adjustment.crop);
    if (cropped && adjustment.reduceShadows) return 'Editada (recorte y menos sombras)';
    if (cropped) return 'Editada (recorte)';
    return 'Editada (menos sombras)';
}

interface PhotoPagesPickerProps {
    disabled: boolean;
    onCreate: (pages: readonly PhotoPage[]) => Promise<boolean>;
}

export function PhotoPagesPicker({disabled, onCreate}: PhotoPagesPickerProps) {
    const [pages, setPages] = useState<Array<PhotoPage & {key: string}>>([]);
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState('');
    const blocked = disabled || creating;
    const editing = pages.find(page => page.key === editingKey);

    function add(input: HTMLInputElement) {
        const choices = [...(input.files ?? [])];
        input.value = '';
        if (choices.length + pages.length > MAX_PHOTO_PAGES) {
            setError(`Podés incluir hasta ${MAX_PHOTO_PAGES} fotos.`);
            return;
        }
        setError('');
        setPages([...pages, ...choices.map(file => ({key: crypto.randomUUID(), file}))]);
    }

    function move(index: number, delta: -1 | 1) {
        const page = pages[index];
        if (!page || index + delta < 0 || index + delta >= pages.length) return;
        const next = pages.slice();
        next.splice(index, 1);
        next.splice(index + delta, 0, page);
        setPages(next);
    }

    async function create() {
        setCreating(true);
        try {
            if (await onCreate(pages)) setPages([]);
        } finally {
            setCreating(false);
        }
    }

    return <details className="editor-advanced">
        <summary>Crear un PDF con fotos</summary>
        <div className="dropzone-actions">
            <label className="button secondary dropzone-button">
                <span>Elegir fotos</span>
                <input type="file" name="gallery-pages" accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                       disabled={blocked} multiple onChange={event => add(event.currentTarget)}/>
            </label>
            <label className="button ghost dropzone-camera-button">
                <span>Fotografiar página</span>
                <input type="file" name="camera-page" accept="image/jpeg,image/png" capture="environment"
                       disabled={blocked} onChange={event => add(event.currentTarget)}/>
            </label>
        </div>
        {error && <p className="hint" role="alert">{error}</p>}
        {pages.length > 0 && <>
            <ol aria-label="Páginas del PDF" className="photo-page-list">
                {pages.map(({key, file, adjustment}, index) => <li key={key}>
                    <span>{file.name}</span>
                    {adjustment && <span className="hint photo-page-status">{adjustmentLabel(adjustment)}</span>}
                    <div className="dropzone-actions">
                        <button type="button" className="button secondary" aria-label={`Editar ${file.name}`}
                                disabled={blocked} onClick={() => setEditingKey(key)}>Editar foto</button>
                        <button type="button" className="button ghost" aria-label={`Subir ${file.name}`}
                                disabled={blocked || index === 0} onClick={() => move(index, -1)}>Subir</button>
                        <button type="button" className="button ghost" aria-label={`Bajar ${file.name}`}
                                disabled={blocked || index === pages.length - 1} onClick={() => move(index, 1)}>Bajar</button>
                        <button type="button" className="button ghost" aria-label={`Quitar ${file.name}`}
                                disabled={blocked}
                                onClick={() => setPages(pages.filter(page => page.key !== key))}>Quitar</button>
                    </div>
                </li>)}
            </ol>
            <button type="button" className="button secondary" disabled={blocked} onClick={() => void create()}>
                {creating ? 'Creando PDF…' : `Crear PDF de ${pages.length} ${pages.length === 1 ? 'página' : 'páginas'}`}
            </button>
        </>}
        {editing && <PhotoPageEditor key={editing.key} page={editing}
                                     onCancel={() => setEditingKey(null)}
                                     onApply={adjustment => {
                                         setPages(current => current.map(page => page.key === editing.key
                                             ? {...page, adjustment}
                                             : page));
                                         setEditingKey(null);
                                     }}/>}
    </details>;
}
