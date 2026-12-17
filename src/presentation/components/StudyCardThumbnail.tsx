import { useState } from 'preact/hooks';
import type { Study } from '@domain/models';
import { VerifiedStudyPreview } from './VerifiedStudyPreview';

export function StudyCardThumbnail({ study }: { study: Study }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="study-thumbnail">
      <button
        type="button"
        className="button quiet button-sm"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
      >
        {visible ? 'Ocultar miniatura' : 'Ver miniatura'}
      </button>
      {visible && <VerifiedStudyPreview study={study} thumbnail />}
    </div>
  );
}
