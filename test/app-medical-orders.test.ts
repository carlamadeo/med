import { selectAppointmentTab } from './appointment-view-helpers';
import { openAppointmentTab } from '@presentation/components/appointmentViewState';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { driveAppointmentRepo, driveAuth, driveStudyRepo } from '@data';
import * as geminiAttachments from '@data/gemini-attachments';
import * as pdfAnalysis from '@data/pdf-analysis';
import { setPreferences } from '@presentation/state/preferencesStore';
import { filteredStudies } from '@presentation/state/store';
import { todayLocal } from '@domain/utils';
import { $, choose, mountPage, reloadLibrary } from './page';

afterEach(async () => {
  const app = document.getElementById('app');
  if (app) render(null, app);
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
  expect($<HTMLInputElement>('input[name=doctor]', form).value).toBe('Pérez, Ana');
  const title = form.elements.namedItem('title') as HTMLInputElement;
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
  expect($<HTMLInputElement>('input[name=doctor]', form).value).toBe('Pérez, Ana');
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

it('tracks pending prescriptions as purchased and identifies orders and prescriptions with Gemini AI', async () => {
  const spy = vi
    .spyOn(geminiAttachments, 'summarizeMedicalAttachmentWithGemini')
    .mockImplementation(async (_file, { category }) =>
      category === 'order' ? 'Hemograma completo y ferritina' : 'Amoxicilina 500 mg cada 8 hs'
    );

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
    ],
  });
  await reloadLibrary();

  openAppointmentTab('orders');
  act(() => $('#nav-turnos').click());

  await vi.waitFor(() => {
    expect($('.pending-orders').textContent).toContain('orden-sangre.pdf');
    expect($('.pending-prescriptions').textContent).toContain('receta-antibiotico.pdf');
  });

  // Without API key, AI bar offers configuring Gemini and opens Preferences.
  const configBtn = [...document.querySelectorAll<HTMLButtonElement>('.orders-ai-bar button')].find(
    button => button.textContent?.trim() === 'Configurar Gemini'
  )!;
  expect(configBtn).toBeTruthy();
  await act(() => configBtn.click());
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLDialogElement>('.preferences-dialog')?.open).toBe(true)
  );
  await act(() => $<HTMLButtonElement>('.preferences-dialog button[aria-label="Cerrar"]').click());

  // Configure Gemini API key and run batch AI identification.
  act(() => setPreferences({ geminiApiKey: 'AIzaTestKey123' }));
  await vi.waitFor(() => {
    const aiBtn = [...document.querySelectorAll<HTMLButtonElement>('.orders-ai-bar button')].find(
      button => button.textContent?.includes('Identificar con IA (2)')
    );
    expect(aiBtn).toBeTruthy();
  });
  const analyzeAllBtn = [
    ...document.querySelectorAll<HTMLButtonElement>('.orders-ai-bar button'),
  ].find(button => button.textContent?.includes('Identificar con IA (2)'))!;
  await act(() => analyzeAllBtn.click());

  await vi.waitFor(() => {
    expect($('.pending-orders').textContent).toContain('Hemograma completo y ferritina');
    expect($('.pending-prescriptions').textContent).toContain('Amoxicilina 500 mg cada 8 hs');
  });
  expect(spy).toHaveBeenCalledTimes(2);
  const savedAfterAi = await driveAppointmentRepo.get(appointment.id);
  expect(savedAfterAi.attachments?.find(a => a.id === 'order-ai')?.summary).toBe(
    'Hemograma completo y ferritina'
  );
  expect(savedAfterAi.attachments?.find(a => a.id === 'rx-ai')?.summary).toBe(
    'Amoxicilina 500 mg cada 8 hs'
  );

  // Search filters by AI summary too.
  const searchInput = $<HTMLInputElement>('#appointment-search');
  act(() => {
    searchInput.value = 'Amoxicilina';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('.pending-orders')).toBeNull();
  expect($('.pending-prescriptions').textContent).toContain('receta-antibiotico.pdf');
  act(() => {
    searchInput.value = '';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Mark prescription as purchased.
  const markCheck = $<HTMLInputElement>(
    'input[aria-label="Marcar receta-antibiotico.pdf como comprada"]'
  );
  await act(() => markCheck.click());
  await vi.waitFor(async () => {
    const current = await driveAppointmentRepo.get(appointment.id);
    expect(current.attachments?.find(a => a.id === 'rx-ai')?.purchased).toBe(true);
  });
  expect($('.pending-prescriptions').textContent).toContain(
    'No tenés recetas pendientes de compra.'
  );
  expect($('.orders-ai-feedback').textContent).toContain('Receta marcada como comprada');

  // Toggle "Ver compradas (1)" and uncheck back to pending.
  const togglePurchased = $<HTMLButtonElement>('.prescriptions-purchased-toggle');
  expect(togglePurchased.textContent).toContain('Ver compradas (1)');
  await act(() => togglePurchased.click());
  expect($('.prescriptions-purchased-list').textContent).toContain('receta-antibiotico.pdf');

  const unmarkCheck = $<HTMLInputElement>(
    'input[aria-label="Marcar receta-antibiotico.pdf como pendiente"]'
  );
  await act(() => unmarkCheck.click());
  await vi.waitFor(async () => {
    const current = await driveAppointmentRepo.get(appointment.id);
    expect(current.attachments?.find(a => a.id === 'rx-ai')?.purchased).toBeUndefined();
  });
  expect($('.pending-prescriptions').textContent).toContain('receta-antibiotico.pdf');
});
