/** Lista de estudios en formato tabla. */
import {useRef, useState} from 'preact/hooks';
import {StudyDetailDialog} from './StudyDetailDialog';
import {StudyBatchDialog} from './StudyBatchDialog';
import {formatStudyDate, hasStudyAttachment, reportUrl, type StudySortOrder} from '@domain/library';
import {isSourceUnavailable, studies as allStudies} from '../state/store';
import type {Study} from '@domain/models';
import {normalize} from '@domain/utils';

type SortColumn = 'title' | 'date' | 'doctor' | 'portal';
const DEFAULT_PAGE_SIZE = 50;

const COLUMN_ORDERS: Record<SortColumn, { asc: StudySortOrder; desc: StudySortOrder; defaultOrder: StudySortOrder }> = {
    title: {asc: 'title', desc: 'title-desc', defaultOrder: 'title'},
    date: {asc: 'date-asc', desc: 'date-desc', defaultOrder: 'date-desc'},
    doctor: {asc: 'doctor', desc: 'doctor-desc', defaultOrder: 'doctor'},
    portal: {asc: 'portal', desc: 'portal-desc', defaultOrder: 'portal'},
};

function titleWords(text: string): string {
    return ` ${normalize(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

function isShareableStudy(study: Study): boolean {
    return !study.syncStatus && Boolean(
        hasStudyAttachment(study) || study.viewer || study.documentIds?.length,
    );
}

interface StudySourceProps {
    icon: 'file' | 'image';
    printed?: boolean;
    name: string;
    href?: string;
    unavailable: string;
}

function StudySource({icon, printed = false, name, href, unavailable}: StudySourceProps) {
    const copy = icon === 'file' ? 'Informe' : 'Imagen';
    const printStatus = printed ? (icon === 'file' ? 'Informe impreso' : 'Imagen impresa') : `${copy} sin impresión registrada`;
    const action = icon === 'file' ? 'Abrir informe' : 'Abrir visor';
    const label = href ? `${action} de ${name}. ${printStatus}.` : `${printStatus}. ${unavailable}.`;
    const props = {className: 'icon-button study-source', 'data-printed': printed, 'aria-label': label, title: label};
    const glyph = <svg className="icon" aria-hidden="true">
        <use href={`#i-${icon}`}/>
    </svg>;
    return href
        ? <a {...props} href={href} target="_blank" rel="noopener noreferrer">{glyph}</a>
        : <span {...props} role="img">{glyph}</span>;
}

interface StudyListProps {
    onEdit: (study: Study) => void;
    onDelete: (study: Study) => void;
    onShare?: (study: Study) => void;
    onShareMultiple?: (studies: Study[]) => void;
    onPrint?: (study: Study) => void;
    sortOrder?: StudySortOrder;
    onSortChange?: (order: StudySortOrder) => void;
    studies: Study[];
    pageSize?: number;
}

