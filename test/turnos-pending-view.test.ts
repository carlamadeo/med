import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it } from 'vitest';
import { Reminders } from '../src/presentation/components/Reminders';

let root: HTMLDivElement;
afterEach(() => {
  if (root) {
    act(() => render(null, root));
    root.remove();
  }
});

it('mantiene accesibles los recordatorios vacíos desde otras vistas', () => {
  root = document.createElement('div');
  document.body.append(root);
  act(() => render(h(Reminders, { compact: true, onRetryDirectories: async () => {} }), root));
  expect(root.querySelector('.reminders')).toBeNull();
  const open = root.querySelector('button')!;
  expect(open.textContent).toBe('Ver recordatorios');
  act(() => open.click());
  expect(root.querySelector('#reminders-title')?.textContent).toBe('Por agendar');
  expect(root.textContent).toContain('Recordarme pedir un turno');
  const close = [...root.querySelectorAll('button')].find(
    b => b.textContent === 'Cerrar recordatorios'
  )!;
  act(() => close.click());
  expect(root.querySelector('.reminders')).toBeNull();
});
