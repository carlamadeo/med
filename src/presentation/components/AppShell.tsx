import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import type {ComponentChildren} from 'preact';
import {appointmentStatus} from '@domain/appointments';
import type {ViewMode} from '@domain/models';
import {
    isLocalDemo,
    pendingChanges,
    portals,
    setExporting,
    setBackupRestoreOpen,
    setRecoveringStudyId,
    doctorDirectory,
    view,
    visibleAppointments,
    visibleOperations,
    visibleStudies,
} from '../state/store';
import {DriveSessionNotice, PreferencesDialog} from './PreferencesDialog';
import {ThemeToggle} from './ThemeToggle';
import {trapFocus} from '../utils/focusTrap';
import {FolderPickerDialog} from './FolderPickerDialog';
import {privacyScreen} from '../state/privacyScreen';

interface AppShellProps {
    isSignedIn: boolean;
    onSignOut: () => void;
    onReconnect: () => void;
    onOpenSearch?: () => void;
    onAddStudy?: () => void;
    canAddStudy?: boolean;
    children: ComponentChildren;
}

interface NavItem {
    label: string;
    icon: string;
    view?: ViewMode;
    activeViews?: ViewMode[];
    count?: number;
    tone?: 'warning' | 'danger';
    action?: 'export' | 'restore-backup' | 'preferences';
}

const labels: Record<ViewMode, string> = {
    resumen: 'Resumen',
    cronologia: 'Biblioteca',
    categoria: 'Biblioteca',
    portales: 'Portales',
    medicos: 'Médicos',
    operaciones: 'Operaciones',
    episodios: 'Episodios',
    turnos: 'Turnos y consultas',
    intake: 'Bandeja de entrada',
    perfil: 'Ficha médica',
    historia: 'Historia clínica',
    laboratorio: 'Laboratorio',
};

