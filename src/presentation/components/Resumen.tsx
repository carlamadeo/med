import { useState } from 'preact/hooks';
import { appointmentStatus, formatAttachmentDisplayName } from '@domain/appointments';
import { biomarkerSeries } from '@domain/health-tracking';
import { pendingMedicalOrders, pendingMedicalPrescriptions } from '@domain/medical-orders';
import { currentMedications } from '@domain/health-profile';
import { computeEpisodesAggregate } from '@domain/episodes-aggregate';
import { reminderLabel, type Reminder } from '@domain/reminders';
import { formatStudyDate, sortStudies } from '@domain/library';
import type { Appointment, Episode, Operation, Study, ViewMode } from '@domain/models';
import {
  error,
  loading,
  offline,
  pendingChanges,
  setEditingAppointment,
  view,
  visibleAppointments,
  visibleOperations,
  visibleEpisodes,
  visibleStudies,
  visibleHealthProfile,
} from '../state/store';
import { reminders } from '../state/remindersStore';
import { isFavorite, toggleFavorite } from '../state/favorites';
import { openAppointmentTab } from './appointmentViewState';
import { LabSeriesDetail } from './LabSeriesDetail';
import { PrepareAppointment } from './AppointmentStudies';
import { StudyDetailDialog } from './StudyDetailDialog';
import { SummaryChart } from './SummaryChart';

type ActivityPeriod = '6m' | '12m' | 'year';
const ACTIVITY_PERIODS: { value: ActivityPeriod; label: string }[] = [
  { value: '6m', label: '6 meses' },
  { value: '12m', label: '12 meses' },
  { value: 'year', label: 'Año actual' },
];

interface ResumenProps {
  onAddStudy?: () => void;
  onEditStudy?: (study: Study) => void;
  onDeleteStudy?: (study: Study) => void;
  onPrintStudy?: (study: Study) => void;
  typesReady?: boolean;
}

function computeHealthActivity(
  studies: readonly Study[],
  episodes: readonly Episode[],
  appointments: readonly Appointment[],
  operations: readonly Operation[],
  period: ActivityPeriod = '6m'
) {
  const now = new Date();
  const months = period === '12m' ? 12 : period === 'year' ? Math.max(2, now.getMonth() + 1) : 6;
  const result: Array<{ key: string; label: string; count: number }> = [];
  for (let i = months - 1; i >= 0; i--) {
    const date =
      period === 'year' && now.getMonth() === 0
        ? new Date(now.getFullYear() - (i === 1 ? 1 : 0), i === 1 ? 11 : 0, 1)
        : new Date(now.getFullYear(), now.getMonth() - i, 1);
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const label = new Intl.DateTimeFormat('es-AR', { month: 'short' })
      .format(date)
      .replace('.', '');
    let count = 0;
    for (const study of studies) {
      if (study.date.startsWith(monthKey)) count++;
    }
    for (const ep of episodes) {
      for (const obs of ep.observations) {
        if (obs.date.startsWith(monthKey)) {
          count++;
          break;
        }
      }
    }
    for (const ap of appointments) {
      if (ap.date.startsWith(monthKey)) count++;
    }
    for (const op of operations) {
      if (op.date?.startsWith(monthKey)) count++;
    }
    result.push({ key: monthKey, label, count });
  }
  return result;
}

export function groupSummaryReminders(
  orders: ReadonlyArray<{ appointment: { id: string }; attachment: { id: string } }>,
  reminders: readonly Reminder[]
) {
  const orderKeys = new Set(
    orders.map(order => JSON.stringify([order.appointment.id, order.attachment.id]))
  );
  const linked = new Map<string, Reminder[]>();
  const independent: Reminder[] = [];
  for (const item of reminders) {
    if (item.completed) continue;
    const source = item.source;
    const key =
      (source.kind === 'order' || source.kind === 'prescription') && 'appointmentId' in source
        ? JSON.stringify([source.appointmentId, source.attachmentId])
        : '';
    if (key && orderKeys.has(key)) {
      const group = linked.get(key) ?? [];
      group.push(item);
      linked.set(key, group);
    } else independent.push(item);
  }
  return { linked, independent };
}

