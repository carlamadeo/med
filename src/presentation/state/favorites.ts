import { effect, signal } from '@preact/signals';
import { driveAuth } from '@data';
import { isLocalDemo, isSignedIn } from './authStore';

export type FavoriteKind = 'study' | 'lab';
const entries = signal<ReadonlySet<string>>(new Set());
let storageKey: string | null = null;
let generation = 0;
let scope: string | null = null;
let pending = new Set<string>();
const lastChange = signal<{kind: FavoriteKind; id: string} | null>(null);
export const favoriteUndoAvailable = () => {
  synchronizeScope();
  return lastChange.value !== null;
};

export const favoriteUndoChange = () => {
  synchronizeScope();
  return lastChange.value;
};

function entry(kind: FavoriteKind, id: string): string {
  return JSON.stringify([kind, id]);
}

function currentScope(): string | null {
  if (!isSignedIn.value) return null;
  return isLocalDemo.value ? 'demo' : driveAuth.cachedAccountId();
}

function synchronizeScope(): void {
  const nextScope = currentScope();
  if (nextScope === scope) return;
  scope = nextScope;
  lastChange.value = null;
  const current = ++generation;
  storageKey = null;
  pending = new Set();
  entries.value = new Set();
  if (!nextScope || isLocalDemo.value || !globalThis.crypto?.subtle) return;
  void crypto.subtle.digest('SHA-256', new TextEncoder().encode(nextScope)).then(digest => {
    if (current !== generation || currentScope() !== nextScope) return;
    storageKey = 'mis-estudios-favorites-' + Array.from(new Uint8Array(digest), byte =>
      byte.toString(16).padStart(2, '0')).join('');
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      const merged = new Set<string>(Array.isArray(stored)
        ? stored.filter((item): item is string => typeof item === 'string') : []);
      for (const key of pending) {
        if (merged.has(key)) merged.delete(key);
        else merged.add(key);
      }
      entries.value = merged;
      if (pending.size) localStorage.setItem(storageKey, JSON.stringify([...merged]));
    } catch {
      // Storage may be unavailable.
    }
    pending.clear();
  }).catch(() => {});
}

effect(() => {
  synchronizeScope();
});

export function isFavorite(kind: FavoriteKind, id: string): boolean {
  synchronizeScope();
  return entries.value.has(entry(kind, id));
}

export function toggleFavorite(kind: FavoriteKind, id: string): void {
  synchronizeScope();
  if (!scope || !id) return;
  lastChange.value = {kind, id};
  const next = new Set(entries.peek());
  const key = entry(kind, id);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  entries.value = next;
  if (!storageKey) {
    if (pending.has(key)) pending.delete(key);
    else pending.add(key);
  }
  if (storageKey) {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      // Keep favorites in memory when storage is unavailable.
    }
  }
}

export function undoFavorite(): void {
  synchronizeScope();
  const change = lastChange.peek();
  if (!change) return;
  toggleFavorite(change.kind, change.id);
  lastChange.value = null;
}
