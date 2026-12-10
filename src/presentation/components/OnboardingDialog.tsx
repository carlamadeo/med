import {environmentKey} from '@core/environment';
import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import {useFocusTrap} from '../utils/focusTrap';

const STORAGE_KEY = environmentKey('mis-estudios-onboarding-seen');

export function OnboardingDialog() {
    const [open, setOpen] = useState(false);
    const dialog = useRef<HTMLDialogElement>(null);

    useFocusTrap(dialog, open);

    useEffect(() => {
        if (!window.localStorage.getItem(STORAGE_KEY)) setOpen(true);
    }, []);

    useLayoutEffect(() => {
        if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
    }, [open]);

    const close = () => {
        window.localStorage.setItem(STORAGE_KEY, 'true');
        setOpen(false);
    };

    if (!open) return null;
    return (
        <dialog ref={dialog} className="dialog onboarding" aria-labelledby="onboarding-title" onCancel={(event) => {
            event.preventDefault();
            close();
        }}>
            <div className="dialog-heading">
                <div>
                    <p className="eyebrow">Empezá en tres pasos</p>
                    <h2 id="onboarding-title">Tu archivo médico, ordenado</h2>
                </div>
                <button className="icon-button" type="button" aria-label="Cerrar introducción" onClick={close}>
                    <svg className="icon">
                        <use href="#i-close"/>
                    </svg>
                </button>
            </div>
            <ol className="onboarding-steps">
                <li><strong>Conectá Drive</strong><span>Usamos tu cuenta para guardar tus datos privados.</span></li>
                <li><strong>Subí el PDF</strong><span>Podemos sugerir la fecha, el tipo y el médico.</span></li>
                <li><strong>Encontrá todo rápido</strong><span>Filtrá por fecha, tipo, portal u operación.</span></li>
            </ol>
            <div className="dialog-actions">
                <button className="button primary" type="button" onClick={close}>Entendido</button>
            </div>
        </dialog>
    );
}
