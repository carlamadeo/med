import './presentation/styles/index.css';
import {render} from 'preact';
import {isStaging} from '@core/environment';
import {LibraryPage} from '@presentation/pages/LibraryPage';

const root = document.documentElement;
const modalSelector = 'dialog:modal, [role="dialog"][aria-modal="true"]';
let focusedModal: Element | null = null;
const modalWasDismissed = () => focusedModal && (!focusedModal.isConnected || !focusedModal.matches(modalSelector));

// Restoring focus after a modal closes or opening via touch/pointer should not show a focus ring.
document.addEventListener('focusin', event => {
    if (modalWasDismissed()) root.setAttribute('data-focus-ring', 'hidden');
    focusedModal = event.target instanceof Element ? event.target.closest(modalSelector) : null;
}, true);

const hideFocusIndicator = () => {
    root.setAttribute('data-focus-ring', 'hidden');
    if (modalWasDismissed()) focusedModal = null;
};
const resumeFocusIndicator = () => {
    root.removeAttribute('data-focus-ring');
    if (modalWasDismissed()) focusedModal = null;
};
document.addEventListener('pointerdown', hideFocusIndicator, true);
document.addEventListener('keydown', event => {
    if (event.key === 'Tab' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') {
        resumeFocusIndicator();
    }
}, true);

render(<>{isStaging && <div class="staging-banner" role="status">STAGING · Ambiente de pruebas</div>}<LibraryPage/></>, document.getElementById('app')!);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        void navigator.serviceWorker.register(new URL(`${import.meta.env.BASE_URL}sw.js`, document.baseURI)).catch(() => {
            // The application remains usable online when service worker registration is unavailable.
        });
    });
}
