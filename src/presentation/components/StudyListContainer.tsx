import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { StudySortOrder } from '@domain/library';
import {
  filteredStudies,
  loading,
  error,
  view,
  libraryQuery,
  libraryYear,
  librarySpecialty,
  categoryTypes,
  visibleStudies,
  libraryPortal,
  libraryDoctor,
  libraryOperation,
  libraryHasFilters,
  libraryStudyFilter,
  libraryStudyResult,
  sortOrder,
  resetLibraryFilters,
  type DirectoryResource,
} from '../state/store';
import { StudyList } from './StudyList';
import { EmptyState } from './EmptyState';
import { DirectoryRecovery } from './DirectoryRecovery';
import { Operations } from './Operations';
import { Portals } from './Portals';
import { Doctors } from './Doctors';
import { IntakeCandidates } from './IntakeCandidates';
import { Episodes } from './Episodes';
import { Appointments } from './Appointments';
import { LibraryTabs } from './LibraryTabs';
import { HealthProfileView } from './HealthProfileView';
import { ClinicalTimeline } from './ClinicalTimeline';
import { LaboratoryView } from './LaboratoryView';
import type { OrderResultRequest } from './AppointmentDetailDialog';
import type { Study, StudyDraft, ViewMode } from '@domain/models';

function FilterPill({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="active-filter-pill">
      {label}
      <button
        type="button"
        className="button quiet button-sm"
        aria-label={`Quitar filtro ${label}`}
        onClick={onRemove}
      >
        Quitar
      </button>
    </span>
  );
}

const directoryByView: Partial<Record<ViewMode, readonly DirectoryResource[]>> = {
  portales: ['portals'],
  medicos: ['doctors'],
  episodios: ['episodes'],
  perfil: ['profile'],
};

interface StudyListContainerProps {
  onLoadOrderResult?: (order: OrderResultRequest) => void;
  onEdit: (study: Study) => void;
  onDelete: (study: Study) => void;
  onShare?: (study: Study) => void;
  onShareMultiple?: (studies: Study[]) => void;
  onPrint?: (study: Study) => void;
  onRetryLoad: () => void;
  onAddStudy: () => void;
  onOpenCandidate: (
    draft: Partial<StudyDraft> & { _candidateId: string; _candidateName: string }
  ) => void;
  typesReady: boolean;
  availableTypes: string[];
  pageSize?: number;
  offline: boolean;
  onRetryDirectories: () => Promise<void>;
  pendingChangesCount: number;
}

