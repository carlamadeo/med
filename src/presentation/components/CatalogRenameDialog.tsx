import {useRef, useState} from 'preact/hooks';
import {useFocusTrap, useModalDialog} from '../utils/focusTrap';

interface CatalogRenameDialogProps {
    source: string;
    targets: {id: string; name: string}[];
    onSave: (name: string, targetId?: string) => Promise<number>;
    onClose: () => void;
    onSaved: (message: string) => void;
}

export function CatalogRenameDialog({source, targets, onSave, onClose, onSaved}: CatalogRenameDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [targetId, setTargetId] = useState('');
    const [name, setName] = useState(source);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const target = targets.find(item => item.id === targetId);

    useFocusTrap(dialog);
    useModalDialog(dialog, true);

    async function submit() {
        if (busy || !name.trim()) return;
        setBusy(true);
        setError('');
        try {
            const count = await onSave(target?.name ?? name, target?.id);
            onSaved(`${count} ${count === 1 ? 'estudio vinculado actualizado' : 'estudios vinculados actualizados'}.`);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo actualizar el directorio.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <dialog ref={dialog} className="dialog catalog-rename-dialog" aria-labelledby="catalog-rename-title"
                onCancel={event => {
                    event.preventDefault();
                    if (!busy) onClose();
                }}>
            <form onSubmit={event => {
                event.preventDefault();
                void submit();
            }}>
                <div className="dialog-heading">
                    <div>
                        <h2 id="catalog-rename-title">Renombrar / Unificar</h2>
                        <p>{source}</p>
                    </div>
                    <button className="icon-button" type="button" aria-label="Cerrar" disabled={busy} onClick={onClose}>
                        <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                    </button>
                </div>
                <fieldset disabled={busy}>
                    {targets.length > 0 && (
                        <label className="field">Unificar con
                            <span className="select-control">
                                <select value={targetId} onChange={event => setTargetId(event.currentTarget.value)}>
                                    <option value="">Renombrar con un nombre nuevo</option>
                                    {targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                                </select>
                                <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                            </span>
                        </label>
                    )}
                    {target ? (
                        <p>Los estudios pasarán a {target.name}. La ficha de origen irá a la papelera si se guardan todos los cambios.</p>
                    ) : (
                        <label className="field">Nombre nuevo
                            <input required maxLength={120} value={name} onInput={event => setName(event.currentTarget.value)}/>
                        </label>
                    )}
                </fieldset>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                    <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cerrar</button>
                    <button type="submit" className="button primary" disabled={busy || (!target && !name.trim())}>
                        {busy ? 'Guardando…' : target ? 'Unificar' : 'Renombrar'}
                    </button>
                </div>
            </form>
        </dialog>
    );
}
