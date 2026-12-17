import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { DriveStudyRepository } from '@data/drive-study-repository';
import { hasStudyAttachment } from '@domain/library';
import type { Biomarker, Study, StudyDraft } from '@domain/models';
import { normalize } from '@domain/utils';
import {
  DEFAULT_GEMINI_MODEL,
  extractBiomarkersWithGemini,
  proposeLabNormalizationWithGemini,
  type LabNormalizationEntry,
  type LabNormalizationMapping,
} from '@data/gemini-lab';
import { cleanBiomarkers } from '@domain/health-tracking';
import {
  canonicalLabUnit,
  cleanLabReference,
  formatLabIndicatorName,
} from '@domain/lab-normalization';
import { authorizeGoogle, createDriveSession, resolveGoogleAuthDir } from './google';
import { reprocessLabs } from './lab-reprocess';

const STUDY_FIELDS = 'id,name,description,version,modifiedTime,mimeType,trashed,appProperties';
const LAB_KEYWORDS =
  /\b(laboratorio|analisis|hemograma|bioquim\w*|glucemia|perfil\s+lipid\w*|tiroid\w*|orina)\b/;

export interface LabSyncOptions {
  authorize: boolean;
  reset: boolean;
  reprocess: boolean;
  confirmClear: boolean;
  studyId?: string;
  preview?: string;
  apply?: string;
  only?: number[];
  clearOnly: boolean;
  normalize: boolean;
  all: boolean;
  dryRun: boolean;
  limit?: number;
  delayMs: number;
  help: boolean;
}

