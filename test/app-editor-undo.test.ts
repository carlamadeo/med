import {render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
import {driveAuth} from '@data';
import {$, mountPage} from './page';

afterEach(async () => {
  const app = document.getElementById('app');
  if (app) render(null, app);
  await driveAuth.signOut();
});

it('restores draft fields without saving', async () => {
  await mountPage();
  await act(() => $('.mobile-add-study').click());
  await vi.waitFor(() => expect($<HTMLDialogElement>('#editor').open).toBe(true));
  const input = $<HTMLInputElement>('#editor-title-field');
  const undo = [...document.querySelectorAll<HTMLButtonElement>('#editor button')]
    .find(button => button.textContent?.trim() === 'Deshacer cambio')!;
  expect(undo.disabled).toBe(true);
  await act(() => {
    input.value = 'Hemograma';
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  expect(undo.disabled).toBe(false);
  await act(() => undo.click());
  expect(input.value).toBe('');
  expect(undo.disabled).toBe(true);
});
