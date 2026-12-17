import type { Biomarker } from '@domain/models';
import { canonicalLabIndicator, canonicalLabUnit } from '@domain/lab-normalization';

function identity(row: Pick<Biomarker, 'indicator' | 'unit'>): string {
  return JSON.stringify([canonicalLabIndicator(row.indicator).key, canonicalLabUnit(row.unit)]);
}

function indicatorKey(row: Pick<Biomarker, 'indicator'>): string {
  return canonicalLabIndicator(row.indicator).key;
}

function describe(row: Biomarker): string {
  return `${row.indicator} ${row.value} ${row.unit || '(sin unidad)'} · rango ${row.reference || 'sin informar'} · página ${row.source?.page ?? 'sin informar'}`;
}

function validate(row: Biomarker): void {
  if (
    !row ||
    typeof row.indicator !== 'string' ||
    !row.indicator.trim() ||
    typeof row.unit !== 'string' ||
    !Number.isFinite(row.value) ||
    (row.reference !== undefined && typeof row.reference !== 'string') ||
    (row.source !== undefined &&
      (!row.source ||
        typeof row.source.indicator !== 'string' ||
        !row.source.indicator.trim() ||
        typeof row.source.unit !== 'string' ||
        (row.source.page !== undefined &&
          (!Number.isSafeInteger(row.source.page) || row.source.page < 1)) ||
        (row.source.pendingReview !== undefined && typeof row.source.pendingReview !== 'boolean')))
  )
    throw new Error('Biomarcador inválido para comparar.');
}

function asPending(row: Biomarker): Biomarker {
  return {
    ...row,
    source: {
      indicator: row.source?.indicator ?? row.indicator,
      unit: row.source?.unit ?? row.unit,
      ...(row.source?.page !== undefined ? { page: row.source.page } : {}),
      pendingReview: true,
    },
  };
}

export function compareLabs(
  before: readonly Biomarker[],
  extracted: readonly Biomarker[]
): { next: Biomarker[]; lines: string[]; changed: boolean; protectedCount: number } {
  if (!Array.isArray(before) || !Array.isArray(extracted)) throw new Error('Lista inválida.');
  before.forEach(validate);
  extracted.forEach(validate);
  const next = [...before];
  const lines: string[] = [];
  const protectedRows = new Set<number>();
  const groups = new Map<string, Biomarker[]>();
  for (const row of extracted) {
    const key = identity(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  for (const [key, rows] of groups) {
    const row = rows[0]!;
    const name = indicatorKey(row);
    const matches = before.flatMap((old, index) =>
      identity(old) === key || (old.source && identity(old.source) === key) ? [index] : []
    );
    const related = before.flatMap((old, index) =>
      indicatorKey(old) === name || (old.source && indicatorKey(old.source) === name) ? [index] : []
    );
    const conflictingExtracts = rows.some(
      item =>
        item.value !== row.value ||
        (item.reference ?? '') !== (row.reference ?? '') ||
        (item.source?.page ?? '') !== (row.source?.page ?? '')
    );
    const otherUnits = [...groups.values()].some(
      group => indicatorKey(group[0]!) === name && identity(group[0]!) !== key
    );
    const affected = matches.length ? matches : related;
    const ambiguous =
      conflictingExtracts ||
      matches.length > 1 ||
      otherUnits ||
      (!matches.length && related.length > 0) ||
      !row.unit.trim();
    if (ambiguous) {
      affected.forEach(index => protectedRows.add(index));
      lines.push(
        `Conflicto: ${describe(row)} → se conserva lo existente; duplicados o unidad ambigua.`
      );
      continue;
    }
    const index = matches[0];
    if (index === undefined) {
      const added = asPending(row);
      next.push(added);
      lines.push(`Nuevo → ${describe(added)} · pendiente de revisión.`);
      continue;
    }
    const old = before[index]!;
    if (old.source?.pendingReview !== true || identity(old) !== identity(old.source)) {
      protectedRows.add(index);
      lines.push(
        `${describe(old)} → se conserva por validación o edición manual (lectura: ${describe(row)}).`
      );
      continue;
    }
    const updated = asPending(row);
    // Preserve the saved display name and unit when their canonical identities agree.
    updated.indicator = old.indicator;
    updated.unit = old.unit;
    if (
      old.value === updated.value &&
      old.reference === updated.reference &&
      old.source.indicator === updated.source?.indicator &&
      old.source.unit === updated.source?.unit &&
      old.source.page === updated.source?.page
    ) {
      lines.push(`${describe(old)} → sin cambios.`);
      continue;
    }
    next[index] = updated;
    lines.push(`${describe(old)} → ${describe(updated)} · provisional actualizado.`);
  }
  for (let index = 0; index < before.length; index++) {
    const old = before[index]!;
    if (protectedRows.has(index)) continue;
    const found = extracted.some(
      row =>
        identity(row) === identity(old) || (old.source && identity(row) === identity(old.source))
    );
    if (!found) {
      protectedRows.add(index);
      lines.push(`${describe(old)} → se conserva porque no aparece en la lectura.`);
    }
  }
  const changed = next.length !== before.length || next.some((row, index) => row !== before[index]);
  return { next, lines, changed, protectedCount: protectedRows.size };
}
