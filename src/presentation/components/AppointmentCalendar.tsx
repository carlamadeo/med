import { useState } from 'preact/hooks';
import type { Appointment } from '@domain/models';

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function AppointmentCalendar({
  appointments,
  onOpen,
}: {
  appointments: Appointment[];
  onOpen: (appointment: Appointment) => void;
}) {
  const [month, setMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const [selected, setSelected] = useState<string | null>(null);
  const offset = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const monthLabel = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(
    month
  );
  const changeMonth = (delta: number) => {
    setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
    setSelected(null);
  };
  const byDate = new Map<string, Appointment[]>();
  for (const appointment of appointments) {
    byDate.set(appointment.date, [...(byDate.get(appointment.date) ?? []), appointment]);
  }
  return (
    <section className="appointment-calendar" aria-label="Calendario de turnos">
      <div className="appointment-calendar-head">
        <button type="button" className="button secondary" onClick={() => changeMonth(-1)}>
          Mes anterior
        </button>
        <h3 aria-live="polite">{monthLabel}</h3>
        <button type="button" className="button secondary" onClick={() => changeMonth(1)}>
          Mes siguiente
        </button>
      </div>
      <div className="appointment-calendar-grid">
        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(day => (
          <span key={day}>{day}</span>
        ))}
        {Array.from({ length: offset }, (_, index) => (
          <span key={`blank-${index}`} aria-hidden="true" />
        ))}
        {Array.from({ length: days }, (_, index) => {
          const date = localDate(new Date(month.getFullYear(), month.getMonth(), index + 1));
          const count = byDate.get(date)?.length ?? 0;
          return (
            <button
              type="button"
              key={date}
              aria-pressed={selected === date}
              aria-label={`${date}, ${count} turnos`}
              onClick={() => setSelected(date)}
            >
              {index + 1}
              {count > 0 && <small>{count} turnos</small>}
            </button>
          );
        })}
      </div>
      {selected && (
        <div aria-live="polite" className="appointment-calendar-results">
          <h4>{selected}</h4>
          {(byDate.get(selected) ?? []).length ? (
            <ul>
              {byDate.get(selected)?.map(item => (
                <li key={item.id}>
                  <button type="button" className="button secondary" onClick={() => onOpen(item)}>
                    {item.time} · {item.professional || 'Turno médico'}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>No hay turnos para este día.</p>
          )}
        </div>
      )}
    </section>
  );
}