export function AppShell({isSignedIn, onSignOut, onReconnect, onOpenSearch, onAddStudy, canAddStudy, children}: AppShellProps) {
    const [open, setOpen] = useState(false);
    const [preferencesOpen, setPreferencesOpen] = useState(false);
    const [collapsed, setCollapsed] = useState(false);
    const privateScreen = privacyScreen.value;
    const setPrivateScreen = (value: boolean) => { privacyScreen.value = value; };
    useEffect(() => {
        if (!isSignedIn) setPrivateScreen(false);
    }, [isSignedIn]);
    useEffect(() => {
        if (!privateScreen) return;
        const blockSearch = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        };
        window.addEventListener('keydown', blockSearch, true);
        return () => window.removeEventListener('keydown', blockSearch, true);
    }, [privateScreen]);
    const sidebarRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLButtonElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const wasOpen = useRef(false);
    const studiesCount = visibleStudies.value.length;
    const operationsCount = visibleOperations.value.length;
    const portalsCount = portals.value.length;
    const appointmentsCount = visibleAppointments.value.filter(
        (appointment) => appointment.status === 'scheduled' && appointmentStatus(appointment, new Date()) === 'upcoming',
    ).length;
    const pendingCount = pendingChanges.value.length;
    const showArchiveActions = isSignedIn;

    useEffect(() => {
        setOpen(false);
    }, [view.value, isSignedIn]);

    useEffect(() => {
        if (!open) return;
        const desktop = window.matchMedia('(min-width: 1025px)');
        const closeOnDesktop = () => {
            if (desktop.matches) setOpen(false);
        };
        desktop.addEventListener('change', closeOnDesktop);
        return () => desktop.removeEventListener('change', closeOnDesktop);
    }, [open]);

    useLayoutEffect(() => {
        if (open) {
            const release = sidebarRef.current ? trapFocus(sidebarRef.current) : undefined;
            closeRef.current?.focus();
            wasOpen.current = true;
            return () => {
                release?.();
            };
        }
        if (wasOpen.current && window.innerWidth <= 1024 && !document.querySelector('dialog[open]')) {
            const active = document.activeElement;
            if (!active || active === document.body || sidebarRef.current?.contains(active)) {
                menuRef.current?.focus();
            }
        }
        wasOpen.current = false;
        return undefined;
    }, [open]);

    useEffect(() => {
        document.body.style.overflow = open ? 'hidden' : '';
        return () => {
            document.body.style.overflow = '';
        };
    }, [open]);

    const groups: { label: string; items: NavItem[] }[] = [
        {
            label: 'General',
            items: [
                {label: 'Resumen', icon: 'i-grid', view: 'resumen', count: pendingCount || undefined, tone: 'warning'},
                {
                    label: 'Biblioteca',
                    icon: 'i-folder',
                    view: 'cronologia',
                    activeViews: ['cronologia', 'categoria'],
                    count: studiesCount
                },
                {label: 'Portales', icon: 'i-globe', view: 'portales', count: portalsCount},
                {label: 'Médicos', icon: 'i-stethoscope', view: 'medicos', count: doctorDirectory.value.length},
                {label: 'Operaciones', icon: 'i-scissors', view: 'operaciones', count: operationsCount},
            ],
        },
        {
            label: 'Seguimiento',
            items: [
                {
                    label: 'Turnos y consultas',
                    icon: 'i-calendar',
                    view: 'turnos',
                    count: appointmentsCount || undefined,
                    tone: 'warning'
                },
                {label: 'Episodios', icon: 'i-activity', view: 'episodios'},
                {label: 'Laboratorio', icon: 'i-trend', view: 'laboratorio'},
                {label: 'Historia clínica', icon: 'i-layers', view: 'historia'},
                {label: 'Ficha médica', icon: 'i-clipboard', view: 'perfil'},
            ],
        },
        {
            label: 'Gestión',
            items: [
                {label: 'Bandeja de entrada', icon: 'i-scan', view: 'intake'},
                {label: 'Exportar historia', icon: 'i-download', action: 'export'},
                {label: 'Restaurar backup', icon: 'i-upload', action: 'restore-backup'},
                {label: 'Preferencias', icon: 'i-filter', action: 'preferences'},
            ],
        },
    ];

    const navigate = (item: NavItem) => {
        setOpen(false);
        if (item.action === 'export') {
            setExporting(true);
            return;
        }
        if (item.action === 'restore-backup') {
            setBackupRestoreOpen(true);
            return;
        }
        if (item.action === 'preferences') setPreferencesOpen(true);
        if (item.view) view.value = item.view;
    };

    const isActive = (item: NavItem) => item.activeViews ? item.activeViews.includes(view.value) : item.view === view.value;

    const mobileItems: NavItem[] = [
        {label: 'Resumen', icon: 'i-grid', view: 'resumen'},
        {label: 'Biblioteca', icon: 'i-folder', view: 'cronologia', activeViews: ['cronologia', 'categoria']},
        {label: 'Turnos', icon: 'i-calendar', view: 'turnos'},
        {label: 'Historia', icon: 'i-layers', view: 'historia'},
    ];
    const mobileButton = (item: NavItem) => (
        <button key={item.view} type="button" aria-current={isActive(item) ? 'page' : undefined}
                onClick={() => navigate(item)}>
            <svg className="icon" aria-hidden="true"><use href={`#${item.icon}`}/></svg>
            <span>{item.label}</span>
        </button>
    );

    return (
        <div className="app-shell" data-signed-in={isSignedIn} data-collapsed={collapsed} data-private-screen={privateScreen}>
            <div ref={sidebarRef} className="sidebar" id="sidebar" aria-label="Navegación principal"
                 hidden={!isSignedIn || privateScreen}
                 role={open ? 'dialog' : 'complementary'} aria-modal={open || undefined} data-open={open}
                 onKeyDown={event => {
                     if (open && event.key === 'Escape' && !event.defaultPrevented &&
                         !(event.target instanceof Element && event.target.closest('dialog[open]'))) {
                         event.stopPropagation();
                         setOpen(false);
                     }
                 }}>
                {!privateScreen && <>
                <div className="sidebar-head">
                    <a className="brand" href="#/resumen" onClick={event => {
                        event.preventDefault();
                        setOpen(false);
                        view.value = 'resumen';
                    }}>
                        <span className="brand-mark"><svg className="icon"><use href="#i-file"/></svg></span>
                        <span className="brand-text">
              <span className="brand-name">Mis estudios</span>
              <span className="brand-tag">Archivo privado</span>
            </span>
                    </a>
                    <button className="icon-button sidebar-collapse" type="button"
                            aria-label={collapsed ? 'Expandir menú' : 'Contraer menú'}
                            aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
                        <svg className="icon" aria-hidden="true"><use href="#i-menu"/></svg>
                    </button>
                    <button ref={closeRef} className="icon-button sidebar-close" type="button" aria-label="Cerrar menú"
                            onClick={() => setOpen(false)}>
                        <svg className="icon">
                            <use href="#i-close"/>
                        </svg>
                    </button>
                </div>

                <nav className="sidebar-nav">
                    {groups.map((group) => (
                        <div className="nav-group" key={group.label}>
                            <details className="nav-section" open={collapsed ? true : undefined} ref={element => {
                                if (element && !element.dataset.initialized) {
                                    element.open = true;
                                    element.dataset.initialized = 'true';
                                }
                            }}>
                            <summary className="nav-label">{group.label}</summary>
                            {group.items.filter((item) => !item.action || showArchiveActions).map((item) => (
                                <button
                                    key={item.label}
                                    id={`nav-${item.view ?? item.action ?? item.label}`}
                                    className="nav-item"
                                    type="button"
                                    title={item.label}
                                    data-nav={item.label}
                                    aria-current={isActive(item) ? 'page' : undefined}
                                    onClick={() => navigate(item)}
                                >
                                    <svg className="icon">
                                        <use href={`#${item.icon}`}/>
                                    </svg>
                                    <span>{item.label}</span>
                                    {item.count ?
                                        <span className="nav-count" data-tone={item.tone}>{item.count}</span> : null}
                                </button>
                            ))}
                            </details>
                        </div>
                    ))}
                </nav>

                <div className="sidebar-foot">
                    <div hidden={!showArchiveActions}><FolderPickerDialog/></div>
                    <p className="privacy-note">
                        <svg className="icon">
                            <use href="#i-lock"/>
                        </svg>
                        <span>
                            {isLocalDemo.value
                                ? <><strong>Prueba local</strong>Los cambios quedan en esta sesión de prueba.</>
                                : <><strong>Solo vos</strong>Los archivos viven en tu Drive privado.</>}
                        </span>
                    </p>
                    <div className="sidebar-account">
                        <span className="avatar" aria-hidden="true"><svg className="icon"><use
                            href="#i-lock"/></svg></span>
                        <span className="account-text">
              <span className="account-name">{isLocalDemo.value ? 'Modo de prueba' : 'Cuenta privada'}</span>
              <span className="account-mail">{isLocalDemo.value ? 'Sin cuenta conectada' : 'Sesión verificada'}</span>
            </span>
                    </div>
                    <nav className="sidebar-legal" aria-label="Información legal">
                        <a href="./privacidad.html" target="_blank" rel="noopener noreferrer">Privacidad</a>
                        <span aria-hidden="true">·</span>
                        <a href="./terminos.html" target="_blank" rel="noopener noreferrer">Términos</a>
                    </nav>
                </div>
                </>}
            </div>

            <button className="sidebar-scrim" type="button" aria-label="Cerrar menú" data-open={open}
                    tabIndex={-1} aria-hidden="true" hidden={!isSignedIn || privateScreen} onClick={() => setOpen(false)}/>

            <div className="app-main" inert={open}>
                <header className="topbar">
                    <button ref={menuRef} id="menuBtn" className="icon-button topbar-menu" type="button"
                            aria-label="Abrir menú"
                            aria-expanded={open} aria-controls="sidebar" hidden={!isSignedIn || privateScreen}
                            onClick={() => setOpen(true)}>
                        <svg className="icon">
                            <use href="#i-menu"/>
                        </svg>
                    </button>

                    {!isSignedIn && (
                        <a className="brand topbar-brand" href="#main">
                            <span className="brand-mark"><svg className="icon"><use href="#i-file"/></svg></span>
                            <span className="brand-name">Mis estudios</span>
                        </a>
                    )}

                    {isSignedIn && !privateScreen && (
                        <nav className="crumbs" aria-label="Ruta de navegación">
                            <span>Archivo</span>
                            <svg className="icon">
                                <use href="#i-chevron-right"/>
                            </svg>
                            <span aria-current="page">{labels[view.value]}</span>
                        </nav>
                    )}

                    <div className="topbar-actions">
                        <span className="private" hidden={!isSignedIn || privateScreen}><svg className="icon"><use href="#i-lock"/></svg>
                            {isLocalDemo.value ? 'Modo local de prueba' : 'Cuenta privada verificada'}</span>
                        {showArchiveActions && onOpenSearch && !privateScreen && (
                            <div className="shell-search-group">
                            <button className="shell-search" id="open-command-palette" type="button"
                                    title="Buscar en el archivo (⌘K / Ctrl+K)" aria-label="Buscar en el archivo"
                                    onClick={onOpenSearch}>
                                <svg className="icon">
                                    <use href="#i-search"/>
                                </svg>
                                <span>Buscar</span>
                            </button>
                            <kbd aria-hidden="true">⌘ / Ctrl K</kbd>
                            </div>
                        )}
                        {showArchiveActions && !privateScreen && (
                            <>
                                <button className="icon-button optional" id="export-history" type="button"
                                        title="Exportar historia" aria-label="Exportar historia"
                                        onClick={() => setExporting(true)}>
                                    <svg className="icon">
                                        <use href="#i-download"/>
                                    </svg>
                                </button>
                                <button className="icon-button" id="recover-studies" type="button"
                                        title="Recuperar informe" aria-label="Recuperar informe"
                                        onClick={() => setRecoveringStudyId('recovery')}>
                                    <svg className="icon">
                                        <use href="#i-restore"/>
                                    </svg>
                                </button>
                            </>
                        )}
                        {showArchiveActions && (
                            <button className="icon-button" type="button" aria-pressed={privateScreen}
                                    aria-label="Ocultar contenido privado" title="Ocultar contenido privado"
                                    onClick={() => setPrivateScreen(!privateScreen)}>
                                <svg className="icon" aria-hidden="true"><use href="#i-lock"/></svg>
                            </button>
                        )}
                        {!privateScreen && <ThemeToggle/>}
                        <button className="button quiet topbar-signout" id="signout" type="button" hidden={!isSignedIn || privateScreen}
                                onClick={onSignOut}>Salir
                        </button>
                    </div>
                </header>

                <DriveSessionNotice signedIn={isSignedIn} onReconnect={onReconnect}/>
                {privateScreen && isSignedIn && <div className="privacy-screen" role="status">
                    <h2>Contenido privado oculto</h2>
                    <button className="button secondary" type="button" onClick={() => setPrivateScreen(false)}>
                        Mostrar contenido
                    </button>
                </div>}
                <div className="shell-content" hidden={privateScreen && isSignedIn}>{!privateScreen && children}</div>
                {isSignedIn && !privateScreen && <nav className="mobile-navigation" aria-label="Navegación móvil">
                    {mobileItems.slice(0, 2).map(mobileButton)}
                    <button className="mobile-add-study" type="button" onClick={onAddStudy}
                            disabled={!canAddStudy} aria-label="Nuevo estudio">
                        <svg className="icon" aria-hidden="true"><use href="#i-plus"/></svg>
                    </button>
                    {mobileItems.slice(2).map(mobileButton)}
                </nav>}
            </div>
            <PreferencesDialog open={preferencesOpen && isSignedIn && !privateScreen} onClose={() => {
                setPreferencesOpen(false);
                requestAnimationFrame(() => {
                    const trigger = window.innerWidth <= 1024 ? menuRef.current : document.getElementById('nav-preferences');
                    trigger?.focus();
                });
            }}/>
        </div>
    );
}
