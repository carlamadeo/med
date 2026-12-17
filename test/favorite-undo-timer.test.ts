import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { FavoriteUndo } from '../src/presentation/components/FavoriteUndo';
import { isLocalDemo, isSignedIn } from '../src/presentation/state/authStore';
import { toggleFavorite } from '../src/presentation/state/favorites';

afterEach(() => {
  isSignedIn.value = false;
  isLocalDemo.value = false;
  vi.useRealTimers();
});

it('vuelve a ofrecer deshacer después de que vence el aviso anterior', () => {
  vi.useFakeTimers();
  isLocalDemo.value = true;
  isSignedIn.value = true;
  const root = document.createElement('div');
  document.body.append(root);
  toggleFavorite('study', 'a');
  act(() => render(h(FavoriteUndo, {}), root));
  expect(root.textContent).toContain('Deshacer');
  act(() => {
    vi.advanceTimersByTime(8000);
  });
  expect(root.textContent).toBe('');
  act(() => toggleFavorite('study', 'b'));
  expect(root.textContent).toContain('Deshacer');
  act(() => render(null, root));
  root.remove();
});
