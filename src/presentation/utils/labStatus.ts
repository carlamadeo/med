import type { LabReferenceAssessmentState } from '@domain/lab-normalization';

export type LabStatusTone = 'success' | 'warning' | 'danger';

export interface LabStatusDisplay {
  label: string;
  tone: LabStatusTone;
}

export function labStatusDisplay(state: LabReferenceAssessmentState): LabStatusDisplay | null {
  switch (state) {
    case 'within':
      return { label: 'En rango', tone: 'success' };
    case 'near-low':
    case 'near-high':
      return { label: 'Al límite', tone: 'warning' };
    case 'low':
      return { label: '↓ Bajo', tone: 'danger' };
    case 'high':
      return { label: '↑ Alto', tone: 'danger' };
    case 'unknown':
      return null;
  }
}
