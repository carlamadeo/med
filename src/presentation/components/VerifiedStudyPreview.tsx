import { useEffect, useState } from 'preact/hooks';
import { driveAuth } from '@data';
import { readVerifiedStudyAttachment } from '@data/verified-study-attachment';
import type { Study } from '@domain/models';
import { DocumentPreviewPane } from './DocumentPreviewPane';

export function VerifiedStudyPreview({
  study,
  thumbnail = false,
}: {
  study: Study;
  thumbnail?: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    setFile(null);
    setImageUrl('');
    setError('');
    const unsubscribe = driveAuth.onAuthChange(signedIn => {
      if (!signedIn) {
        controller.abort();
        setFile(null);
        setImageUrl('');
        if (url) URL.revokeObjectURL(url);
        setError('La sesión terminó.');
      }
    });
    async function load() {
      if (!navigator.onLine) {
        setError('Conectate a internet para ver el informe.');
        return;
      }
      try {
        const token = await driveAuth.getAccessToken();
        controller.signal.throwIfAborted();
        const verified = await readVerifiedStudyAttachment(study, token, controller.signal);
        if (controller.signal.aborted || (await driveAuth.getAccessToken()) !== token) return;
        if (thumbnail && verified.type.startsWith('image/')) {
          url = URL.createObjectURL(verified);
          setImageUrl(url);
        } else setFile(verified);
      } catch {
        if (!controller.signal.aborted)
          setError(
            'No se pudo verificar el informe. Actualizá la biblioteca o revisá la conexión.'
          );
      }
    }
    void load();
    return () => {
      controller.abort();
      unsubscribe();
      if (url) URL.revokeObjectURL(url);
    };
  }, [study, thumbnail, attempt]);

  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button
          type="button"
          className="button secondary button-sm"
          onClick={() => setAttempt(value => value + 1)}
        >
          Reintentar
        </button>
      </div>
    );
  if (imageUrl)
    return (
      <img className="study-local-thumbnail" src={imageUrl} alt={`Miniatura de ${study.title}`} />
    );
  if (file) return <DocumentPreviewPane file={file} title={study.title} />;
  return <p role="status">Cargando informe…</p>;
}
