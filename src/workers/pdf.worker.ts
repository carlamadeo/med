import {expose} from 'comlink';
import {analyzeInWorker, extractLabInWorker} from './pdf-engine';
import type {PdfWorkerApi} from './protocol';

expose({analyze: analyzeInWorker, extractLab: extractLabInWorker} satisfies PdfWorkerApi);
