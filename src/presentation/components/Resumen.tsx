import {useRef, useState} from 'preact/hooks';
import {upcomingAppointment} from '@domain/summary';
import {currentMedications} from '@domain/health-profile';
import {preventiveStatus} from '@domain/health-tracking';
import {pendingMedicalOrders} from '@domain/medical-orders';
import {computeEpisodesAggregate, formatMonth} from '@domain/episodes-aggregate';
import {formatStudyDate, sortStudies} from '@domain/library';
import type {Episode, Appointment, Operation, MedicalEvent, Study, ViewMode} from '@domain/models';
import {
    error,
    loading,
    newEpisodeRequested,
    offline,
    pendingChanges,
    setEditingAppointment,
    view,
    visibleAppointments,
    visibleEpisodes,
    visibleHealthProfile,
    visibleOperations,
    visibleMedicalEvents,
    visibleStudies,
} from '../state/store';
import {PrepareAppointment} from './AppointmentStudies';
import {StudyDetailDialog} from './StudyDetailDialog';
import {SummaryChart} from './SummaryChart';

const syncLabels = {
    pending: 'Pendiente',
    conflict: 'Conflicto',
    failed: 'Sin sincronizar',
} as const;

type ActivityPeriod = '6m' | '12m' | 'year';

const ACTIVITY_PERIODS: { value: ActivityPeriod; label: string }[] = [
    {value: '6m', label: '6 meses'},
    {value: '12m', label: '12 meses'},
    {value: 'year', label: 'Año actual'},
];

interface ResumenProps {
    onAddStudy?: () => void;
    onEditStudy?: (study: Study) => void;
    onDeleteStudy?: (study: Study) => void;
    onPrintStudy?: (study: Study) => void;
    typesReady?: boolean;
}

function monthDay(date: string): { month: string; day: string } {
    const [year, month, day] = date.split('-').map(Number);
    if (!year || !month || !day) return {month: '', day: ''};
    const label = new Intl.DateTimeFormat('es-AR', {month: 'short'}).format(new Date(year, month - 1, 1));
    return {month: label.replace('.', ''), day: String(day)};
}

function computeHealthActivity(
    studies: readonly Study[],
    episodes: readonly Episode[],
    appointments: readonly Appointment[],
    operations: readonly Operation[],
    period: ActivityPeriod = '6m',
) {
    const now = new Date();
    const months = period === '12m' ? 12 : period === 'year' ? Math.max(2, now.getMonth() + 1) : 6;
    const result: Array<{ key: string; label: string; count: number }> = [];
    for (let i = months - 1; i >= 0; i--) {
        const date = period === 'year' && now.getMonth() === 0
            ? new Date(now.getFullYear() - (i === 1 ? 1 : 0), i === 1 ? 11 : 0, 1)
            : new Date(now.getFullYear(), now.getMonth() - i, 1);
        const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        const label = new Intl.DateTimeFormat('es-AR', {month: 'short'}).format(date).replace('.', '');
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
        result.push({key: monthKey, label, count});
    }
    return result;
}

function getActiveEpisodes(episodes: readonly Episode[]) {
    return episodes.filter(ep => !ep.closed && !ep.endDate);
}

function getTopSymptomsActive(episodes: readonly Episode[], limit = 3) {
    const freq = new Map<string, { count: number; maxIntensity: number }>();
    for (const ep of episodes) {
        if (ep.closed || ep.endDate) continue;
        for (const obs of ep.observations) {
            for (const sym of obs.symptoms) {
                const name = sym.name.trim().toLowerCase();
                if (!name) continue;
                const existing = freq.get(name) ?? {count: 0, maxIntensity: 0};
                existing.count++;
                if (sym.intensity !== undefined) existing.maxIntensity = Math.max(existing.maxIntensity, sym.intensity);
                freq.set(name, existing);
            }
        }
    }
    return [...freq.entries()]
        .map(([name, data]) => ({name, count: data.count, maxIntensity: data.maxIntensity}))
        .sort((a, b) => b.count - a.count || b.maxIntensity - a.maxIntensity)
        .slice(0, limit);
}

function getRecentOperation(operations: readonly Operation[]) {
    const withDate = operations.filter(op => op.date).sort((a, b) => b.date!.localeCompare(a.date!));
    return withDate[0] ?? null;
}

