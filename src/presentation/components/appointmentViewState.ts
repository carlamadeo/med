export type AppointmentTab = 'upcoming' | 'history' | 'orders' | 'expenses';

let requestedTab: AppointmentTab | null = null;

export function openAppointmentTab(tab: AppointmentTab): void {
  requestedTab = tab;
  window.dispatchEvent(new CustomEvent('mis-estudios-appointment-tab'));
}

export function takeAppointmentTab(): AppointmentTab | null {
  const tab = requestedTab;
  requestedTab = null;
  return tab;
}

export function rememberAppointmentTab(tab: AppointmentTab): void {
  if (location.hash.startsWith('#/turnos')) {
    history.replaceState({ ...history.state, appointmentTab: tab }, '');
  }
}

export function restoredAppointmentTab(): AppointmentTab {
  const requested = takeAppointmentTab();
  if (requested) return requested;
  const tab: unknown = history.state?.appointmentTab;
  return tab === 'history' || tab === 'orders' || tab === 'expenses' ? tab : 'upcoming';
}
