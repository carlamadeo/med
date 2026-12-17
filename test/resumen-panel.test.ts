import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it } from 'vitest';
import type { Study } from '@domain/models';
import { Resumen } from '../src/presentation/components/Resumen';
import { appointments, episodes, studies } from '../src/presentation/state/store';

const base: Study = {
  id: 'a',
  title: 'Hemograma',
  date: '2026-03-01',
  types: ['Análisis'],
  doctor: '',
  portal: 'Centro A',
  viewer: '',
  reportName: '',
  hasPdf: false,
  driveFileId: 'a',
  driveModifiedTime: '',
  revision: '1',
};
let root: HTMLDivElement;
afterEach(() => {
  if (root) {
    act(() => render(null, root));
    root.remove();
  }
  studies.value = [];
  episodes.value = [];
  appointments.value = [];
});

it('permite buscar, filtrar y seleccionar estudios al preparar una consulta', () => {
  studies.value = [
    base,
    { ...base, id: 'b', title: 'Ecografía', types: ['Imagen'], portal: 'Centro B' },
  ];
  root = document.createElement('div');
  document.body.append(root);
  act(() => render(h(Resumen, { typesReady: true }), root));
  const prepare = [...root.querySelectorAll('button')].find(
    b => b.textContent === 'Preparar consulta'
  )!;
  act(() => prepare.click());
  const search = root.querySelector<HTMLInputElement>('input[type=search]')!;
  act(() => {
    search.value = 'Eco';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(root.querySelectorAll('.summary-picker input')).toHaveLength(1);
  const filter = root.querySelector<HTMLSelectElement>('.summary-picker-filters select')!;
  act(() => {
    filter.value = 'Imagen';
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  act(() => root.querySelector<HTMLInputElement>('.summary-picker input')!.click());
  expect(root.querySelector('#prepare-summary [role=status]')?.textContent).toBe(
    '1 estudio seleccionado'
  );
  expect(root.querySelector('.summary-statistics')).not.toBeNull();
  expect(root.textContent).not.toContain('Ver estadísticas');
  expect(root.textContent).not.toContain('Estudios recientes');
  expect(root.textContent).not.toContain('Agregados o actualizados recientemente');
});

it('agrupa el aviso de una orden por consulta y adjunto y conserva los independientes', async () => {
  const { groupSummaryReminders } = await import('../src/presentation/components/Resumen');
  const { pendingMedicalOrders } = await import('@domain/medical-orders');
  const appointment = {
    id: 'appointment-a',
    date: '2026-03-01',
    time: '10:00',
    timeZone: 'America/Argentina/Buenos_Aires',
    professional: 'Profesional',
    notes: '',
    status: 'completed' as const,
    cost: null,
    coverage: null,
    revision: '1',
    attachments: [
      {
        id: 'order-a',
        category: 'order' as const,
        name: 'Orden',
        mimeType: 'application/pdf' as const,
      },
    ],
  };
  const reminder = {
    id: 'reminder-a',
    revision: '1',
    calendarStatus: 'synced' as const,
    date: '2027-03-01',
    time: '10:00',
    timeZone: appointment.timeZone,
    title: 'Aviso',
    professional: '',
    specialty: '',
    completed: false,
    source: { kind: 'order' as const, appointmentId: appointment.id, attachmentId: 'order-a' },
  };
  const other = {
    ...reminder,
    id: 'other',
    source: { ...reminder.source, appointmentId: 'appointment-b' },
  };
  const grouped = groupSummaryReminders(pendingMedicalOrders([appointment], []), [reminder, other]);
  expect([...grouped.linked.values()].flat()).toEqual([reminder]);
  expect(grouped.independent).toEqual([other]);
});

it('muestra el singular y plural de episodios del año', () => {
  const episode = {
    id: 'a',
    illness: 'Gripe',
    revision: '1',
    medications: [],
    observations: [{ date: `${new Date().getFullYear()}-01-02`, text: '', symptoms: [] }],
  };
  episodes.value = [episode];
  root = document.createElement('div');
  document.body.append(root);
  act(() => render(h(Resumen, { typesReady: true }), root));
  expect(root.querySelectorAll('.kpi-note')[1]?.textContent).toBe('1 episodio este año');
  act(() => {
    episodes.value = [episode, { ...episode, id: 'b' }];
  });
  expect(root.querySelectorAll('.kpi-note')[1]?.textContent).toBe('2 episodios este año');
});

it('muestra pendientes compactos sin fecha inicial ni extensión y con recetas pendientes', () => {
  appointments.value = [
    {
      id: 'app-1',
      date: '2026-12-11',
      time: '10:00',
      timeZone: 'America/Argentina/Buenos_Aires',
      professional: 'Dra. Morales',
      notes: '',
      status: 'completed',
      cost: null,
      coverage: null,
      revision: '1',
      attachments: [
        {
          id: 'ord-1',
          category: 'order',
          name: '2026-12-11 Morales Orden 1.pdf',
          mimeType: 'application/pdf',
        },
        {
          id: 'rx-1',
          category: 'prescription',
          name: '2026-12-11 Morales Receta 1.jpg',
          mimeType: 'image/jpeg',
        },
        {
          id: 'rx-2',
          category: 'prescription',
          name: '2026-12-11 Morales Receta comprada.pdf',
          mimeType: 'application/pdf',
          purchased: true,
        },
      ],
    },
  ];
  root = document.createElement('div');
  document.body.append(root);
  act(() => render(h(Resumen, { typesReady: true }), root));

  const titles = [...root.querySelectorAll('.summary-pending-title')].map(el => ({
    text: el.textContent,
    title: el.getAttribute('title'),
  }));
  expect(titles).toEqual([
    { text: 'Morales Orden 1', title: '2026-12-11 Morales Orden 1.pdf' },
    { text: 'Morales Receta 1', title: '2026-12-11 Morales Receta 1.jpg' },
  ]);
  const types = [...root.querySelectorAll('.summary-pending-type')].map(el => el.textContent);
  expect(types).toEqual(['Orden', 'Receta']);
});
