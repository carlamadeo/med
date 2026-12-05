import {useRef} from 'preact/hooks';

type DialogMouseEvent = MouseEvent & {currentTarget: HTMLDialogElement};

function isBackdrop(event: DialogMouseEvent): boolean {
    const dialog = event.currentTarget;
    if (event.target !== dialog) return false;

    // A native dialog receives backdrop events as well as clicks on its own padding.
    const {left, right, top, bottom} = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export function useBackdropDismiss(onDismiss: () => void) {
    const pressedBackdrop = useRef(false);

    return {
        onPointerDown(event: DialogMouseEvent) {
            pressedBackdrop.current = isBackdrop(event);
        },
        onPointerCancel() {
            pressedBackdrop.current = false;
        },
        onClick(event: DialogMouseEvent) {
            const dismiss = pressedBackdrop.current && isBackdrop(event);
            pressedBackdrop.current = false;
            if (dismiss) onDismiss();
        },
    };
}
