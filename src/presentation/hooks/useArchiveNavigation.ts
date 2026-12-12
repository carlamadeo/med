import {batch, effect} from '@preact/signals';
import {useLayoutEffect, useRef} from 'preact/hooks';
import type {ViewMode} from '@domain/models';
import type {StudySortOrder} from '@domain/library';
import {
    categoryTypes, isSignedIn, libraryDoctor, libraryOperation, libraryPortal,
    libraryQuery, librarySpecialty, libraryStudyFilter, libraryYear, sortOrder, view,
} from '../state/store';

const archiveViews: Record<ViewMode, true> = {
    resumen: true, cronologia: true, categoria: true, portales: true, medicos: true,
    operaciones: true, episodios: true, turnos: true, intake: true, perfil: true, historia: true, laboratorio: true,
};
const sortOrders: Record<StudySortOrder, true> = {
    'date-desc': true, 'date-asc': true, title: true, 'title-desc': true,
    doctor: true, 'doctor-desc': true, portal: true, 'portal-desc': true, type: true,
};

const inLibrary = (target: ViewMode) => target === 'cronologia' || target === 'categoria';

function routeFromHash() {
    const [path = '', query = ''] = location.hash.slice(2).split('?', 2);
    if (!location.hash.startsWith('#/') || !Object.hasOwn(archiveViews, path)) return null;
    return {target: path as ViewMode, params: new URLSearchParams(query)};
}

function buildHash(target: ViewMode): string {
    if (!inLibrary(target)) return `#/${target}`;
    const params = new URLSearchParams();
    if (/^\d{4}$/.test(libraryYear.value)) params.set('anio', libraryYear.value);
    if (sortOrder.value !== 'date-desc') params.set('orden', sortOrder.value);
    const query = params.toString();
    return `#/${target}${query ? `?${query}` : ''}`;
}

function privateFilters() {
    return {
        types: categoryTypes.value, query: libraryQuery.value,
        portal: libraryPortal.value, doctor: libraryDoctor.value, operation: libraryOperation.value,
        study: libraryStudyFilter.value,
        specialty: librarySpecialty.value,
    };
}

export function useArchiveNavigation(active: boolean, initialView: ViewMode) {
    const preferredStart = useRef(initialView);
    preferredStart.current = initialView;
    useLayoutEffect(() => {
        if (!active) return;
        // Keep search terms and identifying filters in memory. URLs contain only structural filters.
        const privateByEntry = new Map<string, ReturnType<typeof privateFilters>>();
        const instance = crypto.randomUUID();
        let nextEntry = 0;
        let restoring = false;
        let currentHash = '';

        function restore() {
            const route = routeFromHash();
            if (!route) return false;
            const {target, params} = route;
            const local = privateByEntry.get(history.state?.archiveEntry);
            const year = params.get('anio') ?? '';
            const order = params.get('orden') ?? '';
            restoring = true;
            batch(() => {
                view.value = target;
                libraryYear.value = inLibrary(target) && /^\d{4}$/.test(year) ? year : '';
                sortOrder.value = inLibrary(target) && Object.hasOwn(sortOrders, order) ? order as StudySortOrder : 'date-desc';
                categoryTypes.value = local?.types ?? [];
                libraryQuery.value = local?.query ?? '';
                libraryPortal.value = local?.portal ?? '';
                libraryDoctor.value = local?.doctor ?? '';
                librarySpecialty.value = local?.specialty ?? '';
                libraryOperation.value = local?.operation ?? null;
                libraryStudyFilter.value = local?.study ?? null;
            });
            currentHash = location.hash;
            restoring = false;
            return true;
        }

        if (!restore()) view.value = preferredStart.current;
        currentHash = '';
        const stop = effect(() => {
            const target = view.value;
            const nextHash = buildHash(target);
            const filters = inLibrary(target) ? privateFilters() : undefined;
            if (restoring || !isSignedIn.peek()) return;
            let entry = history.state?.archiveEntry as string | undefined;
            if (currentHash && nextHash !== currentHash) {
                entry = `${instance}:${++nextEntry}`;
                history.pushState({archiveEntry: entry}, '', nextHash);
            } else if (entry === undefined || !privateByEntry.has(entry)) {
                entry = `${instance}:${++nextEntry}`;
                history.replaceState({archiveEntry: entry}, '', nextHash);
            }
            if (filters) privateByEntry.set(entry, filters);
            currentHash = nextHash;
        });

        const skipLink = document.querySelector<HTMLAnchorElement>('.skiplink');
        const skipToMain = (event: MouseEvent) => {
            const main = document.getElementById('main');
            if (!main || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            main.focus();
            main.scrollIntoView({block: 'start'});
        };
        skipLink?.addEventListener('click', skipToMain);

        // History events can both fire on a traversal. Restoring is idempotent.
        window.addEventListener('popstate', restore);
        window.addEventListener('hashchange', restore);
        return () => {
            stop();
            skipLink?.removeEventListener('click', skipToMain);
            window.removeEventListener('popstate', restore);
            window.removeEventListener('hashchange', restore);
        };
    }, [active]);
}
