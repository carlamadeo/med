import './presentation/styles/index.css';
import {render} from 'preact';
import {LibraryPage} from '@presentation/pages/LibraryPage';

const root = document.documentElement;
const modalSelector = 'dialog:modal, [role="dialog"][aria-modal="true"]';
let focusedModal: Element | null = null;
const modalWasDismissed = () => focusedModal && (!focusedModal.isConnected || !focusedModal.matches(modalSelector));

// Restoring focus after a modal closes can carry the modal's focus ring to the page.
document.addEventListener('focusin', event => {
    if (modalWasDismissed()) root.setAttribute('data-modal-focus-restored', '');
    focusedModal = event.target instanceof Element ? event.target.closest(modalSelector) : null;
}, true);

const resumeFocusIndicator = () => {
    root.removeAttribute('data-modal-focus-restored');
    if (modalWasDismissed()) focusedModal = null;
};
document.addEventListener('pointerdown', resumeFocusIndicator, true);
document.addEventListener('keydown', event => {
    if (event.key === 'Tab' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') {
        resumeFocusIndicator();
    }
}, true);

render(<LibraryPage/>, document.getElementById('app')!);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        void navigator.serviceWorker.register(new URL(`${import.meta.env.BASE_URL}sw.js`, document.baseURI)).catch(() => {
            // The application remains usable online when service worker registration is unavailable.
        });
    });
}