export interface LabSyncDeps {
  listStudies: () => Promise<Study[]>;
  downloadAttachment: (study: Study) => Promise<File>;
  extractBiomarkers: (file: File, knownIndicators: readonly string[]) => Promise<Biomarker[]>;
  saveStudy: (study: Study, biomarkers: Biomarker[]) => Promise<Study>;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export interface LabNormalizeDeps {
  listStudies: () => Promise<Study[]>;
  proposeNormalization: (
    entries: readonly LabNormalizationEntry[]
  ) => Promise<LabNormalizationMapping[]>;
  saveStudy: (study: Study, biomarkers: Biomarker[]) => Promise<Study>;
  log?: (line: string) => void;
}

export interface LabNormalizeSummary {
  mappings: number;
  updated: number;
  failed: number;
}

export interface LabSyncSummary {
  cleared: number;
  clearFailed: number;
  processed: number;
  saved: number;
  empty: number;
  failed: number;
}

export function isLaboratoryStudy(study: Study): boolean {
  const text = normalize([study.title, ...study.types].join(' '));
  return LAB_KEYWORDS.test(text);
}

export function studyToBiomarkerDraft(study: Study, biomarkers: Biomarker[]): StudyDraft {
  return {
    id: study.id,
    driveFileId: study.driveFileId,
    revision: study.revision,
    title: study.title,
    date: study.date,
    types: study.types,
    doctor: study.doctor,
    specialty: study.specialty,
    portal: study.portal,
    viewer: study.viewer,
    reportName: study.reportName,
    printed: study.printed,
    operationId: study.operationId,
    intakeSourceId: study.intakeSourceId,
    sourceAppointmentId: study.sourceAppointmentId,
    sourceOrderId: study.sourceOrderId,
    biomarkers,
  };
}

export function parseCliOptions(argv: readonly string[]): LabSyncOptions {
  const options: LabSyncOptions = {
    authorize: false,
    reset: false,
    reprocess: false,
    confirmClear: false,
    clearOnly: false,
    normalize: false,
    all: false,
    dryRun: false,
    delayMs: 1_500,
    help: false,
  };
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const key = arg === '-h' ? '--help' : arg;
    if (seen.has(key)) throw new Error(`Opción repetida: ${arg}`);
    seen.add(key);
    const value = () => {
      const next = argv[++i];
      if (!next || next.startsWith('-')) throw new Error(`Falta un valor para ${arg}.`);
      return next;
    };
    if (arg === 'authorize') options.authorize = true;
    else if (arg === '--reset') {
      options.reset = true;
      options.reprocess = true;
    } else if (arg === '--reprocess') options.reprocess = true;
    else if (arg === '--clear-only') options.clearOnly = true;
    else if (arg === '--confirm-clear') options.confirmClear = true;
    else if (arg === '--normalize') options.normalize = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--study') options.studyId = value();
    else if (arg === '--preview') options.preview = value();
    else if (arg === '--apply') options.apply = value();
    else if (arg === '--only') {
      const raw = value();
      if (!/^\d+(,\d+)*$/.test(raw)) throw new Error('Usá --only con números separados por comas.');
      const nums = raw.split(',').map(Number);
      if (
        nums.some(n => !Number.isSafeInteger(n) || n <= 0) ||
        new Set(nums).size !== nums.length
      ) {
        throw new Error('Usá números positivos únicos para --only.');
      }
      options.only = nums;
    } else if (arg === '--limit' || arg === '--delay') {
      const raw = value();
      const n = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || (arg === '--limit' && n <= 0)) {
        throw new Error(`Valor inválido para ${arg}.`);
      }
      if (arg === '--limit') options.limit = n;
      else options.delayMs = n;
    } else throw new Error(`Opción desconocida: ${arg}. Ejecutá con --help.`);
  }
  const special =
    Number(options.authorize) +
    Number(options.reprocess) +
    Number(options.clearOnly) +
    Number(options.normalize) +
    Number(Boolean(options.preview)) +
    Number(Boolean(options.apply));
  if (special > 1 || (options.reset && seen.has('--reprocess')))
    throw new Error('Los modos son incompatibles.');
  if (options.apply && !options.only) throw new Error('--apply requiere --only.');
  if (options.only && !options.apply) throw new Error('--only requiere --apply.');
  if (options.studyId && !options.reprocess) throw new Error('--study requiere --reprocess.');
  if (options.confirmClear && !options.clearOnly)
    throw new Error('--confirm-clear requiere --clear-only.');
  if (options.clearOnly && !options.dryRun && !options.confirmClear)
    throw new Error('--clear-only requiere --confirm-clear para eliminar indicadores.');
  const selection = options.all || options.limit !== undefined || seen.has('--delay');
  if (
    selection &&
    (options.authorize ||
      options.clearOnly ||
      options.normalize ||
      options.preview ||
      options.apply)
  ) {
    throw new Error('--all, --limit y --delay solo se admiten al procesar estudios.');
  }
  if (options.studyId && (options.all || options.limit !== undefined))
    throw new Error('--study no se combina con --all ni --limit.');
  if (options.authorize && options.dryRun) throw new Error('authorize no admite --dry-run.');

  return options;
}