export function StudyListContainer({
  onLoadOrderResult,
  onEdit,
  onDelete,
  onShare,
  onShareMultiple,
  onPrint,
  onRetryLoad,
  onAddStudy,
  onOpenCandidate,
  typesReady,
  availableTypes,
  pageSize,
  offline,
  onRetryDirectories,
  pendingChangesCount,
}: StudyListContainerProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const studiesList = filteredStudies.value;
  const hasFilters = libraryHasFilters.value || sortOrder.value !== 'date-desc';
  const activeFilterCount =
    (categoryTypes.value.length > 0 ? 1 : 0) +
    (libraryYear.value ? 1 : 0) +
    (libraryDoctor.value ? 1 : 0) +
    (librarySpecialty.value ? 1 : 0);
  const isLoading = loading.value;
  const loadError = error.value;
  const directories = directoryByView[view.value];

  function clearAllFilters() {
    resetLibraryFilters();
    requestAnimationFrame(() => {
      const firstFilter = document.querySelector<HTMLElement>(
        '#categories [role="combobox"], .library-classification-filters select:not(:disabled)'
      );
      (firstFilter?.getClientRects().length
        ? firstFilter
        : document.querySelector<HTMLInputElement>('.library-search-field input')
      )?.focus();
    });
  }

  function renderControls(
    selectionButton?: ComponentChildren,
    count = studiesList.length,
    views?: ComponentChildren
  ) {
    return (
      <>
        <div className="section-head library-search-head">
          <div className="section-title">
            <h2 id="library-title" tabIndex={-1}>
              Estudios guardados
            </h2>
            <span id="count" className="count" aria-live="polite" aria-atomic="true">
              {hasFilters || count !== visibleStudies.value.length
                ? `${count} de ${visibleStudies.value.length}`
                : count}
              <span className="sr-only"> estudios</span>
            </span>
          </div>
          {selectionButton}
        </div>
        <div className="library-controls">
          <div className="library-filters-row" data-expanded={filtersOpen}>
            <label className="library-search-field">
              <span className="sr-only">Buscar estudios</span>
              <input
                type="search"
                value={libraryQuery.value}
                placeholder="Buscar estudios"
                onInput={event => (libraryQuery.value = event.currentTarget.value)}
              />
            </label>
            <button
              type="button"
              className="button secondary button-sm library-toggle-filters"
              aria-expanded={filtersOpen}
              aria-controls="library-filter-fields"
              onClick={() => setFiltersOpen(open => !open)}
            >
              <svg className="icon" aria-hidden="true">
                <use href="#i-filter" />
              </svg>
              Filtros
              {activeFilterCount > 0 && (
                <span className="nav-count" aria-hidden="true">
                  {activeFilterCount}
                </span>
              )}
            </button>
            <div className="library-advanced-filters">
              <LibraryTabs availableTypes={availableTypes} />
            </div>

            {hasFilters && !isLoading && !loadError && (
              <button
                type="button"
                className="button quiet button-sm library-clear-filters"
                onClick={clearAllFilters}
              >
                Limpiar filtros
              </button>
            )}
          </div>
          <div className="library-control-row">
            <label className="library-sort">
              <span>Ordenar</span>
              <span className="select-control">
                <select
                  value={sortOrder.value}
                  onChange={event =>
                    (sortOrder.value = event.currentTarget.value as StudySortOrder)
                  }
                >
                  <option value="date-desc">Fecha, recientes primero</option>
                  <option value="date-asc">Fecha, antiguos primero</option>
                  <option value="title">Nombre, A a Z</option>
                  <option value="title-desc">Nombre, Z a A</option>
                  <option value="doctor">Profesional, A a Z</option>
                  <option value="doctor-desc">Profesional, Z a A</option>
                  <option value="portal">Institución, A a Z</option>
                  <option value="portal-desc">Institución, Z a A</option>
                  <option value="type">Tipo</option>
                </select>
                <svg className="icon" aria-hidden="true">
                  <use href="#i-chevron-down" />
                </svg>
              </span>
            </label>
            {views}
          </div>
        </div>
        <div className="library-active-filters">
          {libraryQuery.value.trim() && (
            <FilterPill
              label={`Búsqueda: ${libraryQuery.value}`}
              onRemove={() => (libraryQuery.value = '')}
            />
          )}
          {categoryTypes.value.map(type => (
            <FilterPill
              key={type}
              label={`Tipo: ${type}`}
              onRemove={() =>
                (categoryTypes.value = categoryTypes.value.filter(item => item !== type))
              }
            />
          ))}
          {libraryYear.value && (
            <FilterPill
              label={`Año: ${libraryYear.value}`}
              onRemove={() => (libraryYear.value = '')}
            />
          )}
          {libraryDoctor.value && (
            <FilterPill
              label={`Profesional: ${libraryDoctor.value}`}
              onRemove={() => (libraryDoctor.value = '')}
            />
          )}
          {librarySpecialty.value && (
            <FilterPill
              label={`Especialidad: ${librarySpecialty.value}`}
              onRemove={() => (librarySpecialty.value = '')}
            />
          )}
        </div>
        {libraryStudyFilter.value && (
          <p className="active-filter-pill">
            Resultado: {libraryStudyResult.value?.title ?? 'Estudio no disponible'}
            <button
              type="button"
              className="button quiet button-sm"
              aria-label="Quitar filtro de resultado"
              onClick={() => {
                libraryStudyFilter.value = null;
                requestAnimationFrame(() => document.getElementById('library-title')?.focus());
              }}
            >
              Quitar filtro
            </button>
          </p>
        )}
        {libraryPortal.value && (
          <p className="active-filter-pill">
            Institución: {libraryPortal.value}
            <button
              type="button"
              className="button quiet button-sm"
              onClick={() => (libraryPortal.value = '')}
            >
              Quitar filtro
            </button>
          </p>
        )}
        {libraryOperation.value && (
          <p className="active-filter-pill">
            Operación: {libraryOperation.value.name}
            <button
              type="button"
              className="button quiet button-sm"
              onClick={() => (libraryOperation.value = null)}
            >
              Quitar filtro
            </button>
          </p>
        )}
      </>
    );
  }

  return (
    <>
      {offline && (
        <p className="offline-notice" role="status">
          Sin conexión: estás viendo la última copia disponible en este dispositivo.
        </p>
      )}
      {pendingChangesCount > 0 && <div id="pending-changes-placeholder" />}
      {directories && (
        <DirectoryRecovery
          resources={directories}
          onRetry={onRetryDirectories}
          focusTargetId="page-title"
        />
      )}
      {view.value === 'operaciones' && <Operations onRetryDirectories={onRetryDirectories} />}
      {view.value === 'episodios' && <Episodes />}
      {view.value === 'turnos' && (
        <Appointments
          onLoadOrderResult={onLoadOrderResult}
          onRetryDirectories={onRetryDirectories}
        />
      )}
      {view.value === 'perfil' && <HealthProfileView />}
      {view.value === 'historia' && (
        <ClinicalTimeline
          onEditStudy={onEdit}
          onDeleteStudy={onDelete}
          onPrintStudy={onPrint}
          onRetryDirectories={onRetryDirectories}
        />
      )}
      {view.value === 'laboratorio' && (
        <LaboratoryView onEditStudy={onEdit} onDeleteStudy={onDelete} onPrintStudy={onPrint} />
      )}
      {view.value === 'portales' && (
        <Portals
          onViewStudies={portal => {
            resetLibraryFilters();
            libraryPortal.value = portal;
            view.value = 'cronologia';
          }}
        />
      )}
      {view.value === 'medicos' && (
        <Doctors
          onRetryLoad={onRetryLoad}
          onViewStudies={doctor => {
            resetLibraryFilters();
            libraryDoctor.value = doctor;
            view.value = 'cronologia';
            requestAnimationFrame(() => document.getElementById('page-title')?.focus());
          }}
        />
      )}
      {view.value === 'intake' && <IntakeCandidates onOpenEditor={onOpenCandidate} />}
      {(view.value === 'cronologia' || view.value === 'categoria') && (
        <>
          {(isLoading || loadError || (!studiesList.length && !hasFilters)) && renderControls()}

          {isLoading ? (
            <>
              <p id="list-status" className="list-status" role="status">
                Cargando tus estudios…
              </p>
              <ul className="results skeleton-list" aria-hidden="true">
                {[0, 1, 2].map(item => (
                  <li className="record skeleton-card" key={item}>
                    <div className="record-main">
                      <div className="skeleton skeleton-icon" />
                      <div className="record-text">
                        <div className="skeleton skeleton-title" />
                        <div className="skeleton skeleton-subtitle" />
                      </div>
                      <div className="skeleton skeleton-badge" />
                    </div>
                    <div className="record-controls">
                      <div className="skeleton skeleton-link" />
                      <div className="skeleton skeleton-action" />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : loadError ? (
            <div id="load-error" className="empty">
              <h3>No se pudo abrir el archivo</h3>
              <p id="load-error-message">{loadError}</p>
              <button className="button secondary" id="retry" type="button" onClick={onRetryLoad}>
                Reintentar
              </button>
            </div>
          ) : studiesList.length === 0 && !hasFilters ? (
            <EmptyState
              variant="no-studies"
              title={
                pendingChangesCount > 0 ? 'Tu estudio está pendiente' : 'Tu archivo empieza acá'
              }
              description={
                pendingChangesCount > 0
                  ? 'Aparecerá en la biblioteca cuando se sincronice con Drive.'
                  : 'Agregá tu primer estudio con un PDF, una imagen o el enlace al visor.'
              }
              action={
                <button
                  className="button secondary"
                  id="empty-action"
                  disabled={!typesReady}
                  type="button"
                  onClick={onAddStudy}
                >
                  <svg className="icon">
                    <use href="#i-plus" />
                  </svg>
                  Agregar estudio
                </button>
              }
            />
          ) : (
            <StudyList
              onEdit={onEdit}
              onDelete={onDelete}
              onShare={onShare ?? (() => {})}
              onShareMultiple={onShareMultiple}
              onPrint={onPrint}
              sortOrder={sortOrder.value}
              renderControls={renderControls}
              studies={studiesList}
              pageSize={pageSize}
              emptyState={
                hasFilters && (
                  <EmptyState
                    variant="no-results"
                    title="No hay resultados"
                    description="Probá cambiando o limpiando los filtros."
                  />
                )
              }
            />
          )}
        </>
      )}
    </>
  );
}
