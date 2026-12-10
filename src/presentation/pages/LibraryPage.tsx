import {enqueueOffline} from '../utils/enqueueOffline';
import {reserveIntakeDestination, clearIntakeReservation, readIntakeReservation} from '@data/intake-reservations';
/**
 * Página principal: lista de estudios, filtros, editor y borrado.
 * Orquesta el estado reactivo (store) con los repositorios de Drive.
 */
import {useEffect, useRef, useState, useCallback} from 'preact/hooks';
import {getStudyTypes} from '@data/study-types';
import {validateDocument} from '@data/pdf-analysis';
import {cleanSpecialty, hasStudyAttachment} from '@domain/library';
import {validateStudyDraft} from '@domain/validation/study';
import {Outbox} from '@data/outbox';
import {
    driveAuth,
    driveStudyRepo,
    DriveSessionError,
} from '@data';
import {
    isSignedIn,
    isLocalDemo,
    setIsSignedIn,
    setIsLocalDemo,
    view,
    studies,
    error,
    exportError,
    recoveryError,
    setStudies,
    setError,
    setEditingStudy,
    setEditorOpen,
    setDeletingStudyId,
    setSharingStudyId,
    setSharingStudyIds,
    pendingChanges,
    visibleAppointments,
    visibleStudies,
    offline,
    studiesReady,
    studyLoadSkipped,
    directoriesReady,
} from '../state/store';
import {preferences} from '../state/preferencesStore';
import {useArchiveNavigation} from '../hooks/useArchiveNavigation';
import {useAuth} from '../hooks/useAuth';
import {useLibraryData} from '../hooks/useLibraryData';
import {useOutbox} from '../hooks/useOutbox';
import type {Study, StudyDraft} from '@domain/models';
import {
    EditorDialog,
    ConfirmDialog,
    OnboardingDialog,
    PendingChangesSection,
    AppShell,
    Resumen,
    StudyListContainer,
    AccessSection,
    AppointmentDialog,
    LibraryIntro,
    ShareDialog,
    ExportDialog,
    RecoveryDialog,
    CommandPalette,
} from '../components';
import {handleDriveError} from '../utils/driveErrorHandler';
import {StudyImportDialog} from '../components/StudyImportDialog';
import {BackupRestoreDialog} from '../components/BackupRestoreDialog';
import {AppointmentDetailDialog} from '../components/AppointmentDetailDialog';
import {StudyDetailDialog} from '../components/StudyDetailDialog';
import {StudyPrintDialog} from '../components/StudyPrintDialog';

const outbox = new Outbox();

function restoreLibraryFocus() {
    requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.getElementById('library-title')?.focus();
    });
}