export function StudyList({
                              onEdit,
                              onDelete,
                              onShare = () => {
                              },
                              onShareMultiple,
                              onPrint,
                              sortOrder = 'date-desc',
                              onSortChange,
                              pageSize = DEFAULT_PAGE_SIZE,
                              studies: studiesList
                          }: StudyListProps) {
    const [detailId, setDetailId] = useState<string | null>(null);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [batchOpen, setBatchOpen] = useState(false);
    const [batchMessage, setBatchMessage] = useState('');
    const [pagination, setPagination] = useState({studies: studiesList, pageSize, page: 0});
    const table = useRef<HTMLTableElement>(null);
    const detailTrigger = useRef<HTMLButtonElement | null>(null);
    const detailStudy = detailId ? studiesList.find(study => study.id === detailId) : undefined;
    const page = pagination.studies === studiesList && pagination.pageSize === pageSize ? pagination.page : 0;
    const start = page * pageSize;
    const end = Math.min(start + pageSize, studiesList.length);
    const pageStudies = studiesList.slice(start, end);

    const openDetail = (study: Study, trigger: HTMLButtonElement | null) => {
        detailTrigger.current = trigger;
        setDetailId(study.id);
    };

    const selectableStudies = studiesList.filter(study => !study.syncStatus);
    const availableById = new Map<string, Study>();
    for (const study of allStudies.value) {
        if (!study.syncStatus) availableById.set(study.id, study);
    }
    for (const study of studiesList) {
        if (study.syncStatus) availableById.delete(study.id);
        else availableById.set(study.id, study);
    }
    const activeSelectedStudies = selectedIds
        .map((id) => availableById.get(id))
        .filter((study): study is Study => study !== undefined);
    const activeSelectedIds = new Set(activeSelectedStudies.map((study) => study.id));
    const selectedToShare = activeSelectedStudies.filter(isShareableStudy);
    const hasUnselectedStudies = selectableStudies.some(study => !activeSelectedIds.has(study.id));

    const toggleSelect = (studyId: string, checked: boolean) => {
        setSelectedIds((prev) =>
            checked
                ? (prev.includes(studyId) ? prev : [...prev, studyId])
                : prev.filter((id) => id !== studyId),
        );
    };

    const selectAllStudies = () => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            for (const study of selectableStudies) {
                next.add(study.id);
            }
            return [...next];
        });
    };

    const changePage = (next: number) => {
        if (next < 0 || next * pageSize >= studiesList.length) return;
        setPagination({studies: studiesList, pageSize, page: next});
        table.current?.focus();
    };

    const renderSortHeader = (column: SortColumn, label: string) => {
        const orders = COLUMN_ORDERS[column];
        const isAsc = sortOrder === orders.asc;
        const isDesc = sortOrder === orders.desc;
        const active = isAsc || isDesc;
        const ariaSort = isAsc ? 'ascending' : isDesc ? 'descending' : 'none';
        const toggleSort = () => {
            if (!onSortChange) return;
            if (isAsc) onSortChange(orders.desc);
            else if (isDesc) onSortChange(orders.asc);
            else onSortChange(orders.defaultOrder);
        };

        return (
            <th scope="col" role="columnheader" aria-sort={onSortChange ? ariaSort : undefined}>
                {onSortChange ? (
                    <button
                        type="button"
                        className={`table-sort-button ${active ? 'is-active' : ''} ${isAsc ? 'is-asc' : ''}`}
                        onClick={toggleSort}
                    >
                        <span>{label}</span>
                        <svg className="icon table-sort-icon" aria-hidden="true">
                            <use href="#i-chevron-down"/>
                        </svg>
                    </button>
                ) : label}
            </th>
        );
    };

    return (
        <>
            {batchMessage && <p className="library-selection-count" role="status">{batchMessage}</p>}
            {activeSelectedStudies.length > 0 && (
                <div className="library-selection-bar">
                <span role="status" className="library-selection-count">
                    {activeSelectedStudies.length}{' '}
                    {activeSelectedStudies.length === 1 ? 'estudio seleccionado' : 'estudios seleccionados'}
                </span>
                    <div className="library-selection-actions">
                        {hasUnselectedStudies && (
                            <button type="button" className="button secondary button-sm" onClick={selectAllStudies}>
                                Seleccionar todos
                            </button>
                        )}
                        <button type="button" className="button quiet button-sm" onClick={() => setSelectedIds([])}>
                            Limpiar selección
                        </button>
                        <button type="button" className="button secondary button-sm" onClick={() => {
                            setBatchMessage('');
                            setBatchOpen(true);
                        }}>Editar seleccionados</button>
                        <button
                            type="button"
                            id="share-selected-studies"
                            className="button primary button-sm"
                            disabled={!selectedToShare.length}
                            onClick={() => {
                                if (onShareMultiple) {
                                    onShareMultiple(selectedToShare);
                                } else if (selectedToShare.length === 1) {
                                    onShare(selectedToShare[0]!);
                                }
                            }}
                        >
                            Compartir seleccionados{selectedToShare.length > 0 && selectedToShare.length < activeSelectedStudies.length && ` (${selectedToShare.length})`}
                        </button>
                    </div>
                </div>
            )}
            <div className="summary-table-scroll library-table">
                <table ref={table} role="table" tabIndex={-1}>
                    <caption className="sr-only">Estudios guardados en el archivo</caption>
                    <thead role="rowgroup">
                    <tr role="row">
                        {renderSortHeader('title', 'Estudio')}
                        {renderSortHeader('date', 'Fecha')}
                        {renderSortHeader('doctor', 'Profesional')}
                        {renderSortHeader('portal', 'Institución')}
                        <th scope="col" role="columnheader"><span className="sr-only">Acciones</span></th>
                    </tr>
                    </thead>
                    <tbody role="rowgroup">
                    {studiesList.length === 0 ? (
                        <tr role="row">
                            <td colSpan={5} role="cell">
                                <div className="table-empty">
                                    <p>No hay estudios para mostrar</p>
                                </div>
                            </td>
                        </tr>
                    ) : pageStudies.flatMap((study, index) => {
                        const hasAttachment = hasStudyAttachment(study);
                        const attachmentAvailable = hasAttachment && Boolean(study.driveFileId) && !isSourceUnavailable(study.driveFileId);
                        const viewerAvailable = Boolean(study.viewer) && !isSourceUnavailable(study.viewer);
                        const canShare = isShareableStudy(study);
                        const isDateSorted = sortOrder === 'date-desc' || sortOrder === 'date-asc';
                        const year = /^\d{4}/.test(study.date) ? study.date.slice(0, 4) : '';
                        const prevStudy = index > 0 ? pageStudies[index - 1] : undefined;
                        const prevYear = prevStudy && /^\d{4}/.test(prevStudy.date) ? prevStudy.date.slice(0, 4) : '';
                        const showYearDivider = isDateSorted && year !== '' && year !== prevYear;

                        const rows = [];
                        if (showYearDivider) {
                            rows.push(
                                <tr key={`year-${year}`} className="year-divider-row" role="row">
                                    <td colSpan={5} role="cell">
                                        <span className="year-divider-label">{year}</span>
                                    </td>
                                </tr>
                            );
                        }

                        const title = titleWords(study.title);
                        const visibleTypes = study.types.filter((type) =>
                            normalize(type) !== 'otro' && !title.includes(titleWords(type))
                        );
                        rows.push(
                            <tr key={study.id} role="row" className="study-row" onClick={event => {
                                if (event.target instanceof Element && !event.target.closest('a, button, input, .study-source')) {
                                    openDetail(study, event.currentTarget.querySelector('.study-title'));
                                }
                            }}>
                                <td role="cell">
                                    <div className="study-cell">
                                        <input
                                            type="checkbox"
                                            className="study-select-checkbox"
                                            checked={activeSelectedIds.has(study.id)}
                                            disabled={Boolean(study.syncStatus)}
                                            aria-label={`Seleccionar ${study.title}`}
                                            onChange={(event) => toggleSelect(study.id, event.currentTarget.checked)}
                                        />
                                        <span className="study-text">
                                            <button className="study-title" type="button" aria-haspopup="dialog"
                                                    title={study.title}
                                                    aria-label={`Ver detalle de ${study.title}`}
                                                    onClick={event => openDetail(study, event.currentTarget)}>{study.title}</button>
                                            {study.syncStatus && <span className="record-status"
                                                                       data-tone={study.syncStatus === 'conflict' || study.syncStatus === 'failed' ? 'danger' : 'warning'}>{study.syncStatus === 'conflict' ? 'Requiere revisión' : study.syncStatus === 'failed' ? 'No se puede sincronizar' : 'Pendiente de sincronización'}</span>}
                                            {(visibleTypes.length > 0 || !study.types.length) && (
                                                <span className="study-types">
                                                    {visibleTypes.slice(0, 2).map((type) => (
                                                        <span className="type-badge" key={type}>{type}</span>
                                                    ))}
                                                    {visibleTypes.length > 2 && (
                                                        <span className="type-badge" title={visibleTypes.slice(2).join(', ')}>
                                                            +{visibleTypes.length - 2}
                                                        </span>
                                                    )}
                                                    {!study.types.length && <span className="type-badge">Sin tipo</span>}
                                                </span>
                                            )}
                                            {study.specialty &&
                                                <span className="study-specialty">{study.specialty}</span>}
                                        </span>
                                    </div>
                                </td>
                                <td role="cell">
                                    <time className="date-cell"
                                          dateTime={study.date}>{formatStudyDate(study.date)}</time>
                                </td>
                                <td role="cell" className="person-cell library-study-metadata"
                                    data-empty={!study.doctor}>
                                    <span className="library-study-value" title={study.doctor || undefined}>
                                        <span className="library-mobile-label" aria-hidden="true">Profesional </span>
                                        {study.doctor || '—'}
                                    </span>
                                </td>
                                <td role="cell" className="portal-cell library-study-metadata"
                                    data-empty={!study.portal}>
                                    <span className="library-study-value" title={study.portal || undefined}>
                                        <span className="library-mobile-label" aria-hidden="true">Institución </span>
                                        {study.portal || '—'}
                                    </span>
                                </td>
                                <td role="cell">
                                    <div className="row-actions">
                                        <StudySource icon="file" name={study.title} printed={study.printed?.report}
                                                     unavailable={hasAttachment || study.pendingAttachment ? 'Archivo adjunto no disponible' : 'Sin archivo adjunto'}
                                                     href={attachmentAvailable ? reportUrl(study.driveFileId) : undefined}/>
                                        <StudySource icon="image" name={study.title} printed={study.printed?.image}
                                                     unavailable={study.viewer ? 'Visor no disponible' : 'Sin enlace al visor'}
                                                     href={viewerAvailable ? study.viewer : undefined}/>
                                        <button className="icon-button" type="button" title="Compartir"
                                                disabled={!canShare}
                                                aria-label={`Compartir ${study.title}`}
                                                onClick={() => onShare?.(study)}>
                                            <svg className="icon" aria-hidden="true">
                                                <use href="#i-share"/>
                                            </svg>
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        );
                        return rows;
                    })}
                    </tbody>
                </table>
            </div>
            {studiesList.length > pageSize && (
                <nav className="library-pagination" aria-label="Páginas de estudios">
                    <button type="button" className="button secondary" aria-disabled={page === 0}
                            onClick={() => changePage(page - 1)}>Anterior
                    </button>
                    <span role="status">{start + 1}–{end} de {studiesList.length} estudios</span>
                    <button type="button" className="button secondary" aria-disabled={end === studiesList.length}
                            onClick={() => changePage(page + 1)}>Siguiente
                    </button>
                </nav>
            )}
            {batchOpen && <StudyBatchDialog
                selected={activeSelectedStudies}
                onClose={() => setBatchOpen(false)}
                onSaved={(savedIds, message) => {
                    const saved = new Set(savedIds);
                    setSelectedIds(previous => previous.filter(id => !saved.has(id)));
                    setBatchMessage(message);
                }}
            />}
            {detailStudy && <StudyDetailDialog study={detailStudy} returnFocus={detailTrigger.current}
                                               onClose={() => setDetailId(null)} onEdit={onEdit} onDelete={onDelete}
                                               onPrint={onPrint}/>}
        </>
    );
}
