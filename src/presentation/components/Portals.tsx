import {DirectoryActions} from './DirectoryActions';
/**
 * Componente **Portals** – Vista de directorio de portales e instituciones médicas.
 *
 * Permite listar, buscar, crear, editar y eliminar portales. Cada portal agrupa
 * estudios por nombre de institución y expone un enlace externo opcional.
 *
 * Estado:
 * - Lee `portals`, `studies`, `filters`, `view` desde signals globales (`../state/store`).
 * - Estado local: formulario (edición/creación), búsqueda, mensajes de feedback, loading.
 *
 * Persistencia:
 * - Online: usa `drivePortalRepo.save/delete` + actualización optimista de `portals` signal.
 * - Offline: encola en `Outbox` vía `enqueueOffline` (requiere Web Locks).
 * - Verifica `driveAuth.getAccessToken()` antes y después de cada mutación para detectar
 *   cambio de cuenta; aborta si la sesión cambió.
 *
 * Accesibilidad:
 * - `<dialog>` nativo para formulario (focus trap nativo).
 * - `role="alert"` para mensajes de error/éxito.
 * - `aria-labelledby` en secciones y diálogo.
 * - Navegación por teclado completa.
 *
 * @example
 * ```tsx
 * import {Portals} from './Portals';
 * // En LibraryPage, renderizado condicional cuando view === 'portales'
 * <Portals />
 * ```
 */
import {useRef, useState} from 'preact/hooks';
import {driveAuth, drivePortalRepo} from '@data';
import {Outbox} from '@data/outbox';
import {matchesWordPrefix, normalize, viewerURL} from '@domain/utils';
import type {Portal} from '@domain/models';
import {isLocalDemo, portals, studies, studiesReady} from '../state/store';
import {enqueueOffline} from '../utils/enqueueOffline';
import {preferences} from '../state/preferencesStore';
import {useFocusTrap, useModalDialog} from '../utils/focusTrap';
import {ConfirmActionDialog} from './ConfirmActionDialog';
import {CatalogRenameDialog} from './CatalogRenameDialog';
import {renamePortalAndStudies} from '../utils/studyBatch';

const outbox = new Outbox();

