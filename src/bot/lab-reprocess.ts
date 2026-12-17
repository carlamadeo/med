import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { hasStudyAttachment } from '@domain/library';
import type { Biomarker, Study } from '@domain/models';
import { compareLabs } from './lab-comparison';
import { isLaboratoryStudy, type LabSyncDeps } from './lab-sync';

interface Entry {
  id: string;
  driveFileId: string;
  revision: string;
  title: string;
  date: string;
  before: Biomarker[];
  extracted: Biomarker[];
  nextHash: string;
}

interface Plan {
  version: 1;
  entries: Entry[];
}

interface Envelope {
  plan: Plan;
  sha256: string;
}

interface Options {
  all: boolean;
  limit?: number;
  delayMs: number;
  dryRun: boolean;
  studyId?: string;
  apply?: string;
  only?: number[];
  preview?: string;
  directory?: string;
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function safe(value: string): string {
  return value.replace(/\p{Cc}/gu, ' ');
}

function digest(plan: Plan): string {
  return hash(plan);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validRows(value: unknown): value is Biomarker[] {
  return (
    Array.isArray(value) &&
    value.every(row => {
      if (
        !object(row) ||
        typeof row.indicator !== 'string' ||
        !row.indicator.trim() ||
        typeof row.unit !== 'string' ||
        typeof row.value !== 'number' ||
        !Number.isFinite(row.value) ||
        (row.reference !== undefined && typeof row.reference !== 'string')
      )
        return false;
      const source = row.source;
      return (
        source === undefined ||
        (object(source) &&
          typeof source.indicator === 'string' &&
          typeof source.unit === 'string' &&
          (source.page === undefined ||
            (Number.isInteger(source.page) && Number(source.page) > 0)) &&
          (source.pendingReview === undefined || typeof source.pendingReview === 'boolean'))
      );
    })
  );
}

async function readPlan(path: string): Promise<Plan> {
  const data: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (
    !object(data) ||
    !object(data.plan) ||
    data.plan.version !== 1 ||
    !Array.isArray(data.plan.entries) ||
    typeof data.sha256 !== 'string'
  ) {
    throw new Error('Plan de revisión inválido o versión desconocida.');
  }
  const ids = new Set<string>();
  for (const entry of data.plan.entries) {
    if (
      !object(entry) ||
      typeof entry.id !== 'string' ||
      !entry.id.trim() ||
      typeof entry.driveFileId !== 'string' ||
      !entry.driveFileId.trim() ||
      typeof entry.revision !== 'string' ||
      !entry.revision.trim() ||
      typeof entry.title !== 'string' ||
      typeof entry.date !== 'string' ||
      !validRows(entry.before) ||
      !validRows(entry.extracted) ||
      !entry.extracted.length ||
      typeof entry.nextHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.nextHash) ||
      ids.has(entry.id)
    ) {
      throw new Error('El plan contiene estudios inválidos o repetidos.');
    }
    if (hash(compareLabs(entry.before, entry.extracted).next) !== entry.nextHash) {
      throw new Error('La comparación cambió desde que se creó el plan. Generá uno nuevo.');
    }
    ids.add(entry.id);
  }
  const plan = data.plan as unknown as Plan;
  if (digest(plan) !== data.sha256) throw new Error('La huella del plan no coincide.');
  return plan;
}

function showPlan(plan: Plan, log: (line: string) => void): void {
  plan.entries.forEach((entry, index) => {
    const comparison = compareLabs(entry.before, entry.extracted);
    log(`[${index + 1}] ${safe(entry.date)} · ${safe(entry.title)} · ${safe(entry.id)}`);
    for (const line of comparison.lines) log(`  ${safe(line)}`);
    if (!comparison.changed) log('  Sin cambios.');
  });
}

function eligible(study: Study, options: Options): boolean {
  return Boolean(
    study.id &&
    study.driveFileId &&
    study.revision &&
    hasStudyAttachment(study) &&
    (options.all || isLaboratoryStudy(study)) &&
    (!options.studyId || study.id === options.studyId)
  );
}

export async function reprocessLabs(
  deps: LabSyncDeps,
  options: Options
): Promise<{ failed: number; saved: number }> {
  const log = deps.log ?? console.log;
  if (options.apply && options.preview) throw new Error('Elegí --apply o --preview.');
  if (options.only && !options.apply) throw new Error('--only requiere --apply.');
  if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1)) {
    throw new Error('El límite debe ser un entero positivo.');
  }
  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) throw new Error('Demora inválida.');

  if (options.preview) {
    showPlan(await readPlan(options.preview), log);
    return { failed: 0, saved: 0 };
  }

  if (options.apply) {
    const plan = await readPlan(options.apply);
    const only = options.only;
    if (
      !only?.length ||
      new Set(only).size !== only.length ||
      only.some(n => !Number.isInteger(n) || n < 1 || n > plan.entries.length)
    ) {
      throw new Error('Indicá números de estudio válidos y únicos con --only.');
    }
    const studies = await deps.listStudies();
    const byId = new Map<string, Study>();
    const duplicateIds = new Set<string>();
    for (const study of studies) {
      if (byId.has(study.id)) duplicateIds.add(study.id);
      byId.set(study.id, study);
    }
    let failed = 0;
    let saved = 0;
    for (const number of only) {
      const entry = plan.entries[number - 1]!;
      const study = byId.get(entry.id);
      if (
        !study ||
        duplicateIds.has(entry.id) ||
        study.driveFileId !== entry.driveFileId ||
        study.revision !== entry.revision ||
        !hasStudyAttachment(study) ||
        !isDeepStrictEqual(JSON.parse(JSON.stringify(study.biomarkers ?? [])), entry.before)
      ) {
        failed++;
        log(`[${number}] El estudio cambió o no existe. Generá otro plan.`);
        continue;
      }
      try {
        const comparison = compareLabs(entry.before, entry.extracted);
        if (!comparison.changed || !comparison.next.length) {
          log(`[${number}] Sin cambios para guardar.`);
          continue;
        }
        if (!options.dryRun) await deps.saveStudy(study, comparison.next);
        if (!options.dryRun) saved++;
        log(`[${number}] ${options.dryRun ? 'Se guardaría' : 'Guardado'}.`);
      } catch {
        failed++;
        log(
          `[${number}] Error al guardar. El estado puede ser incierto. Revisá el estudio antes de reintentar.`
        );
      }
    }
    log(
      `Resumen de aplicación · seleccionados=${only.length}, guardados=${saved}, errores=${failed}.`
    );
    return { failed, saved };
  }

  const studies = await deps.listStudies();
  const candidates = studies
    .filter(study => eligible(study, options))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const targets = options.limit ? candidates.slice(0, options.limit) : candidates;
  log(`Laboratorios para reprocesar: ${targets.length}.`);
  if (options.dryRun) {
    targets.forEach(study =>
      log(`[${safe(study.id)}] ${safe(study.date)} · ${safe(study.title)} (dry-run)`)
    );
    return { failed: 0, saved: 0 };
  }
  const known = [
    ...new Set(
      studies
        .flatMap(study => (study.biomarkers ?? []).map(row => row.indicator.trim()))
        .filter(Boolean)
    ),
  ];
  const plan: Plan = { version: 1, entries: [] };
  const ids = new Set<string>();
  let failed = 0;
  for (let index = 0; index < targets.length; index++) {
    const study = targets[index]!;
    try {
      if (ids.has(study.id)) throw new Error('Identificador de estudio repetido.');
      ids.add(study.id);
      const file = await deps.downloadAttachment(study);
      const extracted = await deps.extractBiomarkers(file, known);
      if (!validRows(extracted)) throw new Error('Biomarcadores extraídos inválidos.');
      if (!extracted.length) {
        log(`[${safe(study.id)}] Sin resultados. Se conservan los datos existentes.`);
      } else {
        plan.entries.push({
          id: study.id,
          driveFileId: study.driveFileId,
          revision: study.revision,
          title: study.title,
          date: study.date,
          before: study.biomarkers ?? [],
          extracted,
          nextHash: hash(compareLabs(study.biomarkers ?? [], extracted).next),
        });
      }
    } catch {
      failed++;
      log(`[${safe(study.id)}] ERROR al preparar el estudio.`);
    }
    if (options.delayMs && index + 1 < targets.length) {
      await (deps.sleep ?? (ms => delay(ms)))(options.delayMs);
    }
  }
  // Serialize first so the checksum covers exactly the values stored on disk.
  const persisted = JSON.parse(JSON.stringify(plan)) as Plan;
  const directory = resolve(options.directory ?? '.data/labs-review');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const path = join(directory, `labs-review-${randomUUID()}.json`);
  const envelope: Envelope = { plan: persisted, sha256: digest(persisted) };
  await writeFile(path, JSON.stringify(envelope, null, 2), { flag: 'wx', mode: 0o600 });
  const displayPath = relative(process.cwd(), path);
  log(`Plan: ${safe(displayPath)}`);
  showPlan(persisted, log);
  const quoted = "'" + displayPath.replace(/'/g, "'\\''") + "'";
  if (persisted.entries.length) {
    log(
      `Para aplicar, reemplazá N por los números aprobados: npm run labs:sync -- --apply ${quoted} --only N`
    );
  }
  return { failed, saved: 0 };
}
