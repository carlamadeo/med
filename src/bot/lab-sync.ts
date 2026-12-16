import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {DriveStudyRepository} from '@data/drive-study-repository';
import {hasStudyAttachment} from '@domain/library';
import type {Biomarker, Study, StudyDraft} from '@domain/models';
import {normalize} from '@domain/utils';
import {
    DEFAULT_GEMINI_MODEL,
    extractBiomarkersWithGemini,
    proposeLabNormalizationWithGemini,
    type LabNormalizationEntry,
    type LabNormalizationMapping,
} from '@data/gemini-lab';
import {cleanBiomarkers} from '@domain/health-tracking';
import {canonicalLabUnit, cleanLabReference, formatLabIndicatorName} from '@domain/lab-normalization';
import {authorizeGoogle, createDriveSession, resolveGoogleAuthDir} from './google';

const STUDY_FIELDS = 'id,name,description,version,modifiedTime,mimeType,trashed,appProperties';
const LAB_KEYWORDS = /\b(laboratorio|analisis|hemograma|bioquim\w*|glucemia|perfil\s+lipid\w*|tiroid\w*|orina)\b/;

export interface LabSyncOptions {
    authorize: boolean;
    reset: boolean;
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
    proposeNormalization: (entries: readonly LabNormalizationEntry[]) => Promise<LabNormalizationMapping[]>;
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
        clearOnly: false,
        normalize: false,
        all: false,
        dryRun: false,
        delayMs: 1_500,
        help: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (arg === 'authorize') options.authorize = true;
        else if (arg === '--reset') options.reset = true;
        else if (arg === '--clear-only') options.clearOnly = true;
        else if (arg === '--normalize') options.normalize = true;
        else if (arg === '--all') options.all = true;
        else if (arg === '--dry-run') options.dryRun = true;
        else if (arg === '--help' || arg === '-h') options.help = true;
        else if (arg === '--limit') {
            const value = Number(argv[++i]);
            if (!Number.isInteger(value) || value <= 0) throw new Error('Usá --limit con un número entero mayor a 0.');
            options.limit = value;
        } else if (arg === '--delay') {
            const value = Number(argv[++i]);
            if (!Number.isFinite(value) || value < 0) throw new Error('Usá --delay con milisegundos >= 0.');
            options.delayMs = value;
        } else {
            throw new Error(`Opción desconocida: ${arg}. Ejecutá con --help para ver las opciones.`);
        }
    }
    return options;
}