export function Resumen({
  onAddStudy,
  onEditStudy,
  onDeleteStudy,
  onPrintStudy,
  typesReady = true,
}: ResumenProps = {}) {
  const [period, setPeriod] = useState<ActivityPeriod>('6m');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [labKey, setLabKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const studies = visibleStudies.value;
  const studyTypes = [...new Set(studies.flatMap(item => item.types))].sort();
  const matchingStudies = sortStudies(studies, 'date-desc').filter(
    item =>
      (!typeFilter || item.types.includes(typeFilter)) &&
      [item.title, item.date, item.doctor, item.portal, ...item.types]
        .join(' ')
        .toLocaleLowerCase('es')
        .includes(query.trim().toLocaleLowerCase('es'))
  );
  const appointments = visibleAppointments.value;
  const upcoming = appointments
    .filter(item => appointmentStatus(item, new Date()) === 'upcoming')
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
    .slice(0, 3);
  const orders = pendingMedicalOrders(appointments, studies);
  const prescriptions = pendingMedicalPrescriptions(appointments);
  const pendingAttachments = [...orders, ...prescriptions].sort((a, b) =>
    b.appointment.date.localeCompare(a.appointment.date)
  );
  const { linked, independent } = groupSummaryReminders(pendingAttachments, reminders.value);
  const alerts = independent.sort(
    (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)
  );
  const favorites = studies.filter(item => isFavorite('study', item.id));
  const labFavorites = biomarkerSeries(studies).filter(item => isFavorite('lab', item.key));
  const detail = studies.find(item => item.id === detailId);
  const lab = labFavorites.find(item => item.key === labKey);
  const activity = computeHealthActivity(
    studies,
    visibleEpisodes.value,
    appointments,
    visibleOperations.value,
    period
  );
  const total = activity.reduce((sum, item) => sum + item.count, 0);
  const episodes = visibleEpisodes.value;
  const active = episodes.filter(item => !item.closed && !item.endDate);
  const aggregate = computeEpisodesAggregate(episodes, 'year');
  const medications = currentMedications(visibleHealthProfile.value, episodes);
  const operations = visibleOperations.value;
  const latestOperation = [...operations]
    .filter(item => item.date)
    .sort((a, b) => b.date!.localeCompare(a.date!))[0];
  const navigate = (target: ViewMode) => {
    view.value = target;
  };
  const openStudy = (id: string, button: HTMLButtonElement) => {
    setTrigger(button);
    setDetailId(id);
  };
  const studyList = (items: Study[]) =>
    items.length ? (
      <ul className="resumen-recent-list">
        {items.map(item => (
          <li key={item.id} className="summary-study-row">
            <button
              className="resumen-recent-button"
              type="button"
              aria-haspopup="dialog"
              onClick={event => openStudy(item.id, event.currentTarget)}
            >
              <span className="resumen-recent-title">{item.title}</span>
              <time className="resumen-recent-date" dateTime={item.date}>
                {formatStudyDate(item.date)}
              </time>
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label={
                isFavorite('study', item.id) ? 'Quitar de favoritos' : 'Agregar a favoritos'
              }
              aria-pressed={isFavorite('study', item.id)}
              onClick={() => toggleFavorite('study', item.id)}
            >
              <svg
                className={`icon${isFavorite('study', item.id) ? ' is-filled' : ''}`}
                aria-hidden="true"
              >
                <use href="#i-star" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <p className="side-empty">No hay estudios para mostrar.</p>
    );

  if (loading.value && !studies.length && !appointments.length) {
    return (
      <div id="resumen" className="resumen" role="status">
        Cargando el resumen…
      </div>
    );
  }
  if (error.value && !studies.length && !appointments.length) {
    return (
      <div id="resumen" className="resumen card" role="alert">
        {error.value}
      </div>
    );
  }
  return (
    <div className="resumen summary-home" id="resumen">
      {(offline.value || pendingChanges.value.length > 0) && (
        <p className="offline-notice" role="status">
          {offline.value ? 'Sin conexión. ' : ''}
          {pendingChanges.value.length
            ? `${pendingChanges.value.length} cambios pendientes de sincronización.`
            : 'Mostrando la copia de este dispositivo.'}
        </p>
      )}
      <div className="resumen-actions" role="group" aria-label="Acciones rápidas">
        {onAddStudy && (
          <button
            className="button primary"
            type="button"
            disabled={!typesReady}
            onClick={onAddStudy}
          >
            Agregar estudio
          </button>
        )}
        <button
          className="button secondary"
          type="button"
          onClick={() => setEditingAppointment(null)}
        >
          Agendar turno
        </button>
        <button className="button secondary" type="button" onClick={() => navigate('perfil')}>
          Ficha médica
        </button>
        <button
          className="button secondary"
          type="button"
          aria-expanded={preparing}
          aria-controls="prepare-summary"
          onClick={() => {
            setPreparing(!preparing);
            if (preparing) {
              setSelected([]);
              setQuery('');
              setTypeFilter('');
            }
          }}
        >
          Preparar consulta
        </button>
      </div>
      {preparing && (
        <section
          id="prepare-summary"
          className="card summary-panel"
          aria-labelledby="prepare-summary-title"
        >
          <h2 id="prepare-summary-title">Elegí estudios para la consulta</h2>
          <div className="summary-picker-filters">
            <label>
              Buscar estudios{' '}
              <input
                type="search"
                value={query}
                onInput={event => setQuery(event.currentTarget.value)}
              />
            </label>
            <label>
              Tipo de estudio{' '}
              <select
                value={typeFilter}
                onChange={event => setTypeFilter(event.currentTarget.value)}
              >
                <option value="">Todos los tipos</option>
                {studyTypes.map(type => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p role="status">
            {selected.length}{' '}
            {selected.length === 1 ? 'estudio seleccionado' : 'estudios seleccionados'}
          </p>
          {matchingStudies.length ? (
            <div className="summary-picker">
              {matchingStudies.map(item => (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={event => {
                      const checked = event.currentTarget.checked;
                      setSelected(previous =>
                        checked ? [...previous, item.id] : previous.filter(id => id !== item.id)
                      );
                    }}
                  />
                  <span>
                    {formatStudyDate(item.date)} · {item.title}
                    {[item.doctor, item.portal, item.types.join(', ')]
                      .filter(Boolean)
                      .join(' · ') &&
                      ` · ${[item.doctor, item.portal, item.types.join(', ')].filter(Boolean).join(' · ')}`}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p>No hay estudios que coincidan.</p>
          )}
          <div className="resumen-actions">
            {selected.length > 0 && <PrepareAppointment studyIds={selected} />}
            <button
              className="button secondary"
              type="button"
              onClick={() => {
                setPreparing(false);
                setSelected([]);
                setQuery('');
                setTypeFilter('');
              }}
            >
              Cerrar selección
            </button>
          </div>
        </section>
      )}
      {(studies.length > 0 ||
        appointments.length > 0 ||
        episodes.length > 0 ||
        operations.length > 0 ||
        medications.length > 0) && (
        <div className="kpi-grid">
          {[
            {
              label: 'Episodios activos',
              value: active.length,
              note: active.length === 1 ? 'episodio en curso' : 'episodios en curso',
              target: 'episodios',
            },
            {
              label: 'Días enfermo (año)',
              value: aggregate.totalDaysIll,
              note: `${aggregate.totalEpisodes} ${aggregate.totalEpisodes === 1 ? 'episodio' : 'episodios'} este año`,
              target: 'episodios',
            },
            {
              label: 'Medicamentos actuales',
              value: medications.length,
              note:
                medications
                  .slice(0, 2)
                  .map(item => item.name)
                  .join(', ') || 'ninguno',
              target: 'perfil',
            },
            {
              label: 'Operaciones',
              value: operations.length,
              note: latestOperation?.name || 'sin registros',
              target: 'operaciones',
            },
          ].map(item => (
            <article className="card kpi-card" key={item.label}>
              <button
                type="button"
                className="kpi-card-link"
                onClick={() => navigate(item.target as ViewMode)}
              >
                <span className="kpi-label">{item.label}</span>
              </button>
              <p className="kpi-value">{item.value}</p>
              <span className="kpi-note">{item.note}</span>
            </article>
          ))}
        </div>
      )}
      <div className="summary-home-grid">
        <section className="card summary-panel" aria-labelledby="next-appointment-title">
          <div className="side-head">
            <h2 id="next-appointment-title">Próximo turno</h2>
            <button className="button ghost" type="button" onClick={() => navigate('turnos')}>
              Ver turnos
            </button>
          </div>
          {upcoming.length ? (
            <ul className="summary-items">
              {upcoming.map(item => (
                <li key={item.id}>
                  <strong>{item.professional || 'Turno médico'}</strong>
                  <span>
                    {formatStudyDate(item.date)} · {item.time}
                    {item.specialty && ` · ${item.specialty}`}
                  </span>
                  <PrepareAppointment appointment={item} studyIds={item.studyIds} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="side-empty">No hay turnos próximos.</p>
          )}
        </section>
        <section className="card summary-panel" aria-labelledby="pending-summary-title">
          <div className="side-head">
            <h2 id="pending-summary-title">Pendientes</h2>
            <button
              className="button ghost"
              type="button"
              onClick={() => {
                openAppointmentTab('orders');
                navigate('turnos');
              }}
            >
              Ver pendientes
            </button>
          </div>
          {pendingAttachments.length || alerts.length ? (
            <ul className="summary-items summary-pending-list">
              {pendingAttachments.slice(0, 4).map(item => {
                const isPrescription = item.attachment.category === 'prescription';
                const typeLabel = isPrescription ? 'Receta' : 'Orden';
                const fallback = isPrescription ? 'Receta pendiente' : 'Orden de estudio pendiente';
                const tone =
                  item.urgency === '60-days'
                    ? 'danger'
                    : item.urgency === '30-days'
                      ? 'warning'
                      : 'primary';
                return (
                  <li
                    key={`${item.appointment.id}:${item.attachment.id}`}
                    className="summary-pending-item"
                  >
                    <div className="summary-pending-head">
                      <span className="summary-pending-main">
                        <span className="summary-pending-type">{typeLabel}</span>
                        <strong className="summary-pending-title" title={item.attachment.name}>
                          {formatAttachmentDisplayName(item.attachment.name, fallback)}
                        </strong>
                      </span>
                      <span className="status-pill summary-pending-age" data-tone={tone}>
                        {item.ageDays} {item.ageDays === 1 ? 'día' : 'días'}
                      </span>
                    </div>
                    <div className="summary-pending-meta">
                      <span>Consulta del {formatStudyDate(item.appointment.date)}</span>
                      {linked
                        .get(JSON.stringify([item.appointment.id, item.attachment.id]))
                        ?.map(alert => (
                          <span key={alert.id} className="summary-pending-reminder">
                            <svg className="icon" aria-hidden="true">
                              <use href="#i-clock" />
                            </svg>
                            <span>
                              Aviso programado · {formatStudyDate(alert.date)} · {alert.time}
                            </span>
                          </span>
                        ))}
                    </div>
                  </li>
                );
              })}
              {alerts.slice(0, 4).map(item => (
                <li key={item.id} className="summary-pending-item">
                  <div className="summary-pending-head">
                    <span className="summary-pending-main">
                      <span className="summary-pending-type">Aviso</span>
                      <strong className="summary-pending-title">
                        {reminderLabel(item.source)}
                      </strong>
                    </span>
                  </div>
                  <div className="summary-pending-meta">
                    <span>
                      {formatStudyDate(item.date)} · {item.time}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="side-empty">No hay órdenes ni avisos pendientes.</p>
          )}
        </section>
        {(favorites.length > 0 || labFavorites.length > 0) && (
          <section className="card summary-panel" aria-labelledby="favorite-summary-title">
            <h2 id="favorite-summary-title">Tus favoritos</h2>
            {favorites.length ? (
              studyList(favorites)
            ) : (
              <p className="side-empty">Marcá estudios con la estrella para tenerlos aquí.</p>
            )}
            {labFavorites.length > 0 && (
              <ul className="summary-items">
                {labFavorites.map(item => (
                  <li key={item.key}>
                    <button
                      className="resumen-link-button"
                      type="button"
                      onClick={() => setLabKey(item.key)}
                    >
                      {item.indicator} · {item.unit}
                    </button>
                    <button
                      className="icon-button"
                      type="button"
                      aria-label="Quitar indicador de favoritos"
                      onClick={() => toggleFavorite('lab', item.key)}
                    >
                      <svg className="icon is-filled" aria-hidden="true">
                        <use href="#i-star" />
                      </svg>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
      <section className="card summary-panel chart-card" aria-label="Actividad de salud">
        <div className="summary-statistics">
          <div className="chart-head">
            <div>
              <h2>Actividad de salud</h2>
              <p className="card-desc">Estudios, turnos, episodios y operaciones por mes</p>
              <span className="chart-total">{total}</span>
            </div>
            <div className="resumen-period-tabs" role="group" aria-label="Período de actividad">
              {ACTIVITY_PERIODS.map(item => (
                <button
                  key={item.value}
                  className="button ghost button-sm"
                  type="button"
                  aria-pressed={period === item.value}
                  onClick={() => setPeriod(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="chart-wrap">
            <SummaryChart data={activity} />
          </div>
          {total === 0 && (
            <p className="chart-empty">Todavía no hay actividad de salud en este período.</p>
          )}
        </div>
      </section>
      {lab && (
        <LabSeriesDetail
          series={lab}
          onClose={() => setLabKey(null)}
          onReport={(id, button) => {
            setLabKey(null);
            openStudy(id, button);
          }}
          onEdit={id => {
            setLabKey(null);
            const item = studies.find(study => study.id === id);
            if (item) onEditStudy?.(item);
          }}
        />
      )}
      {detail && (
        <StudyDetailDialog
          study={detail}
          returnFocus={trigger}
          onClose={() => setDetailId(null)}
          onEdit={item => {
            setDetailId(null);
            onEditStudy?.(item);
          }}
          onDelete={item => {
            setDetailId(null);
            onDeleteStudy?.(item);
          }}
          onPrint={onPrintStudy}
        />
      )}
    </div>
  );
}