export function LibraryPage() {
    const pendingId = useRef('');
    const editorTrigger = useRef<HTMLElement | null>(null);
    const editorOwner = useRef<Promise<string | null>>(Promise.resolve(null));
    const [availableTypes, setAvailableTypes] = useState<string[]>([]);
    const [typesReady, setTypesReady] = useState(false);
    const [bootFailed, setBootFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [editorError, setEditorError] = useState<string | null>(null);
    const [editorReconnectRequired, setEditorReconnectRequired] = useState(false);
    const [sessionLost, setSessionLost] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [searchDetail, setSearchDetail] = useState<{kind: 'study' | 'appointment'; id: string} | null>(null);
    const searchedStudy = searchDetail?.kind === 'study' && visibleStudies.value.find(study => study.id === searchDetail.id);
    const searchedAppointment = searchDetail?.kind === 'appointment' &&
        visibleAppointments.value.find(appointment => appointment.id === searchDetail.id);
    const [importOpen, setImportOpen] = useState(false);
    const [importGeneration, setImportGeneration] = useState(0);
    const [printingStudy, setPrintingStudy] = useState<Study | null>(null);
    const isSummary = view.value === 'resumen';
    useArchiveNavigation(isSignedIn.value, preferences.value.initialView);

    const clearEditorError = useCallback(() => {
        setEditorError(null);
        setEditorReconnectRequired(false);
    }, []);
    const requestEditorReconnect = useCallback(() => setEditorReconnectRequired(true), []);

    // Load study types on mount
    useEffect(() => {
        void getStudyTypes().then((types) => {
            setAvailableTypes(types);
            setTypesReady(true);
        }).catch(() => setBootFailed(true));
    }, []);

    const {loadStudies, loadDirectories, invalidateStudies} = useLibraryData();

    const {prepareOutbox, discardPending, resolveConflict} = useOutbox(outbox, loadStudies, loadDirectories);

    const {connectDrive} = useAuth({
        loadStudies,
        loadDirectories,
        prepareOutbox,
        editorOwner,
        setSessionLost,
        onEditorReconnect: clearEditorError,
    });

    // Keyboard shortcuts
    useEffect(() => {
        const handleShortcut = (event: KeyboardEvent) => {
            if (!isSignedIn.value || event.defaultPrevented) return;
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setPaletteOpen((prev) => !prev);
                return;
            }
            if (!typesReady || event.ctrlKey || event.metaKey || event.altKey ||
                document.querySelector('dialog[open]')) return;
            const target = event.target;
            if (target instanceof HTMLElement && !target.closest('dialog:not([open])') &&
                (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
            if (event.key.toLowerCase() === 'n' && !event.repeat) {
                event.preventDefault();
                openEditor(null);
            }
        };
        document.addEventListener('keydown', handleShortcut);
        return () => document.removeEventListener('keydown', handleShortcut);
    }, [typesReady]);

    // Demo local mode (sin cuenta Drive)
    const enterDemoMode = useCallback(() => {
        setIsLocalDemo(true);
        setIsSignedIn(true);
        studiesReady.value = true;
        directoriesReady.value = true;
        if (studies.value.length === 0) {
            setStudies([
                {
                    id: 'demo-1',
                    driveFileId: '',
                    title: 'Ecografía abdominal completa',
                    date: '2024-03-15',
                    doctor: 'Dra. Mariana López',
                    portal: 'Centro Médico Belgrano',
                    types: ['Ecografía'],
                    viewer: '',
                    reportName: '',
                    hasPdf: false,
                    driveModifiedTime: '',
                    revision: '1',
                },
                {
                    id: 'demo-2',
                    driveFileId: '',
                    title: 'Hemograma y perfil lipídico',
                    date: '2024-01-20',
                    doctor: 'Dr. Santiago Méndez',
                    portal: 'Laboratorio Central',
                    types: ['Laboratorio'],
                    viewer: '',
                    reportName: '',
                    hasPdf: false,
                    driveModifiedTime: '',
                    revision: '1',
                },
            ]);
        }
    }, []);

    // --- Editor ---
    function openEditor(studyOrDraft: Study | null | (Partial<StudyDraft> & {
        _candidateId: string;
        _candidateName: string
    }) | {
        _fromOrder: true;
        sourceAppointmentId: string;
        sourceOrderId: string;
        doctor?: string;
        specialty?: string;
        orderName?: string;
    }) {
        editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        pendingId.current = '';
        const owner = driveAuth.cachedAccountId();
        editorOwner.current = isLocalDemo.value
            ? Promise.resolve(null)
            : owner ? Promise.resolve(owner) : driveAuth.getAccountId().catch(() => null);
        clearEditorError();
        setSessionLost(false);
        if (studyOrDraft && '_candidateId' in studyOrDraft) {
            // Intake candidate: pre-fill title from candidate name, keep file
            setEditingStudy({
                ...studyOrDraft,
                id: `pending-${Date.now()}`,
                intakeSourceId: studyOrDraft._candidateId,
                title: studyOrDraft.title ?? studyOrDraft._candidateName ?? '',
                date: studyOrDraft.date ?? '',
                types: studyOrDraft.types ?? [],
                doctor: studyOrDraft.doctor ?? '',
                portal: studyOrDraft.portal ?? '',
                viewer: studyOrDraft.viewer ?? '',
                reportName: studyOrDraft.reportName ?? '',
                hasPdf: true,
                driveFileId: '',
                driveModifiedTime: '',
                revision: '',
                operationId: studyOrDraft.operationId ?? '',
                syncStatus: undefined,
                pendingAttachment: true,
            } as Study);
        } else if (studyOrDraft && '_fromOrder' in studyOrDraft) {
            setEditingStudy({
                id: '',
                driveFileId: '',
                title: '',
                date: '',
                doctor: studyOrDraft.doctor ?? '',
                specialty: studyOrDraft.specialty,
                portal: '',
                types: [],
                viewer: '',
                reportName: '',
                hasPdf: false,
                driveModifiedTime: '',
                revision: '',
                operationId: '',
                sourceAppointmentId: studyOrDraft.sourceAppointmentId,
                sourceOrderId: studyOrDraft.sourceOrderId,
            });
        } else {
            setEditingStudy(studyOrDraft as Study | null);
        }
    }

    async function verifyEditorOwner(): Promise<boolean> {
        if (isLocalDemo.value || !driveAuth.configured) {
            return true;
        }
        const owner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
        const original = await editorOwner.current;
        if (!original || original !== owner) {
            setEditorError('Este borrador pertenece a otra cuenta o no se pudo verificar su cuenta original. Reconectá la cuenta con la que lo abriste.');
            return false;
        }
        return true;
    }

    async function saveStudy(draft: StudyDraft): Promise<void> {
        if (saving) return;
        setSaving(true);
        setEditorError(null);
        try {
            const validationErrors = validateStudyDraft(draft);
            if (validationErrors.length) {
                setEditorError(validationErrors[0] ?? 'Error de validación');
                setSaving(false);
                return;
            }

            if (isLocalDemo.value || !driveAuth.configured) {
                const existing = draft.id ? studies.value.find((s) => s.id === draft.id) : null;
                const hasPdf = draft.file ? true : (draft.removeReport ? false : Boolean(existing?.hasPdf));
                const reportName = draft.file ? draft.file.name : (draft.removeReport ? '' : (draft.reportName || existing?.reportName || ''));

                const saved: Study = {
                    id: draft.id || `demo-${Date.now()}`,
                    driveFileId: '',
                    title: draft.title,
                    date: draft.date,
                    doctor: draft.doctor || '',
                    specialty: cleanSpecialty(draft.specialty ?? existing?.specialty),
                    portal: draft.portal || '',
                    types: [...draft.types],
                    viewer: draft.viewer || '',
                    reportName,
                    printed: draft.printed ?? existing?.printed,
                    hasPdf,
                    driveModifiedTime: new Date().toISOString(),
                    revision: '1',
                    operationId: draft.operationId || '',
                    sourceAppointmentId: draft.sourceAppointmentId ?? existing?.sourceAppointmentId,
                    sourceOrderId: draft.sourceOrderId ?? existing?.sourceOrderId,
                    biomarkers: draft.biomarkers ?? existing?.biomarkers,
                };
                setStudies([...studies.value.filter((item) => item.id !== saved.id), saved]);
                setEditorOpen(false);
                return;
            }

            const token = await driveAuth.getAccessToken();
            if (draft.file) {
                const type = await validateDocument(draft.file);
                if (draft.file.type !== type) {
                    draft.file = new File([draft.file], draft.file.name, {type, lastModified: draft.file.lastModified});
                }
            }
            const ownerOk = await verifyEditorOwner();
            if (!ownerOk) {
                setSaving(false);
                return;
            }
            const pendingOwner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
            const pending = pendingOwner ? await outbox.list(pendingOwner) : [];
            if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            if (draft.intakeSourceId && pending.some(item => item.kind === 'save' && item.draft?.intakeSourceId === draft.intakeSourceId)) {
                setEditorError('Este documento ya tiene un cambio pendiente de sincronización.');
                return;
            }
            if (draft.driveFileId && pending.some((item) => item.studyId === draft.driveFileId)) {
                setEditorError('Este estudio ya tiene un cambio pendiente.');
                setSaving(false);
                return;
            }
            if (draft.operationId && pending.some((item) => item.kind === 'operation-delete' && item.operationId === draft.operationId)) {
                setEditorError('La operación tiene una eliminación pendiente.');
                setSaving(false);
                return;
            }
            if (!navigator.onLine) {
                if (!navigator.locks) {
                    setEditorError('Este navegador no admite la sincronización segura sin conexión.');
                    setSaving(false);
                    return;
                }
                const owner = driveAuth.cachedAccountId();
                if (!owner) {
                    setEditorError('Conectate primero para verificar tu cuenta antes de guardar sin conexión.');
                    setSaving(false);
                    return;
                }
                await enqueueOffline(owner, async () => {
                    const current = await outbox.list(owner);
                    if (draft.intakeSourceId && current.some(item => item.kind === 'save' && item.draft?.intakeSourceId === draft.intakeSourceId)) {
                        throw new Error('Este documento ya tiene un cambio pendiente de sincronización.');
                    }
                    if (draft.intakeSourceId && await readIntakeReservation(owner, draft.intakeSourceId)) {
                        throw new Error('Conectate a Drive para confirmar el guardado anterior de este documento.');
                    }
                    await outbox.enqueueSave(owner, draft);
                }, token);
                const queued = await outbox.list(owner);
                if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                pendingChanges.value = queued;
                setEditorOpen(false);
                return;
            }
            const save = async () => {
                if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                if (draft.intakeSourceId && pendingOwner) {
                    const queued = await outbox.list(pendingOwner);
                    if (queued.some(item => item.kind === 'save' && item.draft?.intakeSourceId === draft.intakeSourceId)) {
                        throw new Error('Este documento ya tiene un cambio pendiente de sincronización.');
                    }
                    if (!await readIntakeReservation(pendingOwner, draft.intakeSourceId)) {
                        const existing = (await driveStudyRepo.list({force: true})).find(study =>
                            study.intakeSourceId === draft.intakeSourceId || study.driveFileId === draft.intakeSourceId,
                        );
                        if (existing) return existing;
                        const deleted = await driveStudyRepo.listDeleted();
                        if (deleted.some(study => study.recoverable && study.intakeSourceId === draft.intakeSourceId)) {
                            throw new Error('Este informe ya fue importado y está en la papelera. Usá Recuperar informe para restaurarlo.');
                        }
                    }
                    draft.id = await reserveIntakeDestination(pendingOwner, draft.intakeSourceId, draft, () => driveStudyRepo.reserveId(token));
                } else if (!draft.driveFileId) {
                    const id = pendingId.current || await driveStudyRepo.reserveId();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    pendingId.current = id;
                    draft.id = id;
                }
                if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                return driveStudyRepo.save(draft, token);
            };
            const saved = draft.intakeSourceId && pendingOwner && navigator.locks
                ? await navigator.locks.request(`mis-estudios-outbox:${pendingOwner}`, save)
                : await save();
            if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            if (draft.intakeSourceId && pendingOwner) {
                // If storage is unavailable, Bandeja can still reconcile the confirmed upload later.
                await clearIntakeReservation(pendingOwner, draft.intakeSourceId, saved.id).catch(() => {
                });
                if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            }
            invalidateStudies();
            setStudies([...studies.value.filter((item) => item.id !== saved.id), saved]);
            pendingId.current = '';
            setEditorOpen(false);
            await loadStudies(true);
        } catch (err) {
            handleDriveError(err, {
                onSessionLost: requestEditorReconnect,
                onConflict: () => void loadStudies(true),
                onError: (message) => setEditorError(message),
            });
        } finally {
            setSaving(false);
        }
    }

    // --- Delete ---
    async function deleteStudyById(studyOrId: Study | string): Promise<void> {
        const studyId = typeof studyOrId === 'string' ? studyOrId : studyOrId.id;
        const study = typeof studyOrId === 'string' ? studies.value.find((s) => s.id === studyId) : studyOrId;

        if (!study) return;
        setDeleting(true);
        setError(null);
        try {
            if (isLocalDemo.value || !driveAuth.configured) {
                setStudies(studies.value.filter((s) => s.id !== studyId));
                setDeletingStudyId(null);
                setDeleting(false);
                return;
            }

            const token = await driveAuth.getAccessToken();
            const pendingOwner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
            if (pendingOwner && (await outbox.list(pendingOwner)).some((item) => item.studyId === studyId)) {
                setError('Este estudio ya tiene un cambio pendiente.');
                setDeleting(false);
                return;
            }
            if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            if (!navigator.onLine) {
                if (!navigator.locks) {
                    setError('Este navegador no admite la sincronización segura sin conexión.');
                    setDeleting(false);
                    return;
                }
                const owner = driveAuth.cachedAccountId();
                if (!owner) {
                    setError('Conectate primero para verificar tu cuenta antes de guardar sin conexión.');
                    setDeleting(false);
                    return;
                }
                await enqueueOffline(owner, () => outbox.enqueueDelete(owner, studyId, study.revision), token);
                const queued = await outbox.list(owner);
                if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                pendingChanges.value = queued;
                setDeletingStudyId(null);
                return;
            }
            await driveStudyRepo.delete(studyId, study.revision);
            if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            invalidateStudies();
            setStudies(studies.value.filter((s) => s.id !== studyId));
            setDeletingStudyId(null);
            await loadStudies(true);
        } catch (err) {
            handleDriveError(err, {
                onSessionLost: () => setSessionLost(true),
                onConflict: () => void loadStudies(true),
                onError: (message) => setError(message),
            });
        } finally {
            setDeleting(false);
        }
    }

    function openShare(study: Study): void {
        const hasShareable = hasStudyAttachment(study) || study.viewer;
        if (!hasShareable) return;
        setSharingStudyId(study.id);
    }

    function openShareMultiple(selectedStudies: Study[]): void {
        const shareableIds = selectedStudies
            .filter((study) => !study.syncStatus && (hasStudyAttachment(study) || study.viewer))
            .map((study) => study.id);
        if (!shareableIds.length) return;
        setSharingStudyIds(shareableIds);
    }

    return (
        <>
            <AppShell
                isSignedIn={isSignedIn.value}
                onReconnect={() => void connectDrive()}
                onOpenSearch={() => setPaletteOpen(true)}
                onAddStudy={() => openEditor(null)}
                canAddStudy={typesReady}
                onSignOut={() => {
                    history.replaceState(null, '', location.pathname + location.search);
                    setEditorOpen(false);
                    setImportOpen(false);
                    setSearchDetail(null);
                    setImportGeneration(value => value + 1);
                    if (isLocalDemo.value) {
                        setIsLocalDemo(false);
                        setIsSignedIn(false);
                        studiesReady.value = false;
                        directoriesReady.value = false;
                    } else {
                        void driveAuth.signOut();
                    }
                }}
            >
                <main className="wrap" id="main" role="main" tabIndex={-1}>
                    {isLocalDemo.value && (
                        <div className="demo-notice" role="status" aria-label="Modo de prueba local">
                            <strong>Modo local de prueba:</strong> Estás probando la app sin conexión a Google Drive.
                            Podés crear, ver, ordenar y filtrar estudios libremente.
                        </div>
                    )}
                    <LibraryIntro onAddStudy={() => openEditor(null)} onImport={() => setImportOpen(true)}
                                  isSignedIn={isSignedIn.value} isLocalDemo={isLocalDemo.value}
                                  typesReady={typesReady} view={view.value}/>
                    {isSignedIn.value && studyLoadSkipped.value > 0 && (
                        <div className="offline-notice" role="status">
                            {studyLoadSkipped.value === 1
                                ? 'No se pudo leer una ficha de Drive.'
                                : `No se pudieron leer ${studyLoadSkipped.value} fichas de Drive.`}
                            {' Los estudios disponibles siguen visibles. '}
                            <button className="button secondary button-sm" type="button"
                                    disabled={offline.value} onClick={() => void loadStudies(true)}>Volver a
                                consultar Drive</button>
                        </div>
                    )}
                    <section id="library" aria-label={isSummary ? 'Resumen' : 'Biblioteca'}
                             className={isSummary ? 'library library-resumen' : 'library'}
                             hidden={!isSignedIn.value}>
                        {isSummary ? (
                            <Resumen
                                onAddStudy={() => openEditor(null)}
                                onEditStudy={openEditor}
                                onDeleteStudy={(study: Study) => setDeletingStudyId(study.id)}
                                onPrintStudy={setPrintingStudy}
                                typesReady={typesReady}
                            />
                        ) : (
                            <StudyListContainer
                                key={isSignedIn.value ? 'signed-in' : 'signed-out'}
                                onEdit={openEditor}
                                onDelete={(study: Study) => setDeletingStudyId(study.id)}
                                onShare={openShare}
                                onShareMultiple={openShareMultiple}
                                onPrint={setPrintingStudy}
                                onRetryLoad={loadStudies}
                                onAddStudy={() => openEditor(null)}
                                onOpenCandidate={openEditor}
                                onLoadOrderResult={(order) => openEditor({_fromOrder: true, ...order})}
                                typesReady={typesReady}
                                availableTypes={availableTypes}
                                pageSize={preferences.value.pageSize}
                                offline={offline.value}
                                onRetryDirectories={loadDirectories}
                                pendingChangesCount={pendingChanges.value.length}
                            />
                        )}
                    </section>
                    <section id="access" className="library access" aria-labelledby="access-title"
                             hidden={isSignedIn.value}>
                        <AccessSection
                            onConnect={() => void connectDrive()}
                            onEnterDemo={enterDemoMode}
                            error={error.value}
                            bootFailed={bootFailed}
                            configured={driveAuth.configured}
                        />
                    </section>
                    {isSignedIn.value && <PendingChangesSection
                        onDiscard={discardPending}
                        onRetrySync={prepareOutbox}
                        onResolveConflict={(entry, revision) => void resolveConflict(entry, revision)}
                    />}
                </main>
            </AppShell>
            <AppointmentDialog/>
            <StudyImportDialog availableTypes={availableTypes} key={importGeneration} open={importOpen} onClose={() => setImportOpen(false)}
                               studies={studies.value}
                               onSaved={study => setStudies([...studies.value.filter(item => item.id !== study.id), study])}/>
            <EditorDialog
                onClose={() => {
                    setEditorOpen(false);
                    requestAnimationFrame(() => {
                        if (editorTrigger.current?.isConnected) editorTrigger.current.focus();
                        else restoreLibraryFocus();
                    });
                }}
                error={editorError}
                busy={saving}
                availableTypes={availableTypes}
                onSave={saveStudy}
                verifyOwner={verifyEditorOwner}
                reconnectRequired={editorReconnectRequired}
                onSessionLost={requestEditorReconnect}
                onReconnect={() => void connectDrive(setEditorError)}
            />
            <ConfirmDialog
                studies={studies.value}
                onConfirm={deleteStudyById}
                onCancel={() => setDeletingStudyId(null)}
                onDeleted={() => document.getElementById('library-title')?.focus()}
                onReconnect={() => void connectDrive()}
                error={error.value}
                busy={deleting}
                sessionLost={sessionLost}
            />
            <ShareDialog
                onReconnect={() => void connectDrive()}
                onPrint={setPrintingStudy}
                error={error.value}
                busy={false}
                sessionLost={sessionLost}
            />
            {printingStudy && <StudyPrintDialog key={printingStudy.id} study={printingStudy}
                                                onClose={() => setPrintingStudy(null)}/>}
            <ExportDialog
                onReconnect={() => void connectDrive()}
                error={exportError.value}
                sessionLost={sessionLost}
            />
            <BackupRestoreDialog onRestored={async () => {
                invalidateStudies();
                await Promise.all([loadStudies(true), loadDirectories()]);
            }}/>
            <RecoveryDialog
                onReconnect={() => void connectDrive()}
                error={recoveryError.value}
                sessionLost={sessionLost}
            />
            <CommandPalette
                open={paletteOpen && isSignedIn.value}
                onClose={() => setPaletteOpen(false)}
                onOpenStudy={study => setSearchDetail({kind: 'study', id: study.id})}
                onOpenAppointment={appointment => setSearchDetail({kind: 'appointment', id: appointment.id})}
                onAddStudy={() => openEditor(null)}
                consultationMode={preferences.value.consultationMode}
                onNavigate={(next) => {
                    view.value = next;
                }}
            />
            {isSignedIn.value && searchedStudy && (
                <StudyDetailDialog study={searchedStudy}
                                   returnFocus={document.querySelector<HTMLButtonElement>('#open-command-palette')}
                                   onClose={() => setSearchDetail(null)}
                                   onEdit={study => {
                                       setSearchDetail(null);
                                       openEditor(study);
                                   }}
                                   onDelete={study => {
                                       setSearchDetail(null);
                                       setDeletingStudyId(study.id);
                                   }}
                                   onPrint={study => {
                                       setSearchDetail(null);
                                       setPrintingStudy(study);
                                   }}/>
            )}
            {isSignedIn.value && searchedAppointment && (
                <AppointmentDetailDialog appointment={searchedAppointment} returnFocusId="open-command-palette"
                                         message="" onClose={() => setSearchDetail(null)}/>
            )}
            <OnboardingDialog/>
        </>
    );
}
