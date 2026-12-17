import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Biomarker, Study } from '@domain/models';
import type { LabSyncDeps } from '../src/bot/lab-sync';
import { reprocessLabs } from '../src/bot/lab-reprocess';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function directory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lab-reprocess-test-'));
  directories.push(dir);
  return dir;
}

const row: Biomarker = {
  indicator: 'Glucemia',
  value: 90,
  unit: 'mg/dL',
  source: { indicator: 'Glucemia', unit: 'mg/dL', pendingReview: true },
};
function study(id: string): Study {
  return {
    id,
    title: 'Laboratorio',
    date: '2025-01-01',
    types: ['Laboratorio'],
    doctor: '',
    portal: '',
    viewer: '',
    reportName: '',
    hasPdf: true,
    driveFileId: 'file-' + id,
    driveModifiedTime: '',
    revision: '1',
    biomarkers: [row],
  };
}
function dependencies(studies: Study[]): LabSyncDeps {
  return {
    listStudies: vi.fn(async () => studies),
    downloadAttachment: vi.fn(async () => new File(['synthetic'], 'lab.pdf')),
    extractBiomarkers: vi.fn(async () => [{ ...row, value: 95 }]),
    saveStudy: vi.fn(async (s, biomarkers) => ({ ...s, biomarkers })),
    log: vi.fn(),
    sleep: vi.fn(async () => {}),
  };
}
const base = { all: false, dryRun: false, delayMs: 0 };

async function planPath(dir: string): Promise<string> {
  return join(dir, (await readdir(dir))[0]!);
}

describe('reprocesamiento de laboratorios', () => {
  it('simula selección por ID sin descargar ni escribir', async () => {
    const dir = await directory();
    const deps = dependencies([study('a'), study('b'), { ...study('c'), hasPdf: false }]);
    expect(
      await reprocessLabs(deps, { ...base, directory: dir, studyId: 'b', dryRun: true })
    ).toEqual({ failed: 0, saved: 0 });
    expect(deps.downloadAttachment).not.toHaveBeenCalled();
    expect(deps.extractBiomarkers).not.toHaveBeenCalled();
    expect(deps.saveStudy).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
  });

  it('conserva planes privados, permite vista previa offline y aplica solo selección explícita', async () => {
    const dir = await directory();
    const deps = dependencies([study('a'), study('b')]);
    await reprocessLabs(deps, { ...base, directory: dir });
    const path = await planPath(dir);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    await reprocessLabs(deps, { ...base, directory: dir });
    expect(await readdir(dir)).toHaveLength(2);
    vi.mocked(deps.listStudies).mockClear();
    await reprocessLabs(deps, { ...base, preview: path });
    expect(deps.listStudies).not.toHaveBeenCalled();
    await expect(reprocessLabs(deps, { ...base, apply: path })).rejects.toThrow('--only');
    expect(await reprocessLabs(deps, { ...base, apply: path, only: [2], dryRun: true })).toEqual({
      failed: 0,
      saved: 0,
    });
    expect(deps.saveStudy).not.toHaveBeenCalled();
    expect(await reprocessLabs(deps, { ...base, apply: path, only: [2] })).toEqual({
      failed: 0,
      saved: 1,
    });
    expect(deps.saveStudy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b', revision: '1' }),
      expect.any(Array)
    );
  });

  it('aísla errores de extracción y no propone resultados vacíos', async () => {
    const dir = await directory();
    const deps = dependencies([study('a'), study('b'), study('c')]);
    vi.mocked(deps.extractBiomarkers)
      .mockRejectedValueOnce(new Error('sensitive'))
      .mockResolvedValueOnce([]);
    expect(await reprocessLabs(deps, { ...base, directory: dir })).toEqual({ failed: 1, saved: 0 });
    const plan = JSON.parse(await readFile(await planPath(dir), 'utf8'));
    expect(plan.plan.entries).toHaveLength(1);
    expect(plan.plan.entries[0].id).toBe('c');
    expect(vi.mocked(deps.log!).mock.calls.flat().join(' ')).not.toContain('sensitive');
  });

  it('detecta corrupción y rechaza selecciones inválidas antes de consultar Drive', async () => {
    const dir = await directory();
    const deps = dependencies([study('a')]);
    await reprocessLabs(deps, { ...base, directory: dir });
    const path = await planPath(dir);
    for (const only of [[], [0], [2], [1, 1], [1.5]]) {
      await expect(reprocessLabs(deps, { ...base, apply: path, only })).rejects.toThrow('--only');
    }
    const data = JSON.parse(await readFile(path, 'utf8'));
    data.plan.entries[0].title = 'changed';
    await writeFile(path, JSON.stringify(data));
    await expect(reprocessLabs(deps, { ...base, preview: path })).rejects.toThrow('huella');
  });

  it('aísla revisiones obsoletas, cambios previos y errores de guardado; permite reintentos', async () => {
    const dir = await directory();
    const studies = [study('a'), study('b'), study('c')];
    const deps = dependencies(studies);
    await reprocessLabs(deps, { ...base, directory: dir });
    const path = await planPath(dir);
    studies[0]!.revision = '2';
    studies[1]!.biomarkers = [{ ...row, value: 91 }];
    vi.mocked(deps.saveStudy).mockRejectedValueOnce(new Error('conflict'));
    expect(await reprocessLabs(deps, { ...base, apply: path, only: [1, 2, 3] })).toEqual({
      failed: 3,
      saved: 0,
    });
    expect(await reprocessLabs(deps, { ...base, apply: path, only: [3] })).toEqual({
      failed: 0,
      saved: 1,
    });
    expect(deps.extractBiomarkers).toHaveBeenCalledTimes(3);
  });

  it('respeta all y limit y conserva indicadores previos ante extracción vacía', async () => {
    const dir = await directory();
    const deps = dependencies([{ ...study('a'), title: 'Imagen', types: ['Imagen'] }, study('b')]);
    vi.mocked(deps.extractBiomarkers).mockResolvedValue([]);
    await reprocessLabs(deps, { ...base, directory: dir, all: true, limit: 1 });
    expect(deps.downloadAttachment).toHaveBeenCalledTimes(1);
    expect(deps.saveStudy).not.toHaveBeenCalled();
    const plan = JSON.parse(await readFile(await planPath(dir), 'utf8'));
    expect(plan.plan.entries).toEqual([]);
  });
});
