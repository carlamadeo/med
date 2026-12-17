import {favoriteUndoAvailable, undoFavorite} from '../state/favorites';

export function FavoriteUndo() {
  if (!favoriteUndoAvailable()) return null;
  return (
    <div role="status">
      <button type="button" className="button secondary" onClick={undoFavorite}>
        Deshacer cambio de favorito
      </button>
    </div>
  );
}
