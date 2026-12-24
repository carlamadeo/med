interface Props {
  pending: number;
  purchased: number;
  showPurchased: boolean;
  onChange: (value: boolean) => void;
}
export function PrescriptionFilter({ pending, purchased, showPurchased, onChange }: Props) {
  return (
    <div className="prescription-filter" role="group" aria-label="Estado de las recetas">
      {[false, true].map(value => (
        <button
          key={String(value)}
          type="button"
          aria-pressed={showPurchased === value}
          className={
            showPurchased === value ? 'button primary button-sm' : 'button secondary button-sm'
          }
          onClick={() => onChange(value)}
        >
          {value ? `Compradas (${purchased})` : `Pendientes (${pending})`}
        </button>
      ))}
    </div>
  );
}
