import type {ExtractedFields} from '@domain/extract';
import type {LabSuggestion} from '@domain/lab-extraction';

export interface AnalysisProgress {
    stage: 'text' | 'ocr';
    page: number;
    total: number;
    progress: number;
}

export interface PdfWorkerApi {
    analyze(file: File, vendorBase: string, onProgress: (event: AnalysisProgress) => void, institutions?: readonly string[]): Promise<ExtractedFields>;
    extractLab(file: File, vendorBase: string, onPage: (page: number, total: number) => void, includeOcr?: boolean): Promise<LabSuggestion[]>;
}
