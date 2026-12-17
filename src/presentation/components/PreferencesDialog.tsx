import { useEffect, useRef, useState } from 'preact/hooks';
import { driveAuth } from '@data';
import { isAppointmentTimeZone } from '@domain/appointments';
import { isLocalDemo } from '../state/store';
import {
  INITIAL_VIEW_OPTIONS,
  PAGE_SIZE_OPTIONS,
  preferences,
  setPreferences,
  type Preferences,
} from '../state/preferencesStore';
import '../styles/preferences.css';
import { useFocusTrap, useModalDialog } from '../utils/focusTrap';

const TIME_ZONES = [
  'America/Argentina/Buenos_Aires',
  'UTC',
  ...(Intl.supportedValuesOf?.('timeZone') ?? []),
];

export function DriveSessionNotice({
  signedIn,
  onReconnect,
}: {
  signedIn: boolean;
  onReconnect: () => void;
}) {
  const demo = isLocalDemo.value;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!signedIn || demo) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [signedIn, demo]);

  if (!signedIn || demo) return null;
  const expiresAt = driveAuth.sessionExpiresAt();
  if (expiresAt === null || expiresAt - now > 5 * 60_000) return null;
  const minutes = Math.ceil((expiresAt - now) / 60_000);
  return (
    <p className="offline-notice drive-session-notice" role="status">
      {minutes <= 0 ? (
        <>
          La sesión de Google Drive venció.{' '}
          <button
            type="button"
            className="text-button drive-session-reconnect"
            onClick={onReconnect}
          >
            Volvé a conectar
          </button>{' '}
          tu cuenta para seguir guardando.
        </>
      ) : minutes === 1 ? (
        'La sesión de Google Drive vence en menos de un minuto.'
      ) : (
        `La sesión de Google Drive vence en unos ${minutes} minutos.`
      )}
    </p>
  );
}

interface PreferencesDialogProps {
  open: boolean;
  onClose: () => void;
}

export function PreferencesDialog({ open, onClose }: PreferencesDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const settings = preferences.value;
  const [error, setError] = useState('');
  useFocusTrap(dialog, open);
  useModalDialog(dialog, open);

  function close() {
    setError('');
    onClose();
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const timeZone = String(data.get('timeZone') ?? '').trim();
    if (!isAppointmentTimeZone(timeZone)) {
      setError('Ingresá una zona horaria válida, como America/Argentina/Buenos_Aires.');
      return;
    }
    setPreferences({
      theme: data.get('theme') as Preferences['theme'],
      initialView: data.get('initialView') as Preferences['initialView'],
      pageSize: Number(data.get('pageSize')),
      timeZone,
      consultationMode: data.has('consultationMode'),
      geminiApiKey: String(data.get('geminiApiKey') ?? '').trim(),
    });
    close();
  }

  const account = open && !isLocalDemo.value ? driveAuth.cachedAccountId() : null;
  return (
    <dialog
      ref={dialog}
      className="dialog preferences-dialog"
      aria-labelledby="preferences-title"
      onCancel={event => {
        event.preventDefault();
        close();
      }}
    >
      {open && (
        <form onSubmit={submit}>
          <div className="dialog-heading">
            <h2 id="preferences-title">Preferencias</h2>
            <button className="icon-button" type="button" aria-label="Cerrar" onClick={close}>
              <svg className="icon" aria-hidden="true">
                <use href="#i-close" />
              </svg>
            </button>
          </div>
          <div className="preferences-fields">
            <h3 className="preferences-section-title">Apariencia y navegación</h3>
            <label className="field">
              <span>Tema</span>
              <span className="select-control">
                <select name="theme" defaultValue={settings.theme}>
                  <option value="system">Automático</option>
                  <option value="light">Claro</option>
                  <option value="dark">Oscuro</option>
                </select>
                <svg className="icon" aria-hidden="true">
                  <use href="#i-chevron-down" />
                </svg>
              </span>
            </label>
            <label className="field">
              <span>Vista inicial</span>
              <span className="select-control">
                <select name="initialView" defaultValue={settings.initialView}>
                  {INITIAL_VIEW_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <svg className="icon" aria-hidden="true">
                  <use href="#i-chevron-down" />
                </svg>
              </span>
            </label>
            <label className="field">
              <span>Estudios por página</span>
              <span className="select-control">
                <select name="pageSize" defaultValue={settings.pageSize}>
                  {PAGE_SIZE_OPTIONS.map(size => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
                <svg className="icon" aria-hidden="true">
                  <use href="#i-chevron-down" />
                </svg>
              </span>
            </label>
            <h3 className="preferences-section-title">Turnos e integraciones</h3>
            <label className="field">
              <span>Zona horaria de los nuevos turnos</span>
              <input
                type="text"
                name="timeZone"
                list="preferences-time-zones"
                required
                spellcheck={false}
                defaultValue={settings.timeZone}
              />
              <datalist id="preferences-time-zones">
                {[...new Set(TIME_ZONES)].map(zone => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span>Clave API de Gemini (opcional)</span>
              <input
                type="password"
                name="geminiApiKey"
                autoComplete="off"
                spellcheck={false}
                placeholder="AIza…"
                defaultValue={settings.geminiApiKey}
              />
              <small className="hint">
                Se guarda solo en este navegador. Si está configurada y hay conexión, se usa para
                leer resultados de laboratorio y para identificar con IA de qué tratan las órdenes y
                recetas.
              </small>
            </label>
            <h3 className="preferences-section-title">Privacidad</h3>
            <label className="checkbox preferences-private-toggle">
              <input
                type="checkbox"
                name="consultationMode"
                defaultChecked={settings.consultationMode}
              />
              <span>
                Modo consultorio <small>Oculta importes y notas privadas en pantalla.</small>
              </span>
            </label>
          </div>
          {account && (
            <p className="hint">
              ID de la cuenta de Drive <bdi>{account}</bdi>
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="button secondary" onClick={close}>
              Cancelar
            </button>
            <button type="submit" className="button primary">
              Guardar preferencias
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
