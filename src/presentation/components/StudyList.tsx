/** Lista de estudios en formato tabla. */
import type { ComponentChildren } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { StudyDetailDialog } from './StudyDetailDialog';
import { isFavorite, toggleFavorite } from '../state/favorites';
import { StudyCardThumbnail } from './StudyCardThumbnail';
import { StudyCompareDialog } from './StudyCompareDialog';
import { StudyBatchDialog } from './StudyBatchDialog';
import {
  formatStudyDate,
  hasStudyAttachment,
  reportUrl,
  type StudySortOrder,
} from '@domain/library';
import { isSourceUnavailable, studies as allStudies } from '../state/store';
import type { Study } from '@domain/models';
import { normalize } from '@domain/utils';

const DEFAULT_PAGE_SIZE = 50;

function isShareableStudy(study: Study): boolean {
  return !study.syncStatus && Boolean(hasStudyAttachment(study) || study.viewer);
}

function studyTypeIcon(types: string[]): string {
  const categories = types.map(normalize);
  if (
    categories.some(type =>
      /^(ecografia|mamografia|radiografia|resonancia|tomografia)\b/.test(type)
    )
  ) {
    return '#i-image';
  }
  if (categories.some(type => /^(electrocardiograma|ecg|cardiologia)\b/.test(type)))
    return '#i-activity';
  if (categories.some(type => /^(analisis|laboratorio)\b/.test(type))) return '#i-flask';
  return '#i-file';
}

interface StudySourceProps {
  icon: 'file' | 'image';
  printed?: boolean;
  name: string;
  href?: string;
  unavailable: string;
}

function StudySource({ icon, printed = false, name, href, unavailable }: StudySourceProps) {
  const copy = icon === 'file' ? 'Informe' : 'Imagen';
  const printStatus = printed
    ? icon === 'file'
      ? 'Informe impreso'
      : 'Imagen impresa'
    : `${copy} sin impresión registrada`;
  const action = icon === 'file' ? 'Abrir informe' : 'Abrir visor';
  const label = href ? `${action} de ${name}. ${printStatus}.` : `${printStatus}. ${unavailable}.`;
  const props = {
    className: 'icon-button study-source',
    'data-printed': printed,
    'aria-label': label,
    title: label,
  };
  const glyph = (
    <svg className="icon" aria-hidden="true">
      <use href={`#i-${icon}`} />
    </svg>
  );
  return href ? (
    <a {...props} href={href} target="_blank" rel="noopener noreferrer">
      {glyph}
    </a>
  ) : (
    <span {...props} role="img">
      {glyph}
    </span>
  );
}

interface StudyListProps {
  onEdit: (study: Study) => void;
  onDelete: (study: Study) => void;
  onShare?: (study: Study) => void;
  onShareMultiple?: (studies: Study[]) => void;
  onPrint?: (study: Study) => void;
  sortOrder?: StudySortOrder;
  renderControls?: (selectionButton: ComponentChildren) => ComponentChildren;
  studies: Study[];
  emptyState?: ComponentChildren;
  pageSize?: number;
}

