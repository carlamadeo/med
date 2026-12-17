import {webcrypto} from 'node:crypto';
import {afterEach, expect, test, vi} from 'vitest';

const account = vi.hoisted(() => ({id: 'account-a' as string | null}));
vi.mock('@data', () => ({driveAuth: {cachedAccountId: () => account.id}}));

import {isSignedIn, isLocalDemo} from '../src/presentation/state/authStore';
import {isFavorite, toggleFavorite} from '../src/presentation/state/favorites';

afterEach(() => {
  isSignedIn.value = false;
  isLocalDemo.value = false;
  account.id = 'account-a';
  localStorage.clear();
  vi.unstubAllGlobals();
});

test('favorites are isolated by account and cleared from memory on sign out', async () => {
  vi.stubGlobal('crypto', webcrypto);
  isSignedIn.value = true;
  await vi.waitFor(() => expect(localStorage.length).toBe(0));
  await new Promise(resolve => setTimeout(resolve, 30));
  toggleFavorite('study', 'opaque-id');
  await vi.waitFor(() => expect(localStorage.length).toBe(1));
  expect(isFavorite('study', 'opaque-id')).toBe(true);
  expect(isFavorite('lab', 'opaque-id')).toBe(false);
  isSignedIn.value = false;
  expect(isFavorite('study', 'opaque-id')).toBe(false);
  account.id = 'account-b';
  isSignedIn.value = true;
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(isFavorite('study', 'opaque-id')).toBe(false);
  isSignedIn.value = false;
  account.id = 'account-a';
  isSignedIn.value = true;
  await vi.waitFor(() => expect(isFavorite('study', 'opaque-id')).toBe(true));
});
