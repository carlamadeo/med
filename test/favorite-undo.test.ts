import {expect, test, vi} from 'vitest';

const account = vi.hoisted(() => ({id: 'account-a'}));
vi.mock('@data', () => ({driveAuth: {cachedAccountId: () => account.id}}));

import {isSignedIn, isLocalDemo} from '../src/presentation/state/authStore';
import {favoriteUndoAvailable, isFavorite, toggleFavorite, undoFavorite} from '../src/presentation/state/favorites';

test('undo restores only the last favorite and expires on account change', () => {
  isLocalDemo.value = true;
  isSignedIn.value = true;
  toggleFavorite('study', 'one');
  toggleFavorite('lab', 'two');
  undoFavorite();
  expect(isFavorite('study', 'one')).toBe(true);
  expect(isFavorite('lab', 'two')).toBe(false);
  expect(favoriteUndoAvailable()).toBe(false);
  toggleFavorite('study', 'one');
  isLocalDemo.value = false;
  expect(favoriteUndoAvailable()).toBe(false);
  undoFavorite();
  isSignedIn.value = false;
});
