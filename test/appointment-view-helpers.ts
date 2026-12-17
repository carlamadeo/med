export function selectAppointmentTab(label: string): void {
    const button = [...document.querySelectorAll<HTMLButtonElement>('.appointment-tabs button')]
        .find(item => item.textContent?.trim() === label);
    if (!button) throw new Error(`No se encontró la pestaña ${label}`);
    button.click();
}