export async function syncLaboratoryBiomarkers(
    deps: LabSyncDeps,
    options: Omit<LabSyncOptions, 'authorize' | 'help' | 'normalize'>,
): Promise<LabSyncSummary> {
    const log = deps.log ?? console.log;
    const sleep = deps.sleep ?? (ms => delay(ms));
    const summary: LabSyncSummary = {cleared: 0, clearFailed: 0, processed: 0, saved: 0, empty: 0, failed: 0};

    const studies = await deps.listStudies();
    const byId = new Map(studies.map(study => [study.id, study]));

    if (options.reset || options.clearOnly) {
        const withBiomarkers = studies
            .filter(study => (study.biomarkers?.length ?? 0) > 0 && study.driveFileId && study.revision)
            .sort((a, b) => b.date.localeCompare(a.date));
        log(`Fase 1 (limpieza): ${withBiomarkers.length} ${withBiomarkers.length === 1 ? 'estudio con biomarcadores' : 'estudios con biomarcadores'}.`);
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
                log(`${prefix} → ERROR al limpiar: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        if (options.clearOnly) return summary;
    }

    const candidates = [...byId.values()]
        .filter(study =>
            study.driveFileId &&
            study.revision &&
            hasStudyAttachment(study) &&
            (options.all || isLaboratoryStudy(study)) &&
            !(study.biomarkers?.length),
        )
        .sort((a, b) => b.date.localeCompare(a.date));
    const targets = options.limit ? candidates.slice(0, options.limit) : candidates;

    const knownIndicators = new Set<string>();
    for (const study of byId.values()) {
        for (const row of study.biomarkers ?? []) {
            if (row.indicator.trim()) knownIndicators.add(row.indicator.trim());
        }
    }

    log(`Fase 2 (Gemini): ${targets.length} ${targets.length === 1 ? 'estudio para procesar' : 'estudios para procesar'}${options.limit && candidates.length > targets.length ? ` (de ${candidates.length} disponibles)` : ''}.`);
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
    options: {dryRun: boolean},
): Promise<LabNormalizeSummary> {
    const log = deps.log ?? console.log;
    const studies = await deps.listStudies();
    const uniqueEntries = new Map<string, LabNormalizationEntry>();
    for (const study of studies) {
        for (const row of cleanBiomarkers(study.biomarkers)) {
            const key = pairKey(row.indicator, row.unit);
            if (!uniqueEntries.has(key)) uniqueEntries.set(key, {indicator: row.indicator, unit: row.unit});
        }
    }
    if (!uniqueEntries.size) {
        log('No hay biomarcadores cargados para normalizar.');
        return {mappings: 0, updated: 0, failed: 0};
    }

    log(`Consultando a Gemini por ${uniqueEntries.size} combinaciones únicas de (indicador, unidad)…`);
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
        if (!study.driveFileId || !study.revision || !(study.biomarkers?.length)) continue;
        let changed = false;
        const next: Biomarker[] = [];
        const seenInStudy = new Set<string>();
        for (const rawRow of study.biomarkers) {
            const [row] = cleanBiomarkers([rawRow]);
            if (!row) continue;
            const mapping = byPair.get(pairKey(row.indicator, row.unit));
            const targetIndicator = formatLabIndicatorName(mapping?.toIndicator ?? row.indicator);
            const targetUnit = mapping?.toUnit ?? canonicalLabUnit(row.unit);
            const targetReference = cleanLabReference(rawRow.reference);
            if (targetIndicator !== rawRow.indicator || targetUnit !== rawRow.unit || targetReference !== rawRow.reference) {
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
                source: row.source ?? {indicator: row.indicator, unit: row.unit},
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
    return {mappings: mappings.length, updated, failed};
}

const HELP_TEXT = [
    'Sincronización masiva de biomarcadores con Gemini y Google Drive',
    '',
    'Uso:',
    '  npm run labs:sync -- authorize               Autoriza acceso a tu carpeta de Mis estudios en Drive',
    '  npm run labs:sync -- --reset --dry-run       Previsualiza limpieza y estudios a procesar sin modificar Drive',
    '  npm run labs:sync -- --reset                 Primero elimina todos los biomarcadores existentes y luego procesa con Gemini',
    '  npm run labs:sync -- --clear-only            Solo elimina todos los biomarcadores existentes en Drive',
    '  npm run labs:sync -- --normalize --dry-run   Pide a Gemini unificar nombres/unidades equivalentes y muestra los cambios',
    '  npm run labs:sync -- --normalize             Unifica nombres/unidades equivalentes en 1 sola llamada a Gemini y guarda en Drive',
    '  npm run labs:sync                            Procesa solo los laboratorios que todavía no tienen biomarcadores',
    '',
    'Opciones:',
    '  --all           Incluye todos los estudios con adjunto (no solo los de laboratorio/análisis)',
    '  --limit <N>     Procesa como máximo N estudios en la fase de Gemini',
    '  --delay <ms>    Pausa entre llamadas a Gemini en milisegundos (por defecto: 1500)',
    '  --dry-run       Simula sin escribir en Drive ni llamar a Gemini',
    '',
    'Variables de entorno (.env.labs o entorno local):',
    '  GEMINI_API_KEY       Clave de Google AI Studio (requerida salvo --clear-only / --dry-run / authorize)',
    `  GEMINI_MODEL         Modelo de Gemini (por defecto: ${DEFAULT_GEMINI_MODEL})`,
    '  GOOGLE_AUTH_DIR      Carpeta compartida con google-client.json y google-authorization.json (por defecto: .data/google)',
].join('\n');

async function main() {
    const options = parseCliOptions(process.argv.slice(2));
    if (options.help) {
        console.log(HELP_TEXT);
        return;
    }
    const directory = resolveGoogleAuthDir(process.env.GOOGLE_AUTH_DIR || process.env.TELEGRAM_STATE_DIR);
    if (options.authorize) {
        await authorizeGoogle(directory, false);
        return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
    const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
    if (!options.clearOnly && (!options.dryRun || options.normalize) && !apiKey) {
        throw new Error('Configurá GEMINI_API_KEY en .env.labs o en tu entorno antes de procesar con Gemini.');
    }

    const {drive} = await createDriveSession(directory);
    const listStudies = async (): Promise<Study[]> => {
        const client = await drive();
        const token = await client.getAccessToken();
        const files = await client.listFiles('estudio-v1', STUDY_FIELDS, token);
        const list: Study[] = [];
        for (const file of files) {
            try {
                list.push(client.parseRecord(file));
            } catch {
                // Ignore malformed records so one broken entry does not block the batch.
            }
        }
        return list;
    };
    const saveStudy = async (study: Study, biomarkers: Biomarker[]): Promise<Study> => {
        const client = await drive();
        return new DriveStudyRepository(client, false).save(studyToBiomarkerDraft(study, biomarkers));
    };

    if (options.normalize) {
        const summary = await normalizeLaboratoryBiomarkers({
            listStudies,
            proposeNormalization: entries => proposeLabNormalizationWithGemini(entries, {apiKey, model}),
            saveStudy,
        }, {dryRun: options.dryRun});
        console.log('');
        console.log(`Resumen normalización: mapeos=${summary.mappings}, estudios_actualizados=${summary.updated}, errores=${summary.failed}`);
        return;
    }

    const summary = await syncLaboratoryBiomarkers({
        listStudies,
        async downloadAttachment(study) {
            const client = await drive();
            return new DriveStudyRepository(client, false).getDocumentFile(study.driveFileId);
        },
        extractBiomarkers(file, knownIndicators) {
            return extractBiomarkersWithGemini(file, {apiKey, model, knownIndicators});
        },
        saveStudy,
    }, options);

    console.log('');
    console.log(
        `Resumen: limpiados=${summary.cleared} (errores=${summary.clearFailed}), ` +
        `procesados=${summary.processed}, guardados=${summary.saved}, sin_resultados=${summary.empty}, errores=${summary.failed}`,
    );
}

const isEntrypoint = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href;
if (isEntrypoint) {
    main().catch(error => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}
