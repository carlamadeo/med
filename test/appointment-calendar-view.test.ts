import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { AppointmentCalendar } from '@presentation/components/AppointmentCalendar';
import type { Appointment } from '@domain/models';

const root = document.createElement('div');

afterEach(() => {
  render(null, root);
  vi.useRealTimers();
});

it('navigates months and opens the appointment on a selected day', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 16, 12));
  const appointment = {
    id: 'a',
    date: '2027-01-08',
    time: '10:00',
    professional: 'Profesional de prueba',
  } as Appointment;
  const onOpen = vi.fn();
  await act(() => render(h(AppointmentCalendar, { appointments: [appointment], onOpen }), root));
  expect(root.textContent).toContain('diciembre de 2026');
  const button = (label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      element => element.textContent === label
    )!;
  await act(() => button('Mes siguiente').click());
  expect(root.textContent).toContain('enero de 2027');
  await act(() =>
    root.querySelector<HTMLButtonElement>('[aria-label="2027-01-08, 1 turnos"]')!.click()
  );
  await act(() => button('10:00 · Profesional de prueba').click());
  expect(onOpen).toHaveBeenCalledWith(appointment);
  await act(() => button('Mes anterior').click());
  expect(root.textContent).toContain('diciembre de 2026');
});