export function StudyList({
  onEdit,
  onDelete,
  onShare = () => {},
  onShareMultiple,
  onPrint,
  sortOrder = 'date-desc',
  renderControls,
  pageSize = DEFAULT_PAGE_SIZE,
  studies: suppliedStudies,
  emptyState,
}: StudyListProps) {
  const [layout, setLayout] = useState<'table' | 'cards'>('table');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const studiesList = useMemo(
    () =>
      favoritesOnly
        ? suppliedStudies.filter(study => isFavorite('study', study.id))
        : suppliedStudies,
    [suppliedStudies, favoritesOnly, ...suppliedStudies.map(study => isFavorite('study', study.id))]
  );
  const compareStudies = compareIds
    .map(id => suppliedStudies.find(study => study.id === id))
    .filter((study): study is Study => Boolean(study));
  const toggleCompare = (study: Study) => {
    setCompareIds(previous =>
      previous.includes(study.id)
        ? previous.filter(id => id !== study.id)
        : previous.length < 3
          ? [...previous, study.id]
          : previous
    );
  };
  const [detailId, setDetailId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const [pagination, setPagination] = useState({ studies: suppliedStudies, pageSize, page: 0 });
  const table = useRef<HTMLTableElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const detailStudy = detailId ? studiesList.find(study => study.id === detailId) : undefined;
  const page =
    pagination.studies === studiesList && pagination.pageSize === pageSize ? pagination.page : 0;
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
    .map(id => availableById.get(id))
    .filter((study): study is Study => study !== undefined);
  const activeSelectedIds = new Set(activeSelectedStudies.map(study => study.id));
  const matchingIds = new Set(studiesList.map(study => study.id));
  const outsideFilter = activeSelectedStudies.filter(study => !matchingIds.has(study.id)).length;
  const selectedToShare = activeSelectedStudies.filter(isShareableStudy);
  const hasUnselectedStudies = selectableStudies.some(study => !activeSelectedIds.has(study.id));

  const toggleSelect = (study: Study) => {
    if (study.syncStatus) return;
    setSelectedIds(prev =>
      prev.includes(study.id) ? prev.filter(id => id !== study.id) : [...prev, study.id]
    );
  };

  const selectAllStudies = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const study of selectableStudies) {
        next.add(study.id);
      }
      return [...next];
    });
  };

  const changePage = (next: number) => {
    if (next < 0 || next * pageSize >= studiesList.length) return;
    setPagination({ studies: suppliedStudies, pageSize, page: next });
    table.current?.focus();
  };

  const selectionButton = (selecting || studiesList.length > 0) && (
    <button
      type="button"
      id="toggle-study-selection"
      className="button secondary button-sm"
      onClick={() => {
        if (selecting) setSelectedIds([]);
        setSelecting(!selecting);
      }}
    >
      {selecting ? 'Cancelar selección' : 'Seleccionar estudios'}
    </button>
  );

  return (
    <>
      {renderControls ? renderControls(selectionButton) : selectionButton}
      <div className="library-view-tools">
        <div className="library-view-switch" aria-label="Vista de biblioteca">
          <button
            type="button"
            className="button secondary button-sm"
            aria-pressed={layout === 'table'}
            onClick={() => setLayout('table')}
          >
            Lista
          </button>
          <button
            type="button"
            className="button secondary button-sm"
            aria-pressed={layout === 'cards'}
            onClick={() => setLayout('cards')}
          >
            Tarjetas
          </button>
        </div>
        <button
          type="button"
          className="button secondary button-sm"
          aria-pressed={favoritesOnly}
          onClick={() => setFavoritesOnly(!favoritesOnly)}
        >
          Favoritos
        </button>
        <button
          type="button"
          className="button secondary button-sm"
          disabled={compareStudies.length < 2}
          onClick={() => setComparing(true)}
        >
          Comparar{compareIds.length > 0 && ` (${compareIds.length}/3)`}
        </button>
        {compareIds.length > 0 && (
          <button
            type="button"
            className="button quiet button-sm"
            onClick={() => setCompareIds([])}
          >
            Limpiar comparación
          </button>
        )}
      </div>
      {batchMessage && (
        <p className="library-selection-count" role="status">
          {batchMessage}
        </p>
      )}
      {selecting && (
        <div className="library-selection-bar">
          <span role="status" className="library-selection-count">
            {activeSelectedStudies.length === 0
              ? 'Tocá los estudios para seleccionarlos'
              : activeSelectedStudies.length === 1
                ? '1 estudio seleccionado'
                : `${activeSelectedStudies.length} estudios seleccionados`}
            {outsideFilter > 0 && ` · ${outsideFilter} fuera del filtro`}
          </span>
          <div className="library-selection-actions">
            {hasUnselectedStudies && (
              <button
                type="button"
                className="button secondary button-sm"
                onClick={selectAllStudies}
              >
                Seleccionar todos
              </button>
            )}
            {activeSelectedStudies.length > 0 && (
              <button
                type="button"
                className="button secondary button-sm"
                onClick={() => {
                  setBatchMessage('');
                  setBatchOpen(true);
                }}
              >
                Editar seleccionados
              </button>
            )}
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
              Compartir seleccionados{selectedToShare.length > 0 && ` (${selectedToShare.length})`}
            </button>
          </div>
        </div>
      )}
      {studiesList.length === 0 && emptyState && !favoritesOnly ? (
        emptyState
      ) : (
        <div
          className={`summary-table-scroll library-table library-layout-${layout}`}
          data-selecting={selecting || undefined}
        >
          <table ref={table} role="table" tabIndex={-1}>
            <caption className="sr-only">Estudios guardados en el archivo</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  Estudio
                </th>
                <th scope="col" role="columnheader">
                  Fecha
                </th>
                <th scope="col" role="columnheader">
                  Profesional
                </th>
                <th scope="col" role="columnheader">
                  Institución
                </th>
                <th scope="col" role="columnheader">
                  Acciones
                </th>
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
              ) : (
                pageStudies.flatMap((study, index) => {
                  const hasAttachment = hasStudyAttachment(study);
                  const attachmentAvailable =
                    hasAttachment &&
                    Boolean(study.driveFileId) &&
                    !isSourceUnavailable(study.driveFileId);
                  const viewerAvailable =
                    Boolean(study.viewer) && !isSourceUnavailable(study.viewer);
                  const canShare = isShareableStudy(study);
                  const isDateSorted = sortOrder === 'date-desc' || sortOrder === 'date-asc';
                  const year = /^\d{4}/.test(study.date) ? study.date.slice(0, 4) : '';
                  const prevStudy = index > 0 ? pageStudies[index - 1] : undefined;
                  const prevYear =
                    prevStudy && /^\d{4}/.test(prevStudy.date) ? prevStudy.date.slice(0, 4) : '';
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

                  const selected = activeSelectedIds.has(study.id);
                  rows.push(
                    <tr
                      key={study.id}
                      role="row"
                      className="study-row"
                      data-selected={selected || undefined}
                      onClick={event => {
                        if (
                          event.target instanceof Element &&
                          !event.target.closest('a, button, input, .study-source')
                        ) {
                          if (selecting) toggleSelect(study);
                          else openDetail(study, event.currentTarget.querySelector('.study-title'));
                        }
                      }}
                    >
                      <td role="cell">
                        <div className="study-cell">
                          <span className="library-study-icon" aria-hidden="true">
                            <svg className="icon">
                              <use href={studyTypeIcon(study.types)} />
                            </svg>
                          </span>
                          <span className="study-text">
                            <button
                              className="study-title"
                              type="button"
                              aria-haspopup={selecting ? undefined : 'dialog'}
                              aria-pressed={selecting ? selected : undefined}
                              disabled={selecting && Boolean(study.syncStatus)}
                              title={study.title}
                              aria-label={
                                selecting
                                  ? `Seleccionar ${study.title}`
                                  : `Ver detalle de ${study.title}`
                              }
                              onClick={event => {
                                if (selecting) toggleSelect(study);
                                else openDetail(study, event.currentTarget);
                              }}
                            >
                              {study.title}
                            </button>

                            {study.syncStatus && (
                              <span
                                className="record-status"
                                data-tone={
                                  study.syncStatus === 'conflict' || study.syncStatus === 'failed'
                                    ? 'danger'
                                    : 'warning'
                                }
                              >
                                {study.syncStatus === 'conflict'
                                  ? 'Requiere revisión'
                                  : study.syncStatus === 'failed'
                                    ? 'No se puede sincronizar'
                                    : 'Pendiente de sincronización'}
                              </span>
                            )}
                          </span>
                        </div>
                        {layout === 'cards' &&
                          !selecting &&
                          attachmentAvailable &&
                          study.attachmentMime &&
                          !study.syncStatus && <StudyCardThumbnail study={study} />}
                      </td>
                      <td role="cell" className="library-date">
                        <span className="card-field-label">Fecha</span>
                        <time dateTime={study.date}>{formatStudyDate(study.date)}</time>
                      </td>
                      <td role="cell">
                        <span className="card-field-label">Profesional</span>
                        {study.doctor || 'Sin registrar'}
                      </td>
                      <td role="cell">
                        <span className="card-field-label">Institución</span>
                        {study.portal || 'Sin registrar'}
                      </td>
                      <td role="cell" className="library-study-actions">
                        {selecting ? (
                          selected && (
                            <svg className="icon library-selection-mark" aria-hidden="true">
                              <use href="#i-check" />
                            </svg>
                          )
                        ) : (
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-button favorite-study"
                              aria-label={`Favorito: ${study.title}`}
                              title="Favorito"
                              aria-pressed={isFavorite('study', study.id)}
                              onClick={() => toggleFavorite('study', study.id)}
                            >
                              ★
                            </button>
                            <button
                              type="button"
                              className="button quiet button-sm"
                              aria-pressed={compareIds.includes(study.id)}
                              disabled={
                                Boolean(study.syncStatus) ||
                                (compareIds.length >= 3 && !compareIds.includes(study.id))
                              }
                              onClick={() => toggleCompare(study)}
                            >
                              Comparar
                            </button>
                            <button
                              type="button"
                              className="button quiet button-sm"
                              disabled={Boolean(study.syncStatus)}
                              onClick={() => onEdit(study)}
                            >
                              Editar
                            </button>
                            <StudySource
                              icon="file"
                              name={study.title}
                              printed={study.printed?.report}
                              unavailable={
                                hasAttachment || study.pendingAttachment
                                  ? 'Archivo adjunto no disponible'
                                  : 'Sin archivo adjunto'
                              }
                              href={attachmentAvailable ? reportUrl(study.driveFileId) : undefined}
                            />
                            <StudySource
                              icon="image"
                              name={study.title}
                              printed={study.printed?.image}
                              unavailable={
                                study.viewer ? 'Visor no disponible' : 'Sin enlace al visor'
                              }
                              href={viewerAvailable ? study.viewer : undefined}
                            />
                            <button
                              className="icon-button"
                              type="button"
                              title="Compartir"
                              disabled={!canShare}
                              aria-label={`Compartir ${study.title}`}
                              onClick={() => onShare?.(study)}
                            >
                              <svg className="icon" aria-hidden="true">
                                <use href="#i-share" />
                              </svg>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                  return rows;
                })
              )}
            </tbody>
          </table>
        </div>
      )}
      {studiesList.length > pageSize && (
        <nav className="library-pagination" aria-label="Páginas de estudios">
          <button
            type="button"
            className="button secondary"
            aria-disabled={page === 0}
            onClick={() => changePage(page - 1)}
          >
            Anterior
          </button>
          <span role="status">
            {start + 1}–{end} de {studiesList.length} estudios
          </span>
          <button
            type="button"
            className="button secondary"
            aria-disabled={end === studiesList.length}
            onClick={() => changePage(page + 1)}
          >
            Siguiente
          </button>
        </nav>
      )}
      {comparing && compareStudies.length >= 2 && (
        <StudyCompareDialog studies={compareStudies} onClose={() => setComparing(false)} />
      )}
      {batchOpen && (
        <StudyBatchDialog
          selected={activeSelectedStudies}
          onClose={() => setBatchOpen(false)}
          onSaved={(savedIds, message) => {
            const saved = new Set(savedIds);
            setSelectedIds(previous => previous.filter(id => !saved.has(id)));
            setBatchMessage(message);
          }}
        />
      )}
      {detailStudy && (
        <StudyDetailDialog
          study={detailStudy}
          returnFocus={detailTrigger.current}
          onClose={() => setDetailId(null)}
          onEdit={onEdit}
          onDelete={onDelete}
          onPrint={onPrint}
        />
      )}
    </>
  );
}
