import type { ComponentChildren } from 'preact';

export function DirectoryActions({
  children,
  name,
}: {
  children: ComponentChildren;
  name: string;
}) {
  return (
    <details
      className="directory-actions-menu"
      onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}
      onClick={event => {
        if ((event.target as Element).closest('button')) event.currentTarget.open = false;
      }}
    >
      <summary aria-label={`Más acciones de ${name}`} title="Más acciones">
        ···
      </summary>
      <div className="directory-actions-panel">{children}</div>
    </details>
  );
}
