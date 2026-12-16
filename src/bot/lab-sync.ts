import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {DriveStudyRepository} from '@data/drive-study-repository';
import {hasStudyAttachment} from '@domain/library';
import type {Biomarker, Study, StudyDraft} from '@domain/models';
import {normalize} from '@domain/utils';
import {DEFAULT_GEMINI_MODEL, extractBiomarkersWithGemini} from '@data/gemini-lab';
import {authorizeGoogle, createDriveSession, resolveGoogleAuthDir} from './google';

const STUDY_FIELDS = 'id,name,description,version,modifiedTime,mimeType,trashed,appProperties';
const LAB_KEYWORDS = /\b(laboratorio|analisis|hemograma|bioquim\w*|glucemia|perfil\s+lipid\w*|tiroid\w*|orina)\b/;

export interface LabSyncOptions {
    authorize: boolean;
    reset: boolean;
    clearOnly: boolean;
    all: boolean;
    dryRun: boolean;
    limit?: number;
    delayMs: number;
    help: boolean;
}

export interface LabSyncDeps {
    listStudies: () => Promise<Study[]>;
    downloadAttachment: (study: Study) => Promise<File>;
    extractBiomarkers: (file: File) => Promise<Biomarker[]>;
    saveStudy: (study: Study, biomarkers: Biomarker[]) => Promise<Study>;
    sleep?: (ms: number) => Promise<void>;
    log?: (line: string) => void;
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
    options: Omit<LabSyncOptions, 'authorize' | 'help'>,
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
            const biomarkers = await deps.extractBiomarkers(file);
            if (!biomarkers.length) {
                summary.empty++;
                log(`${prefix} → sin indicadores numéricos detectados`);
            } else {
                await deps.saveStudy(study, biomarkers);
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

const HELP_TEXT = [
    'Sincronización masiva de biomarcadores con Gemini y Google Drive',
    '',
    'Uso:',
    '  npm run labs:sync -- authorize               Autoriza acceso a tu carpeta de Mis estudios en Drive',
    '  npm run labs:sync -- --reset --dry-run       Previsualiza limpieza y estudios a procesar sin modificar Drive',
    '  npm run labs:sync -- --reset                 Primero elimina todos los biomarcadores existentes y luego procesa con Gemini',
    '  npm run labs:sync -- --clear-only            Solo elimina todos los biomarcadores existentes en Drive',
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
    if (!options.clearOnly && !options.dryRun && !apiKey) {
        throw new Error('Configurá GEMINI_API_KEY en .env.labs o en tu entorno antes de procesar con Gemini.');
    }

    const {drive} = await createDriveSession(directory);
    const summary = await syncLaboratoryBiomarkers({
        async listStudies() {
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
        },
        async downloadAttachment(study) {
            const client = await drive();
            return new DriveStudyRepository(client, false).getDocumentFile(study.driveFileId);
        },
        extractBiomarkers(file) {
            return extractBiomarkersWithGemini(file, {apiKey, model});
        },
        async saveStudy(study, biomarkers) {
            const client = await drive();
            return new DriveStudyRepository(client, false).save(studyToBiomarkerDraft(study, biomarkers));
        },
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
