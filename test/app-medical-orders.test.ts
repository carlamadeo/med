import { selectAppointmentTab } from './appointment-view-helpers';
import { openAppointmentTab } from '@presentation/components/appointmentViewState';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { driveAppointmentRepo, driveAuth, driveStudyRepo } from '@data';

import * as pdfAnalysis from '@data/pdf-analysis';
import { setPreferences } from '@presentation/state/preferencesStore';
import { filteredStudies } from '@presentation/state/store';
import { todayLocal } from '@domain/utils';
import { $, choose, mountPage, reloadLibrary } from './page';

afterEach(async () => {
  const app = document.getElementById('app');
  if (app) render(null, app);
  vi.unstubAllGlobals();
  setPreferences({ geminiApiKey: '' });
  await driveAuth.signOut();
});

it('turns a pending study order into a linked result and clears the pending list', async () => {
  vi.spyOn(pdfAnalysis, 'analyzePdf').mockResolvedValue({
    doctor: 'Dra. Elena Ríos',
    date: todayLocal(),
    types: ['Ecografía'],
  });
  await mountPage();
  const scheduled = await driveAppointmentRepo.save({
    date: todayLocal(),
    time: '09:00',
    timeZone: 'America/Argentina/Buenos_Aires',
    professional: 'Pérez, Ana',
    specialty: 'Clínica médica',
    notes: '',
    status: 'completed',
    cost: null,
    coverage: null,
  });
  const order = new File(['%PDF-1.7\nA'], 'orden-hemograma.pdf', { type: 'application/pdf' });
  const appointment = await driveAppointmentRepo.save({
    ...scheduled,
    newAttachments: [{ id: 'order-1', category: 'order', file: order }],
  });
  await reloadLibrary();

  openAppointmentTab('orders');
  act(() => $('#nav-turnos').click());
  await vi.waitFor(() => expect($('.pending-orders').textContent).toContain('orden-hemograma.pdf'));
  expect(document.querySelector('.appointment-tabs button[aria-pressed="true"]')?.textContent).toBe(
    'Órdenes y recetas'
  );
  expect($('.pending-orders').textContent).toContain('Pendiente');
  expect(document.querySelector('#nav-historia')).not.toBeNull();
  expect(document.querySelector('#nav-perfil')).not.toBeNull();

  const load = $<HTMLButtonElement>('.pending-orders button');
  expect(load.getAttribute('aria-label')).toBe('Cargar resultado de orden-hemograma.pdf');
  await act(() => load.click());
  await vi.waitFor(() => expect($<HTMLDialogElement>('#editor').open).toBe(true));
  expect($('#editor-title').textContent).toBe('Agregar estudio');

  const form = $<HTMLFormElement>('#editor-form');
  expect($<HTMLButtonElement>('input[name=doctor]', form).value).toBe('Pérez, Ana');
  const title = form.elements.namedItem('title') as HTMLButtonElement;
  title.value = 'Hemograma completo';
  title.dispatchEvent(new Event('input', { bubbles: true }));
  await act(() =>
    choose(
      'report',
      new File(['%PDF-1.7\nresultado'], 'resultado.pdf', { type: 'application/pdf' })
    )
  );
  const acceptAll = () =>
    [...form.querySelectorAll('button')].find(
      button => button.textContent?.trim() === 'Aceptar todas'
    );
  await vi.waitFor(() => expect(acceptAll()).toBeTruthy());
  await act(() => acceptAll()!.click());
  expect($<HTMLButtonElement>('input[name=doctor]', form).value).toBe('Pérez, Ana');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    const saved = (await driveStudyRepo.list({ force: true })).find(
      study => study.title === 'Hemograma completo'
    );
    expect(saved).toMatchObject({
      sourceAppointmentId: appointment.id,
      sourceOrderId: 'order-1',
      doctor: 'Pérez, Ana',
    });
  });
  await vi.waitFor(() => expect(document.querySelector('.pending-orders')).toBeNull());
  const savedResult = (await driveStudyRepo.list()).find(
    study => study.sourceOrderId === 'order-1'
  )!;
  await driveStudyRepo.save({
    title: savedResult.title,
    date: savedResult.date,
    types: savedResult.types,
    doctor: savedResult.doctor,
    portal: savedResult.portal,
    viewer: '',
    reportName: '',
  });
  await reloadLibrary();
  await act(() => $('#nav-turnos').click());
  await act(() => selectAppointmentTab('Consultas anteriores'));
  await vi.waitFor(() => expect(document.querySelector('.appointment-card-detail')).toBeTruthy());
  await act(() => $('.appointment-card-detail').click());
  const resultLink = [
    ...document.querySelectorAll<HTMLButtonElement>('.appointment-detail-dialog button'),
  ].find(button => button.textContent?.trim() === 'Ver resultado: Hemograma completo');
  expect(resultLink).toBeTruthy();
  await act(() => resultLink!.click());
  await vi.waitFor(() => expect(location.hash).toBe('#/cronologia'));
  expect(document.querySelector('.appointment-detail-dialog')).toBeNull();
  expect(document.querySelector('.active-filter-pill')?.textContent).toContain(
    'Resultado: Hemograma completo'
  );
  expect(filteredStudies.value.map(study => study.id)).toEqual([savedResult.id]);
  expect(document.querySelectorAll('.library-table .study-row')).toHaveLength(1);
  window.history.back();
  await vi.waitFor(() => expect(location.hash).toBe('#/turnos'));
  await vi.waitFor(() =>
    expect(
      document.querySelector('.appointment-tabs button[aria-pressed="true"]')?.textContent
    ).toBe('Consultas anteriores')
  );
  window.history.forward();
  await vi.waitFor(() => expect(location.hash).toBe('#/cronologia'));
  expect(filteredStudies.value.map(study => study.id)).toEqual([savedResult.id]);
  await act(() => $('button[aria-label="Quitar filtro de resultado"]').click());
  expect(document.querySelectorAll('.library-table .study-row').length).toBeGreaterThan(1);
});