export function Portals({onViewStudies}: { onViewStudies: (portal: string) => void }) {
    const {consultationMode} = preferences.value;
    const [editing, setEditing] = useState<Portal | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [query, setQuery] = useState('');
    const [pendingDelete, setPendingDelete] = useState<Portal | null>(null);
    const [renaming, setRenaming] = useState<Portal | null>(null);
    const dialogRef = useRef<HTMLDialogElement>(null);

    useFocusTrap(dialogRef, formOpen);
    useModalDialog(dialogRef, formOpen);

    const openNew = () => {
        setMessage('');
        setEditing(null);
        setFormOpen(true);
    };

    const openEdit = (portal: Portal) => {
        setMessage('');
        setEditing(portal);
        setFormOpen(true);
    };

    const close = () => {
        setFormOpen(false);
        setEditing(null);
    };

    const cancelForm = () => {
        setMessage('');
        close();
    };

    /**
     * Guarda (crea o actualiza) un portal.
     * Valida nombre, verifica cuenta, comprueba cola pendiente, y decide online/offline.
     * Online: `drivePortalRepo.save` + actualización optimista del signal `portals`.
     * Offline: `enqueueOffline` → `outbox.enqueuePortalSave` + evento `mis-estudios-outbox-changed`.
     * Verifica token antes y después de la operación para detectar cambio de cuenta.
     */
    async function save(form: HTMLFormElement) {
        const data = new FormData(form);
        const displayName = String(data.get('name') ?? '').trim();
        setBusy(true);
        setMessage('');
        try {
            if (!displayName) {
                setMessage('Ingresá un nombre para el portal.');
                setBusy(false);
                return;
            }
            const draft = {
                id: editing?.id,
                revision: editing?.revision,
                name: editing?.name ?? displayName,
                displayName,
                url: viewerURL(String(data.get('url') ?? '').trim()),
                notes: String(data.get('notes') ?? ''),
            };
            if (isLocalDemo.value) {
                const saved: Portal = {
                    id: draft.id || `demo-portal-${Date.now()}`,
                    revision: '1',
                    name: draft.name,
                    displayName: draft.displayName,
                    url: draft.url,
                    notes: draft.notes,
                };
                portals.value = [...portals.value.filter((portal) => portal.id !== saved.id), saved];
                setEditing(null);
                form.reset();
                setFormOpen(false);
                return;
            }
            const token = await driveAuth.getAccessToken();
            const owner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
            if (!owner) {
                setMessage('Conectate primero para verificar tu cuenta.');
                setBusy(false);
                return;
            }
            if (draft.id && (await outbox.list(owner)).some((item) => item.portalId === draft.id)) {
                setMessage('Este portal ya tiene un cambio pendiente.');
                setBusy(false);
                return;
            }
            if (!navigator.onLine) {
                if (!navigator.locks) {
                    setMessage('Este navegador no admite la sincronización segura sin conexión.');
                    setBusy(false);
                    return;
                }
                await enqueueOffline(owner, () => outbox.enqueuePortalSave(owner, draft), token);
                if (await driveAuth.getAccessToken() !== token) return;
                window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
                setEditing(null);
                form.reset();
                setFormOpen(false);
                setMessage('Portal guardado en este dispositivo; se sincronizará al volver la conexión.');
                return;
            }
            if (await driveAuth.getAccessToken() !== token) throw new Error('La cuenta cambió. Volvé a intentar.');
            const saved = await drivePortalRepo.save(draft);
            if (await driveAuth.getAccessToken() !== token) return;
            portals.value = [...portals.value.filter((portal) => portal.id !== saved.id), saved];
            setEditing(null);
            form.reset();
            setFormOpen(false);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'No se pudo guardar el portal.');
        } finally {
            setBusy(false);
        }
    }

    /**
     * Abre el diálogo de confirmación antes de eliminar un portal.
     */
    function remove(portal: Portal) {
        setPendingDelete(portal);
    }

    /**
     * Elimina un portal tras confirmación.
     * Verifica cuenta, comprueba cola pendiente, decide online/offline.
     * Online: `drivePortalRepo.delete` + filtro optimista en `portals` signal.
     * Offline: `enqueueOffline` → `outbox.enqueuePortalDelete` + evento.
     * Verifica token antes y después.
     */
    async function executeRemove(portal: Portal) {
        setBusy(true);
        setMessage('');
        try {
            if (isLocalDemo.value) {
                portals.value = portals.value.filter((item) => item.id !== portal.id);
                return;
            }
            const token = await driveAuth.getAccessToken();
            const owner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
            if (!owner) {
                setMessage('Conectate primero para verificar tu cuenta.');
                setBusy(false);
                return;
            }
            if ((await outbox.list(owner)).some((item) => item.portalId === portal.id)) {
                setMessage('Este portal ya tiene un cambio pendiente.');
                setBusy(false);
                return;
            }
            if (!navigator.onLine) {
                if (!navigator.locks) {
                    setMessage('Este navegador no admite la sincronización segura sin conexión.');
                    setBusy(false);
                    return;
                }
                await enqueueOffline(owner, () => outbox.enqueuePortalDelete(owner, portal), token);
                if (await driveAuth.getAccessToken() !== token) return;
                window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
                setMessage('Eliminación pendiente de sincronización.');
                return;
            }
            if (await driveAuth.getAccessToken() !== token) throw new Error('La cuenta cambió. Volvé a intentar.');
            await drivePortalRepo.delete(portal);
            if (await driveAuth.getAccessToken() !== token) return;
            portals.value = portals.value.filter((item) => item.id !== portal.id);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'No se pudo eliminar el portal.');
        } finally {
            setBusy(false);
            setPendingDelete(null);
        }
    }

    const normalizedQuery = normalize(query);
    const filtered = portals.value.filter((portal) => {
        if (!normalizedQuery) return true;
        return [portal.displayName, portal.name, portal.url, consultationMode ? '' : portal.notes ?? ''].some((value) => matchesWordPrefix(normalize(value), normalizedQuery));
    });

    return (
        <section className="portals" aria-labelledby="portals-title">
            <div className="portals-head">
                <div>
                    <p className="eyebrow">Directorio</p>
                    <h2 id="portals-title">Portales e instituciones</h2>
                    <p className="portals-desc">Accesos guardados y estudios vinculados a cada institución.</p>
                </div>
                <div className="portals-head-actions">
                    <span className="count-badge">{portals.value.length}</span>
                    <button className="button primary" type="button" onClick={openNew}>
                        <svg className="icon">
                            <use href="#i-plus"/>
                        </svg>
                        Agregar portal
                    </button>
                </div>
            </div>

            <div className="portals-toolbar">
                <label className="portals-search">
                    <svg className="icon">
                        <use href="#i-search"/>
                    </svg>
                    <span className="sr-only">Buscar portales</span>
                    <input id="portal-search" type="search" placeholder="Buscar portales…"
                           value={query} onInput={(event) => setQuery((event.target as HTMLInputElement).value)}/>
                </label>
            </div>

            {!formOpen && message && <p className="portals-message" role="alert">{message}</p>}

            {filtered.length ? (
                <ul id="portals-list" className="record-card-grid">
                    {filtered.map((portal) => {
                        const count = studies.value.filter((study) => normalize(study.portal) === normalize(portal.name)).length;
                        const initial = Array.from(portal.displayName.trim())[0]?.toUpperCase() || 'P';
                        return (
                            <li className="portal-card" key={portal.id}>
                                <div className="portal-card-head">
                                    <span className="portal-logo" aria-hidden="true">{initial}</span>
                                    <div className="portal-card-title">
                                        <h3>
                                            <button
                                                className="card-title-action card-studies-action"
                                                type="button"
                                                aria-label={`Ver estudios de ${portal.displayName}`}
                                                onClick={() => onViewStudies(portal.name)}
                                            >
                                                <span>{portal.displayName}</span>
                                                <svg className="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg>
                                            </button>
                                        </h3>
                                        {!consultationMode && portal.notes && <p>{portal.notes}</p>}
                                    </div>
                                </div>
                                <div className="portal-card-meta">
                                    <span className="count-badge">{count} {count === 1 ? 'estudio' : 'estudios'}</span>
                                    {portal.url && (
                                        <a className="portal-link" href={portal.url} target="_blank"
                                           rel="noopener noreferrer">
                                            Abrir portal <svg className="icon">
                                            <use href="#i-external"/>
                                        </svg>
                                        </a>
                                    )}
                                </div>
                                <div className="portal-card-actions">
                                    <DirectoryActions name={portal.displayName}>
                                    <button className="button ghost icon-button" type="button"
                                            aria-label={`Editar ${portal.displayName}`}
                                            title="Editar portal"
                                            onClick={() => openEdit(portal)}>
                                        <svg className="icon" aria-hidden="true"><use href="#i-edit"/></svg>
                                    </button>
                                    <button className="button ghost icon-button portal-delete" type="button"
                                            aria-label={`Eliminar ${portal.displayName}`}
                                            title="Eliminar portal"
                                            disabled={busy} onClick={() => void remove(portal)}>
                                        <svg className="icon" aria-hidden="true"><use href="#i-trash"/></svg>
                                    </button>
                                    </DirectoryActions>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="portal-empty">
                    <span className="portal-empty-icon"><svg className="icon"><use href="#i-globe"/></svg></span>
                    <p>{normalizedQuery ? 'No hay portales que coincidan con la búsqueda.' : 'Todavía no hay portales guardados.'}</p>
                    {normalizedQuery ? (
                        <button className="button secondary" type="button"
                                onClick={() => setQuery('')}>Limpiar búsqueda</button>
                    ) : (
                        <button className="button secondary" type="button" onClick={openNew}>Agregar
                            portal</button>
                    )}
                </div>
            )}

            <dialog ref={dialogRef} id="portal-dialog" className="dialog portal-dialog"
                    aria-labelledby="portal-dialog-title"
                    onCancel={(event) => {
                        event.preventDefault();
                        if (!busy) cancelForm();
                    }}
                    onClose={close}>
                <form id="portal-form" key={editing?.id ?? 'new'} onSubmit={(event) => {
                    event.preventDefault();
                    void save(event.currentTarget);
                }}>
                    <div className="dialog-heading">
                        <div>
                            <p className="eyebrow">Directorio</p>
                            <h2 id="portal-dialog-title">{editing ? 'Editar portal' : 'Agregar portal'}</h2>
                        </div>
                        <button className="icon-button" type="button" aria-label="Cerrar" onClick={cancelForm}
                                disabled={busy}>
                            <svg className="icon">
                                <use href="#i-close"/>
                            </svg>
                        </button>
                    </div>

                    <fieldset disabled={busy}>
                        <div className="portal-form-grid">
                            <label>Nombre <input id="portal-name" name="name" required maxLength={120}
                                                 defaultValue={editing?.displayName ?? ''}/></label>
                            <label><span className="field-label">Enlace <small
                                aria-hidden="true">Opcional</small></span> <input id="portal-url" name="url" type="url"
                                                                                  defaultValue={editing?.url ?? ''}/></label>
                            <label className="wide consultation-private"><span className="field-label">Notas <small
                                aria-hidden="true">Opcional</small></span> <textarea name="notes"
                                                                                     defaultValue={editing?.notes ?? ''}/></label>
                            {editing && (
                                <div className="catalog-rename-section wide">
                                    <p>
                                        ¿Querés cambiar el nombre en todos sus estudios o unificarlo con otro portal?
                                    </p>
                                    <button
                                        className="button secondary button-sm"
                                        type="button"
                                        aria-label={`Renombrar / Unificar ${editing.displayName}`}
                                        disabled={busy || (!studiesReady.value && !isLocalDemo.value)}
                                        onClick={() => {
                                            const targetPortal = editing;
                                            setMessage('');
                                            close();
                                            setRenaming(targetPortal);
                                        }}
                                    >
                                        Renombrar / Unificar
                                    </button>
                                </div>
                            )}
                        </div>
                        {formOpen && message && <p className="form-error" role="alert">{message}</p>}
                        <div className="dialog-actions">
                            <button className="button secondary" type="button" onClick={cancelForm}
                                    disabled={busy}>Cancelar
                            </button>
                            <button className="button primary" type="submit"
                                    disabled={busy || (!driveAuth.configured && !isLocalDemo.value)}>{busy ? 'Guardando…' : 'Guardar portal'}</button>
                        </div>
                    </fieldset>
                </form>
            </dialog>

            {renaming && (
                <CatalogRenameDialog source={renaming.displayName}
                                     targets={portals.value.flatMap(item =>
                                         item.id && item.id !== renaming.id ? [{id: item.id, name: item.displayName}] : [],
                                     )}
                                     onSave={(name, id) => {
                                         const target = id ? portals.value.find(item => item.id === id) : undefined;
                                         return renamePortalAndStudies(renaming, target?.name ?? name, target);
                                     }}
                                     onClose={() => setRenaming(null)} onSaved={setMessage}/>
            )}
            <ConfirmActionDialog
                open={Boolean(pendingDelete)}
                title="Eliminar portal"
                message={pendingDelete ? `¿Eliminar el portal ${pendingDelete.displayName}?` : ''}
                confirmLabel="Eliminar portal"
                busy={busy}
                onConfirm={() => {
                    if (pendingDelete) void executeRemove(pendingDelete);
                }}
                onCancel={() => setPendingDelete(null)}
            />
        </section>
    );
}