function getAppointmentsThisMonth(appointments: readonly Appointment[]) {
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return appointments.filter(ap => ap.date.startsWith(monthKey)).length;
}

function getSpecialtiesThisYear(appointments: readonly Appointment[], events: readonly MedicalEvent[]) {
    const now = new Date();
    const yearStart = `${now.getFullYear()}-01`;
    const specs = new Set<string>();
    for (const ap of appointments) {
        if (ap.date >= yearStart && ap.specialty) specs.add(ap.specialty);
    }
    for (const ev of events) {
        if (ev.date >= yearStart && ev.specialty) specs.add(ev.specialty);
    }
    return [...specs].slice(0, 5);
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
    const detailTrigger = useRef<HTMLButtonElement | null>(null);

    const episodes = visibleEpisodes.value;
    const appointments = visibleAppointments.value;
    const operations = visibleOperations.value;
    const medicalEvents = visibleMedicalEvents.value;
    const studies = visibleStudies.value;

    const activeEpisodes = getActiveEpisodes(episodes);
    const aggregate = computeEpisodesAggregate(episodes, 'year');
    const currentMeds = currentMedications(visibleHealthProfile.value, episodes);
    const pendingOrders = pendingMedicalOrders(appointments, studies);
    const ordersPast30Days = pendingOrders.filter(order => order.urgency === '30-days').length;
    const ordersPast60Days = pendingOrders.filter(order => order.urgency === '60-days').length;
    const preventiveAlerts = (visibleHealthProfile.value?.preventiveChecks ?? [])
        .map(check => ({check, state: preventiveStatus(check, studies)}))
        .filter(item => item.state.status === 'overdue' || item.state.status === 'upcoming');
    const overduePreventives = preventiveAlerts.filter(item => item.state.status === 'overdue').length;
    const topActiveSymptoms = getTopSymptomsActive(episodes);
    const recentOp = getRecentOperation(operations);
    const appointmentsThisMonth = getAppointmentsThisMonth(appointments);
    const specialties = getSpecialtiesThisYear(appointments, medicalEvents);
    const healthActivity = computeHealthActivity(studies, episodes, appointments, operations, period);
    const recentStudies = sortStudies(studies, 'date-desc').slice(0, 4);
    const detailStudy = detailId ? studies.find((item) => item.id === detailId) : undefined;
    const appointment = upcomingAppointment(appointments);
    const appointmentDate = appointment ? monthDay(appointment.date) : null;
    const totalEpisodesThisYear = aggregate.totalEpisodes;
    const totalDaysIllThisYear = aggregate.totalDaysIll;
    const pending = pendingChanges.value;
    const conflicts = pending.filter((entry) => entry.status === 'conflict').length;

    const activityThisMonth = healthActivity[healthActivity.length - 1]?.count ?? 0;
    const totalActivity = healthActivity.reduce((sum, item) => sum + item.count, 0);
    const averageActivity = healthActivity.length ? totalActivity / healthActivity.length : 0;
    const bestMonth = healthActivity.reduce((top, item) => (item.count > top.count ? item : top), healthActivity[0] ?? {
        key: '',
        label: '',
        count: 0
    });

    const navigateTo = (target: ViewMode) => {
        view.value = target;
    };

    if (loading.value && studies.length === 0 && episodes.length === 0 && appointments.length === 0) {
        return (
            <div className="resumen" id="resumen" role="group" aria-busy="true" aria-label="Cargando el resumen">
                <div className="kpi-grid">
                    {[0, 1, 2, 3].map((item) => (
                        <article className="card kpi-card" key={item}>
                            <div className="skeleton skeleton-line"/>
                            <div className="skeleton skeleton-value"/>
                            <div className="skeleton skeleton-line short"/>
                        </article>
                    ))}
                </div>
                <div className="card skeleton-panel"/>
            </div>
        );
    }

    if (error.value && studies.length === 0 && episodes.length === 0 && appointments.length === 0) {
        return (
            <div className="resumen" id="resumen">
                <section className="card resumen-state" role="alert">
                    <span className="resumen-state-icon" aria-hidden="true">
                        <svg className="icon"><use href="#i-alert"/></svg>
                    </span>
                    <h2>No se pudo abrir el archivo</h2>
                    <p>{error.value}</p>
                </section>
            </div>
        );
    }

    return (
        <div className="resumen" id="resumen">
            {(offline.value || pending.length > 0) && (
                <p className="offline-notice" role="status">
                    {offline.value ? 'Sin conexión. ' : ''}
                    {conflicts ? `${conflicts} ${conflicts === 1 ? 'cambio requiere' : 'cambios requieren'} revisión.`
                        : pending.length ? `${pending.length} ${pending.length === 1 ? 'cambio pendiente' : 'cambios pendientes'} de sincronización.`
                            : 'Mostrando la copia de este dispositivo.'}
                </p>
            )}

            <div className="resumen-actions" role="group" aria-label="Acciones rápidas">
                {onAddStudy && (
                    <button className="button primary button-sm" type="button" disabled={!typesReady}
                            onClick={onAddStudy}>
                        <svg className="icon" aria-hidden="true">
                            <use href="#i-plus"/>
                        </svg>
                        Agregar estudio
                    </button>
                )}
                <button className="button secondary button-sm" type="button"
                        onClick={() => setEditingAppointment(null)}>
                    <svg className="icon" aria-hidden="true">
                        <use href="#i-calendar"/>
                    </svg>
                    Agendar turno
                </button>
                <button className="button secondary button-sm" type="button"
                        onClick={() => {
                            newEpisodeRequested.value = true;
                            navigateTo('episodios');
                        }}>
                    <svg className="icon" aria-hidden="true">
                        <use href="#i-activity"/>
                    </svg>
                    Nuevo episodio
                </button>
                <button className="button secondary button-sm" type="button"
                        onClick={() => navigateTo('historia')}>
                    <svg className="icon" aria-hidden="true">
                        <use href="#i-layers"/>
                    </svg>
                    Historia clínica
                </button>
            </div>

            <div className="kpi-grid">
                <article className="card kpi-card">
                    <div className="kpi-top">
                        <button type="button" className="kpi-card-link" onClick={() => navigateTo('episodios')}>
                            <span className="kpi-label">Episodios activos</span>
                        </button>
                        <span className="kpi-icon" aria-hidden="true"><svg className="icon"><use href="#i-activity"/></svg></span>
                    </div>
                    <p className="kpi-value">{activeEpisodes.length}</p>
                    <div className="kpi-foot">
                        <span
                            className="kpi-note">{activeEpisodes.length === 1 ? 'episodio en curso' : 'episodios en curso'}</span>
                    </div>
                </article>

                <article className="card kpi-card">
                    <div className="kpi-top">
                        <button type="button" className="kpi-card-link" onClick={() => navigateTo('episodios')}>
                            <span className="kpi-label">Días enfermo (año)</span>
                        </button>
                        <span className="kpi-icon" aria-hidden="true"><svg className="icon"><use href="#i-calendar"/></svg></span>
                    </div>
                    <p className="kpi-value">{totalDaysIllThisYear}</p>
                    <div className="kpi-foot">
                        <span className="delta"
                              data-tone="neutral">{totalEpisodesThisYear} {totalEpisodesThisYear === 1 ? 'episodio' : 'episodios'}</span>
                        <span className="kpi-note">este año</span>
                    </div>
                </article>

                <article className="card kpi-card">
                    <div className="kpi-top">
                        <button type="button" className="kpi-card-link" onClick={() => navigateTo('perfil')}>
                            <span className="kpi-label">Medicamentos actuales</span>
                        </button>
                        <span className="kpi-icon" aria-hidden="true"><svg className="icon"><use href="#i-pill"/></svg></span>
                    </div>
                    <p className="kpi-value">{currentMeds.length}</p>
                    <div className="kpi-foot">
                        <span
                            className="kpi-note">{currentMeds.slice(0, 2).map(m => m.name).join(', ') || 'ninguno'}</span>
                    </div>
                </article>

                <article className="card kpi-card">
                    <div className="kpi-top">
                        <button type="button" className="kpi-card-link" onClick={() => navigateTo('operaciones')}>
                            <span className="kpi-label">Operaciones</span>
                        </button>
                        <span className="kpi-icon" aria-hidden="true"><svg className="icon"><use href="#i-scissors"/></svg></span>
                    </div>
                    <p className="kpi-value">{operations.length}</p>
                    <div className="kpi-foot">
                        <span
                            className="kpi-note">{recentOp ? `${recentOp.name} (${formatMonth(recentOp.date!.slice(0, 7))})` : 'sin registros'}</span>
                    </div>
                </article>
            </div>

            <div className="resumen-grid">
                <section className="card chart-card" aria-labelledby="activity-title">
                    <div className="chart-head">
                        <div>
                            <h2 className="card-title" id="activity-title">Actividad de salud</h2>
                            <p className="card-desc">Estudios, turnos, episodios y operaciones por mes</p>
                            <div className="chart-headline">
                                <span className="chart-total">{totalActivity}</span>
                                <span className="chart-delta"><svg className="icon" aria-hidden="true"><use
                                    href="#i-trend"/></svg> +{activityThisMonth} este mes</span>
                            </div>
                        </div>
                        <div className="resumen-period-tabs" role="group" aria-label="Período de actividad">
                            {ACTIVITY_PERIODS.map((item) => (
                                <button
                                    key={item.value}
                                    type="button"
                                    className="button ghost button-sm summary-tab"
                                    aria-pressed={period === item.value}
                                    onClick={() => setPeriod(item.value)}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="chart-wrap">
                        <SummaryChart data={healthActivity}/>
                        {totalActivity === 0 &&
                            <p className="chart-empty">Todavía no hay actividad de salud en este período.</p>}
                    </div>

                    <dl className="chart-foot">
                        <div>
                            <dt>Este mes</dt>
                            <dd>{activityThisMonth}</dd>
                        </div>
                        <div>
                            <dt>Promedio</dt>
                            <dd>{averageActivity.toLocaleString('es-AR', {maximumFractionDigits: 1})} por mes</dd>
                        </div>
                        <div>
                            <dt>Mes con más actividad</dt>
                            <dd>{bestMonth.count ? `${bestMonth.label} · ${bestMonth.count}` : '—'}</dd>
                        </div>
                    </dl>
                </section>

                <div className="resumen-side">
                    <section className="card side-card" aria-labelledby="next-appointment-title">
                        <div className="side-head">
                            <h2 className="card-title" id="next-appointment-title">Próximo turno</h2>
                            {appointment && <span className="tag tag-primary">
                                {appointment.syncStatus ? syncLabels[appointment.syncStatus] : 'Confirmado'}
                            </span>}
                        </div>

                        {appointment && appointmentDate ? (
                            <div className="resumen-appointment-wrap">
                                <div className="appointment">
                                    <div className="date-tile"
                                         aria-label={`${appointmentDate.day} de ${appointmentDate.month}`}>
                                        <span>{appointmentDate.month}</span>
                                        <strong>{appointmentDate.day}</strong>
                                    </div>
                                    <div className="appointment-body">
                                        <p className="appointment-title">
                                            <button type="button" className="resumen-link-button"
                                                    onClick={() => navigateTo('turnos')}>
                                                {appointment.professional || 'Turno médico'}
                                            </button>
                                        </p>
                                        <p className="appointment-meta">
                                            {appointment.time}
                                            {appointment.specialty && ` · ${appointment.specialty}`}
                                            {appointment.coverage && ` · Cobertura: ${appointment.coverage === 'all' ? 'Total' : appointment.coverage === 'partial' ? 'Parcial' : 'Ninguna'}`}
                                        </p>
                                        {appointment.location && (
                                            <p className="appointment-meta">{appointment.location}</p>
                                        )}
                                    </div>
                                </div>
                                <div className="resumen-appointment-actions">
                                    <PrepareAppointment appointment={appointment} studyIds={appointment.studyIds}/>
                                    <button type="button" className="button ghost button-sm"
                                            onClick={() => navigateTo('turnos')}>
                                        Ver turnos
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="resumen-empty-block">
                                <p className="side-empty">No hay turnos próximos.</p>
                                <button type="button" className="button secondary button-sm"
                                        onClick={() => setEditingAppointment(null)}>
                                    Agendar turno
                                </button>
                            </div>
                        )}
                    </section>

                    <section className="card side-card" aria-labelledby="recent-studies-title">
                        <div className="side-head">
                            <h2 className="card-title" id="recent-studies-title">Estudios recientes</h2>
                            <button type="button" className="button ghost button-sm"
                                    onClick={() => navigateTo('cronologia')}>
                                Ver todos
                            </button>
                        </div>
                        {recentStudies.length > 0 ? (
                            <ul className="resumen-recent-list">
                                {recentStudies.map((study) => (
                                    <li key={study.id} className="resumen-recent-item">
                                        <button
                                            type="button"
                                            className="resumen-recent-button"
                                            aria-haspopup="dialog"
                                            onClick={(event) => {
                                                detailTrigger.current = event.currentTarget;
                                                setDetailId(study.id);
                                            }}
                                        >
                                            <span className="resumen-recent-title">{study.title}</span>
                                            <time className="resumen-recent-date" dateTime={study.date}>
                                                {formatStudyDate(study.date)}
                                            </time>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="side-empty">Todavía no hay estudios guardados.</p>
                        )}
                    </section>

                    <section className="card side-card" aria-labelledby="insights-title">
                        <div className="side-head">
                            <h2 className="card-title" id="insights-title">Resumen rápido</h2>
                        </div>
                        <div className="insights-list">
                            {activeEpisodes.length > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('episodios')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-alert"/>
                                    </svg>
                                    <span>{activeEpisodes.length} episodio{activeEpisodes.length !== 1 ? 's' : ''} en curso: {activeEpisodes.map(e => e.illness || 'Salud').join(', ')}</span>
                                </button>
                            )}
                            {topActiveSymptoms.length > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('episodios')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-activity"/>
                                    </svg>
                                    <span>Síntomas activos: {topActiveSymptoms.map(s => `${s.name}${s.maxIntensity ? ` (${s.maxIntensity}/5)` : ''}`).join(', ')}</span>
                                </button>
                            )}
                            {currentMeds.length > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('perfil')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-pill"/>
                                    </svg>
                                    <span>Medicación: {currentMeds.slice(0, 3).map(m => `${m.name}${m.frequency ? ` ${m.frequency}` : ''}`).join('; ')}</span>
                                </button>
                            )}
                            {pendingOrders.length > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('turnos')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-clipboard"/>
                                    </svg>
                                    <span>{pendingOrders.length} {pendingOrders.length === 1 ? 'orden de estudio pendiente' : 'órdenes de estudio pendientes'} de resultado
                                        {ordersPast30Days > 0 && ` · ${ordersPast30Days} de 30 a 59 días`}
                                        {ordersPast60Days > 0 && ` · ${ordersPast60Days} de 60 días o más`}
                                    </span>
                                </button>
                            )}
                            {preventiveAlerts.length > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('perfil')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-alert"/>
                                    </svg>
                                    <span>
                                        {preventiveAlerts.length === 1
                                            ? `Control preventivo ${overduePreventives ? 'vencido' : 'próximo'}: ${preventiveAlerts[0]!.check.name}`
                                            : `${preventiveAlerts.length} controles preventivos ${overduePreventives ? 'vencidos o próximos' : 'próximos'}`}
                                    </span>
                                </button>
                            )}
                            {appointmentsThisMonth > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('turnos')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-calendar"/>
                                    </svg>
                                    <span>{appointmentsThisMonth} turno{appointmentsThisMonth !== 1 ? 's' : ''} este mes</span>
                                </button>
                            )}
                            {specialties.length > 0 && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('medicos')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-stethoscope"/>
                                    </svg>
                                    <span>Especialidades este año: {specialties.join(', ')}</span>
                                </button>
                            )}
                            {recentOp && (
                                <button type="button" className="insight-item insight-button"
                                        onClick={() => navigateTo('operaciones')}>
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-scissors"/>
                                    </svg>
                                    <span>Última operación: {recentOp.name} ({formatMonth(recentOp.date!.slice(0, 7))})</span>
                                </button>
                            )}
                            {activeEpisodes.length === 0 && currentMeds.length === 0 && appointmentsThisMonth === 0 && pendingOrders.length === 0 && preventiveAlerts.length === 0 && (
                                <div className="insight-item">
                                    <svg className="icon insight-icon" aria-hidden="true">
                                        <use href="#i-check"/>
                                    </svg>
                                    <span>Sin episodios activos ni turnos próximos. ¡Todo tranquilo!</span>
                                </div>
                            )}
                        </div>
                    </section>
                </div>
            </div>

            {detailStudy && (
                <StudyDetailDialog
                    study={detailStudy}
                    returnFocus={detailTrigger.current}
                    onClose={() => setDetailId(null)}
                    onEdit={(study) => {
                        setDetailId(null);
                        onEditStudy?.(study);
                    }}
                    onDelete={(study) => {
                        setDetailId(null);
                        onDeleteStudy?.(study);
                    }}
                    onPrint={onPrintStudy}
                />
            )}
        </div>
    );
}