it('shares a single order and separates purchased prescriptions from pending ones', async () => {
  await mountPage();
  const orderFile = new File(['%PDF-1.7\norden'], 'orden-sangre.pdf', { type: 'application/pdf' });
  const rxFile = new File(['%PDF-1.7\nreceta'], 'receta-antibiotico.pdf', {
    type: 'application/pdf',
  });
  const appointment = await driveAppointmentRepo.save({
    date: todayLocal(),
    time: '10:30',
    timeZone: 'America/Argentina/Buenos_Aires',
    professional: 'García, Lucía',
    specialty: 'Clínica médica',
    notes: '',
    status: 'completed',
    cost: null,
    coverage: null,
    newAttachments: [
      { id: 'order-ai', category: 'order', file: orderFile },
      { id: 'rx-ai', category: 'prescription', file: rxFile },
      {
        id: 'rx-other',
        category: 'prescription',
        file: new File([rxFile], 'otra.pdf', { type: rxFile.type }),
      },
    ],
  });
  await reloadLibrary();

  openAppointmentTab('orders');
  act(() => $('#nav-turnos').click());

  await vi.waitFor(() => {
    expect($('.pending-orders').textContent).toContain('orden-sangre.pdf');
    expect($('.pending-prescriptions').textContent).toContain('receta-antibiotico.pdf');
  });

  act(() => setPreferences({ geminiApiKey: 'AIzaTestKey123' }));
  expect($('.appointments').textContent).not.toMatch(/Gemini|\bIA\b|Descargar/);
  const share = vi.fn<(data: ShareData) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal(
    'navigator',
    new Proxy(navigator, {
      get(target, key) {
        if (key === 'share') return share;
        if (key === 'canShare') return () => true;
        return Reflect.get(target, key, target);
      },
    })
  );
  await act(() => $('button[aria-label="Compartir orden-sangre.pdf"]').click());
  await vi.waitFor(() => expect(share).toHaveBeenCalledOnce());
  const files = share.mock.calls[0]![0].files!;
  expect(files).toHaveLength(1);
  expect(files[0]!.name).toBe(orderFile.name);
  expect(await files[0]!.text()).toBe(await orderFile.text());
  // Mark prescription as purchased.
  const markCheck = $<HTMLButtonElement>(
    'button[aria-label="Marcar receta-antibiotico.pdf como comprada"]'
  );
  await act(() => markCheck.click());
  await vi.waitFor(async () => {
    const current = await driveAppointmentRepo.get(appointment.id);
    expect(current.attachments?.find(a => a.id === 'rx-ai')?.purchased).toBe(true);
  });
  expect($('.pending-prescriptions').textContent).not.toContain('receta-antibiotico.pdf');
  expect($('.pending-prescriptions').textContent).toContain('otra.pdf');
  expect($('.orders-feedback').textContent).toContain('Receta marcada como comprada');
  const purchased = $('.prescription-filter button:last-child');
  expect(purchased.textContent).toContain('Compradas (1)');
  await act(() => purchased.click());
  expect($('.pending-prescriptions').textContent).not.toContain('otra.pdf');
  const unmarkCheck = $<HTMLButtonElement>(
    'button[aria-label="Marcar receta-antibiotico.pdf como pendiente"]'
  );
  await act(() => unmarkCheck.click());
  await vi.waitFor(async () => {
    const current = await driveAppointmentRepo.get(appointment.id);
    expect(current.attachments?.find(a => a.id === 'rx-ai')?.purchased).toBeUndefined();
  });
  await act(() => $('.prescription-filter button:first-child').click());
  expect($('.pending-prescriptions').textContent).toContain('receta-antibiotico.pdf');
});
