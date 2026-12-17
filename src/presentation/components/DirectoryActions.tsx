import {
  cloneElement,
  toChildArray,
  isValidElement,
  type ComponentChildren,
  type VNode,
} from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export function DirectoryActions({
  children,
  name,
}: {
  children: ComponentChildren;
  name: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  function close(returnFocus = false) {
    const element = panel.current;
    if (element?.hidePopover && element.matches(':popover-open')) element.hidePopover();
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }

  function toggle() {
    if (open) {
      close();
      return;
    }
    const button = trigger.current;
    const element = panel.current;
    if (!button || !element) return;
    const rect = button.getBoundingClientRect();
    const width = Math.min(180, window.innerWidth - 16);
    element.style.width = `${width}px`;
    element.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
    element.dataset.open = 'true';
    element.showPopover?.();
    const height = element.getBoundingClientRect().height;
    element.style.top = `${Math.max(8, rect.bottom + height + 8 <= window.innerHeight ? rect.bottom + 4 : rect.top - height - 4)}px`;
    setOpen(true);
  }

  useEffect(() => {
    const element = panel.current;
    const onToggle = (event: Event) => {
      if ((event as ToggleEvent).newState === 'closed') setOpen(false);
    };
    element?.addEventListener('toggle', onToggle);
    return () => element?.removeEventListener('toggle', onToggle);
  }, []);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => close();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !panel.current?.contains(target)) close();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open]);

  return (
    <div
      className="directory-actions-menu"
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="directory-actions-trigger"
        aria-label={`Más acciones de ${name}`}
        aria-expanded={open}
        onClick={toggle}
      >
        <span aria-hidden="true">···</span>
      </button>
      <div
        ref={panel}
        popover="auto"
        className="directory-actions-panel"
        data-open={open}
        onClick={event => {
          if ((event.target as Element).closest('button')) close();
        }}
      >
        {toChildArray(children).map(child =>
          isValidElement(child)
            ? cloneElement(
                child as VNode<{ title?: string; children?: ComponentChildren }>,
                {},
                child.props.children,
                <span>{(child.props as { title?: string }).title}</span>
              )
            : child
        )}
      </div>
    </div>
  );
}