export async function syncLaboratoryBiomarkers(
  deps: LabSyncDeps,
  options: {
    reset?: boolean;
    reprocess?: boolean;
    clearOnly: boolean;
    confirmClear?: boolean;
    all: boolean;
    dryRun: boolean;
    limit?: number;
    delayMs: number;
  }
): Promise<LabSyncSummary> {
  const log = deps.log ?? console.log;
  const sleep = deps.sleep ?? (ms => delay(ms));
  const summary: LabSyncSummary = {
    cleared: 0,
    clearFailed: 0,
    processed: 0,
    saved: 0,
    empty: 0,
    failed: 0,
  };

  if (options.reset || options.reprocess)
    throw new Error('Usá reprocessLabs para generar un plan seguro.');
  if (options.clearOnly && !options.dryRun && !options.confirmClear)
    throw new Error('Se requiere confirmClear para eliminar indicadores.');
  const studies = await deps.listStudies();
  const byId = new Map(studies.map(study => [study.id, study]));

  if (options.clearOnly) {
    const withBiomarkers = studies
      .filter(study => (study.biomarkers?.length ?? 0) > 0 && study.driveFileId && study.revision)
      .sort((a, b) => b.date.localeCompare(a.date));
    log(
      `Fase 1 (limpieza): ${withBiomarkers.length} ${withBiomarkers.length === 1 ? 'estudio con biomarcadores' : 'estudios con biomarcadores'}.`
    );
    for (let index = 0; index < withBiomarkers.length; index++) {
      const study = withBiomarkers[index]!;
      const prefix = `[limpiar ${index + 1}/${withBiomarkers.length}] ${study.date} · ${study.title}`;
      if (options.dryRun) {
        log(`${prefix} → se eliminarían ${study.biomarkers!.length} indicadores (dry-run)`);
        summary.cleared++;
        continue;
      }
      try {
        const updated = await deps.saveStudy(study, []);
        byId.set(updated.id, updated);
        summary.cleared++;
        log(`${prefix} → biomarcadores eliminados`);
      } catch (error) {
        summary.clearFailed++;
        log(
          `${prefix} → ERROR al limpiar: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    if (options.clearOnly) return summary;
  }

  const candidates = [...byId.values()]
    .filter(
      study =>
        study.driveFileId &&
        study.revision &&
        hasStudyAttachment(study) &&
        (options.all || isLaboratoryStudy(study)) &&
        !study.biomarkers?.length
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const targets = options.limit ? candidates.slice(0, options.limit) : candidates;

  const knownIndicators = new Set<string>();
  for (const study of byId.values()) {
    for (const row of study.biomarkers ?? []) {
      if (row.indicator.trim()) knownIndicators.add(row.indicator.trim());
    }
  }

  log(
    `Fase 2 (Gemini): ${targets.length} ${targets.length === 1 ? 'estudio para procesar' : 'estudios para procesar'}${options.limit && candidates.length > targets.length ? ` (de ${candidates.length} disponibles)` : ''}.`
  );
  for (let index = 0; index < targets.length; index++) {
    const study = targets[index]!;
    const prefix = `[${index + 1}/${targets.length}] ${study.date} · ${study.title}`;
    if (options.dryRun) {
      log(`${prefix} → se enviaría a Gemini (dry-run)`);
      summary.processed++;
      continue;
    }
    summary.processed++;
    try {
      const file = await deps.downloadAttachment(study);
      const biomarkers = await deps.extractBiomarkers(file, [...knownIndicators]);
      if (!biomarkers.length) {
        summary.empty++;
        log(`${prefix} → sin indicadores numéricos detectados`);
      } else {
        await deps.saveStudy(study, biomarkers);
        for (const row of biomarkers) knownIndicators.add(row.indicator);
        summary.saved++;
        log(`${prefix} → ${biomarkers.length} indicadores guardados (pendientes de revisión)`);
      }
    } catch (error) {
      summary.failed++;
      log(`${prefix} → ERROR: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (options.delayMs > 0 && index + 1 < targets.length) {
      await sleep(options.delayMs);
    }
  }
  return summary;
}

function pairKey(indicator: string, unit: string): string {
  return JSON.stringify([indicator.trim(), unit.trim()]);
}

export async function normalizeLaboratoryBiomarkers(
  deps: LabNormalizeDeps,
  options: { dryRun: boolean; dirtyStudyIds?: ReadonlySet<string> }
): Promise<LabNormalizeSummary> {
  const log = deps.log ?? console.log;
  const studies = await deps.listStudies();
  const uniqueEntries = new Map<string, LabNormalizationEntry>();
  for (const study of studies) {
    for (const row of cleanBiomarkers(study.biomarkers)) {
      const key = pairKey(row.indicator, row.unit);
      if (!uniqueEntries.has(key))
        uniqueEntries.set(key, { indicator: row.indicator, unit: row.unit });
    }
  }
  if (!uniqueEntries.size) {
    log('No hay biomarcadores cargados para normalizar.');
    return { mappings: 0, updated: 0, failed: 0 };
  }

  log(
    `Consultando a Gemini por ${uniqueEntries.size} combinaciones únicas de (indicador, unidad)…`
  );
  const mappings = await deps.proposeNormalization([...uniqueEntries.values()]);
  const byPair = new Map<string, LabNormalizationMapping>();
  for (const mapping of mappings) {
    byPair.set(pairKey(mapping.fromIndicator, mapping.fromUnit), mapping);
  }

  if (mappings.length) {
    log(`Unificaciones propuestas por Gemini (${mappings.length}):`);
    for (const m of mappings) {
      log(`  "${m.fromIndicator}" [${m.fromUnit}] → "${m.toIndicator}" [${m.toUnit}]`);
    }
  } else {
    log('Gemini no propuso cambios adicionales; revisando normalización de unidades…');
  }

  let updated = 0;
  let failed = 0;
  for (const study of studies.sort((a, b) => b.date.localeCompare(a.date))) {
    if (!study.driveFileId || !study.revision || !study.biomarkers?.length) continue;
    let changed = options.dirtyStudyIds?.has(study.id) ?? false;
    const next: Biomarker[] = [];
    const seenInStudy = new Set<string>();
    for (const rawRow of study.biomarkers) {
      const [row] = cleanBiomarkers([rawRow]);
      if (!row) continue;
      const mapping = byPair.get(pairKey(row.indicator, row.unit));
      const targetIndicator = formatLabIndicatorName(mapping?.toIndicator ?? row.indicator);
      const targetUnit = mapping?.toUnit ?? canonicalLabUnit(row.unit, row.indicator);
      const targetReference = cleanLabReference(rawRow.reference);
      if (
        targetIndicator !== rawRow.indicator ||
        targetUnit !== rawRow.unit ||
        targetReference !== rawRow.reference
      ) {
        changed = true;
      }
      const dedupKey = JSON.stringify([targetIndicator, targetUnit, row.value]);
      if (seenInStudy.has(dedupKey)) {
        changed = true;
        continue;
      }
      seenInStudy.add(dedupKey);
      next.push({
        ...row,
        indicator: targetIndicator,
        unit: targetUnit,
        reference: targetReference,
        source: row.source ?? { indicator: row.indicator, unit: row.unit },
      });
    }
    if (!changed) continue;
    const prefix = `[normalizar] ${study.date} · ${study.title}`;
    if (options.dryRun) {
      log(`${prefix} → se actualizarían ${next.length} indicadores (dry-run)`);
      updated++;
      continue;
    }
    try {
      await deps.saveStudy(study, next);
      updated++;
      log(`${prefix} → actualizado`);
    } catch (error) {
      failed++;
      log(`${prefix} → ERROR: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { mappings: mappings.length, updated, failed };
}

const HELP_TEXT = [
  'Sincronización de biomarcadores con Gemini y Google Drive',
  '',
  'Uso: npm run labs:sync -- [opciones]',
  '  authorize                     Autoriza acceso a Drive',
  '  Sin opciones                  Procesa laboratorios sin indicadores',
  '  --reprocess                   Genera un plan de reprocesamiento seguro',
  '  --reset                       Alias de --reprocess',
  '  --reprocess --study ID        Genera un plan para un estudio',
  '  --preview ARCHIVO             Muestra un plan local sin conexión',
  '  --apply ARCHIVO --only 1,3    Aplica los elementos seleccionados del plan',
  '  --clear-only --confirm-clear  Elimina los indicadores de todos los estudios en Drive',
  '  --normalize                   Normaliza indicadores con Gemini',
  '',
  '  --all           Incluye estudios con adjunto de cualquier tipo',
  '  --limit N       Máximo de estudios a procesar',
  '  --delay MS      Pausa entre estudios (por defecto 1500)',
  '  --dry-run       Simula sin guardar cambios. Con --normalize consulta a Gemini.',
  '',
  'La extracción envía los adjuntos a Gemini. La normalización envía nombres y unidades.',
  '--preview lee el archivo local. --apply consulta Drive sin llamar a Gemini.',
  '',
  'GEMINI_API_KEY       Clave para extracción o normalización con Gemini',
  `GEMINI_MODEL         Modelo de Gemini (por defecto: ${DEFAULT_GEMINI_MODEL})`,
  'GOOGLE_AUTH_DIR      Carpeta de autorización de Google',
].join('\n');

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  if (options.help) {
    console.log(HELP_TEXT);
    return;
  }
  if (options.reset) console.warn('Aviso: --reset ahora genera un plan seguro. Usá --reprocess.');
  const directory = resolveGoogleAuthDir(
    process.env.GOOGLE_AUTH_DIR || process.env.TELEGRAM_STATE_DIR
  );
  if (options.authorize) {
    await authorizeGoogle(directory, false);
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  if (
    !options.preview &&
    !options.apply &&
    !options.clearOnly &&
    (!options.dryRun || options.normalize) &&
    !apiKey
  ) {
    throw new Error(
      'Configurá GEMINI_API_KEY en .env.labs o en tu entorno antes de procesar con Gemini.'
    );
  }

  let session: ReturnType<typeof createDriveSession> | undefined;
  const drive = async () => {
    session ??= createDriveSession(directory);
    return (await session).drive();
  };
  const dirtyStudyIds = new Set<string>();
  const listStudies = async (): Promise<Study[]> => {
    const client = await drive();
    const token = await client.getAccessToken();
    const files = await client.listFiles('estudio-v1', STUDY_FIELDS, token);
    const list: Study[] = [];
    for (const file of files) {
      try {
        const parsed = client.parseRecord(file);
        if (file.description) {
          try {
            const raw = JSON.parse(file.description) as {
              biomarkers?: Array<{ reference?: unknown }>;
            };
            if (
              Array.isArray(raw?.biomarkers) &&
              raw.biomarkers.some(
                row =>
                  typeof row?.reference === 'string' &&
                  cleanLabReference(row.reference) !== row.reference
              )
            ) {
              dirtyStudyIds.add(parsed.id);
            }
          } catch {
            // parseRecord already validated description; ignore secondary raw inspection errors.
          }
        }
        list.push(parsed);
      } catch {
        // Ignore malformed records so one broken entry does not block the batch.
      }
    }
    return list;
  };
  const saveStudy = async (study: Study, biomarkers: Biomarker[]): Promise<Study> => {
    if (!study.driveFileId || !study.revision || !study.id)
      throw new Error('El estudio ya no tiene una referencia válida para editar.');
    const client = await drive();
    return new DriveStudyRepository(client, false).save(studyToBiomarkerDraft(study, biomarkers));
  };

  const deps: LabSyncDeps = {
    listStudies,
    async downloadAttachment(study) {
      const client = await drive();
      return new DriveStudyRepository(client, false).getDocumentFile(study.driveFileId);
    },
    extractBiomarkers(file, knownIndicators) {
      return extractBiomarkersWithGemini(file, { apiKey, model, knownIndicators });
    },
    saveStudy,
  };

  if (options.reprocess || options.preview || options.apply) {
    const result = await reprocessLabs(deps, {
      all: options.all,
      limit: options.limit,
      delayMs: options.delayMs,
      dryRun: options.dryRun,
      studyId: options.studyId,
      apply: options.apply,
      only: options.only,
      preview: options.preview,
    });
    if (result.failed) process.exitCode = 1;
    return;
  }

  if (options.normalize) {
    const summary = await normalizeLaboratoryBiomarkers(
      {
        listStudies,
        proposeNormalization: entries =>
          proposeLabNormalizationWithGemini(entries, { apiKey, model }),
        saveStudy,
      },
      { dryRun: options.dryRun, dirtyStudyIds }
    );
    console.log('');
    console.log(
      `Resumen normalización: mapeos=${summary.mappings}, estudios_actualizados=${summary.updated}, errores=${summary.failed}`
    );
    if (summary.failed) process.exitCode = 1;
    return;
  }

  const summary = await syncLaboratoryBiomarkers(deps, options);

  console.log('');
  if (summary.failed || summary.clearFailed) process.exitCode = 1;
  console.log(
    `Resumen: limpiados=${summary.cleared} (errores=${summary.clearFailed}), ` +
      `procesados=${summary.processed}, guardados=${summary.saved}, sin_resultados=${summary.empty}, errores=${summary.failed}`
  );
}

const isEntrypoint =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href;
if (isEntrypoint) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
