import { useEffect, useState } from 'preact/hooks';
import { favoriteUndoChange, undoFavorite } from '../state/favorites';

export function FavoriteUndo() {
  const change = favoriteUndoChange();
  const [expired, setExpired] = useState<typeof change>(null);
  useEffect(() => {
    if (!change) return;
    const timeout = window.setTimeout(() => setExpired(change), 8000);
    return () => window.clearTimeout(timeout);
  }, [change]);
  if (!change || expired === change) return null;
  return (
    <div className="favorite-undo" role="status">
      <button type="button" className="button secondary" onClick={undoFavorite}>
        Deshacer cambio de favorito
      </button>
    </div>
  );
}
