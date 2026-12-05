import './presentation/styles/index.css';
import {render} from 'preact';
import {LibraryPage} from '@presentation/pages/LibraryPage';

// Closing a native dialog can carry :focus-visible back to the previous element after a tap.
const root = document.documentElement;
const clearDialogTouch = () => root.removeAttribute('data-dialog-touch');
document.addEventListener('pointerdown', event => {
    const inDialog = event.target instanceof Element && event.target.closest('dialog[open]');
    root.toggleAttribute('data-dialog-touch', event.pointerType === 'touch' && Boolean(inDialog));
}, true);
document.addEventListener('keydown', clearDialogTouch, true);
document.addEventListener('click', event => {
    if (event.detail === 0) clearDialogTouch();
}, true);

render(<LibraryPage/>, document.getElementById('app')!);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        void navigator.serviceWorker.register(new URL(`${import.meta.env.BASE_URL}sw.js`, document.baseURI)).catch(() => {
            // The application remains usable online when service worker registration is unavailable.
        });
    });
}
