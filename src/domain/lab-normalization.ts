import { normalize } from './utils';

const UNIT_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^gr?s?\s*\/\s*d[li1]$/i, 'g/dL'],
  [/^gr?s?\s*%$/i, 'g/dL'],
  [/^mg\s*\/\s*d[li1]$/i, 'mg/dL'],
  [/^mg\s*\/\s*[li1]$/i, 'mg/L'],
  [/^g\s*\/\s*[li1]$/i, 'g/L'],
  [/^u(?:i)?\s*\/\s*[li1]$/i, 'U/L'],
  [/^u(?:i)?\s*\/\s*m[li1]$/i, 'U/mL'],
  [/^m(?:mol)\s*\/\s*[li1]$/i, 'mmol/L'],
  [/^meq\s*\/\s*[li1]$/i, 'mEq/L'],
  [/^ng\s*\/\s*m[li1]$/i, 'ng/mL'],
  [/^ng\s*\/\s*d[li1]$/i, 'ng/dL'],
  [/^pg\s*\/\s*m[li1]$/i, 'pg/mL'],
  [/^[uµμ]g\s*\/\s*d[li1]$/i, 'µg/dL'],
  [/^[uµμ]g\s*\/\s*m[li1]$/i, 'µg/mL'],
  [/^[uµμ]ui\s*\/\s*m[li1]$/i, 'µUI/mL'],
  [/^mui\s*\/\s*[li1]$/i, 'mUI/L'],
  [/^[uµμ]ui\s*\/\s*[li1]$/i, 'µUI/L'],
  [/^(?:fl|femtolitros?|[uµμ]m?[3³])$/i, 'fL'],
  [/^(?:pg|pgr|picogr?(?:amos?)?)$/i, 'pg'],
  [/^(?:(?:c[eé]l(?:ulas?)?\s*)?(?:\/|por\s+|x\s*)(?:mm[3³]|[uµμ][li1]))$/i, '/mm³'],
  [
    /^(?:(?:x\s*)?10\s*(?:\^|\*|\s)?\s*[3³]\s*\/\s*(?:[uµμ][li1]|mm[3³])|k\s*\/\s*(?:[uµμ][li1]|mm[3³])|miles?\s*\/\s*(?:[uµμ][li1]|mm[3³]))$/i,
    '10^3/µL',
  ],
  [
    /^(?:(?:x\s*)?10\s*(?:\^|\*|\s)?\s*[6⁶]\s*\/\s*(?:[uµμ][li1]|mm[3³])|m\s*\/\s*(?:[uµμ][li1]|mm[3³])|mill(?:ones?)?\s*\/\s*(?:[uµμ][li1]|mm[3³]))$/i,
    '10^6/µL',
  ],
  [/^%$/, '%'],
];

const INDICATOR_GROUPS: ReadonlyArray<{ label: string; match: RegExp }> = [
  {
    label: 'ALT (TGP)',
    match:
      /^(?:alt|alat|tgp|gpt|alanin[ao]\s+amino\s*transferasa(?:\s+serica)?|transaminasa\s+glutamico\s+piruvica)(?:\s*\((?:alt|alat|tgp|gpt)\))*$/,
  },
  {
    label: 'AST (TGO)',
    match:
      /^(?:ast|asat|tgo|got|aspartato\s+amino\s*transferasa(?:\s+serica)?|transaminasa\s+glutamico\s+oxalacetica)(?:\s*\((?:ast|asat|tgo|got)\))*$/,
  },
  { label: 'Albúmina', match: /^albumina(?:\s+serica)?$/ },
  { label: 'Glucemia en ayunas', match: /^(?:glucemia|glucosa)\s+(?:basal|en\s+ayunas)$/ },
  { label: 'Glucemia', match: /^(?:glucemia|glucosa)(?:\s+serica)?$/ },
  { label: 'Hemoglobina', match: /^(?:hemoglobina|hb|hgb)$/ },
  { label: 'Hematocrito', match: /^(?:hematocrito|hto|hct)$/ },
  {
    label: 'Leucocitos',
    match: /^(?:(?:recuento|rcto|rec)\s+(?:de\s+)?)?(?:leucocitos|globulos\s+blancos|wbc)$/,
  },
  {
    label: 'Eritrocitos',
    match: /^(?:(?:recuento|rcto|rec)\s+(?:de\s+)?)?(?:eritrocitos|hematies|globulos\s+rojos|rbc)$/,
  },
  {
    label: 'Plaquetas',
    match: /^(?:(?:recuento|rcto|rec)\s+(?:de\s+)?)?(?:plaquetas|plt)(?:\s*\(edta\))?$/,
  },
  {
    label: 'RDW',
    match: /^(?:rdw(?:\s*-?\s*cv)?|ade|(?:ancho|indice)\s+(?:de\s+)?distrib.*(?:rdw|eritroc).*)$/,
  },
  {
    label: 'VCM',
    match:
      /^(?:vcm|mcv|vol(?:umen)?\s+corpusc(?:ular)?\s+medio)(?:\s*\((?:vcm|mcv)\))?(?:\s*-?\s*(?:vcm|mcv))?$/,
  },
  {
    label: 'HCM',
    match:
      /^(?:hcm|mch|hemoglob(?:ina)?\s+corpusc(?:ular)?\s+media)(?:\s*\((?:hcm|mch)\))?(?:\s*-?\s*(?:hcm|mch))?$/,
  },
  {
    label: 'CHCM',
    match:
      /^(?:chcm|mchc|(?:cc|conc(?:entracion)?)\s+(?:de\s+)?hemoglob(?:ina)?\s+corpusc(?:ular)?\s+media)(?:\s*\((?:chcm|mchc)\))?(?:\s*-?\s*(?:chcm|mchc))?$/,
  },
  { label: 'Colesterol Total', match: /^colesterol(?:\s+total)?$/ },
  {
    label: 'Colesterol HDL',
    match: /^(?:colesterol\s+hdl|hdl(?:\s*-?\s*colesterol)?|c\s*-?\s*hdl)$/,
  },
  {
    label: 'Colesterol LDL',
    match: /^(?:colesterol\s+ldl|ldl(?:\s*-?\s*colesterol)?|c\s*-?\s*ldl)$/,
  },
  { label: 'Triglicéridos', match: /^(?:trigliceridos|trigliceridemia)$/ },
  { label: 'Creatinina', match: /^(?:creatinina(?:\s+serica)?|creatininemia)$/ },
  { label: 'Urea', match: /^(?:urea(?:\s+serica)?|uremia)$/ },
  { label: 'Ácido úrico', match: /^(?:acido\s+urico|uricemia)$/ },
  { label: 'Bilirrubina Total', match: /^bilirrubina\s+total$/ },
  { label: 'Bilirrubina Directa', match: /^bilirrubina\s+(?:directa|conjugada)$/ },
  { label: 'Bilirrubina Indirecta', match: /^bilirrubina\s+(?:indirecta|no\s+conjugada)$/ },
  {
    label: 'Fosfatasa Alcalina (FAL)',
    match: /^(?:fosfatasa\s+alcalina|fal|alp)(?:\s*\((?:fal|alp)\))?$/,
  },
  {
    label: 'GGT',
    match:
      /^(?:ggt|gama\s+gt|gamma\s+gt|gamma\s+glutamil\s+trans(?:peptidasa|ferasa))(?:\s*\(ggt\))?$/,
  },
  { label: 'TSH', match: /^(?:tsh(?:\s+ultrasensible)?|tirotro[fp]ina(?:\s*\(tsh\))?)$/ },
  { label: 'T4 Libre', match: /^(?:t4\s*libre|t4l|ft4|tiroxina\s+libre)(?:\s*\((?:t4l|ft4)\))?$/ },
  { label: 'T4 Total', match: /^(?:t4(?:\s+total)?|tiroxina(?:\s+total)?)$/ },
  { label: 'T3', match: /^(?:t3(?:\s+total)?|triyodotironina)$/ },
  {
    label: 'HbA1c',
    match: /^(?:hba1c|hemoglobina\s+(?:glicosilada|glucosilada|a1c))(?:\s*\(hba1c\))?$/,
  },
  {
    label: 'Vitamina D',
    match: /^(?:25\s*-?\s*(?:oh|hidroxi)\s*-?\s*)?vitamina\s+d(?:\s+total)?$/,
  },
  { label: 'Vitamina B12', match: /^(?:vitamina\s+b12|cianocobalamina)$/ },
  { label: 'Ferritina', match: /^ferritina(?:\s+serica)?$/ },
  { label: 'Ferremia', match: /^(?:ferremia|hierro(?:\s+serico)?)$/ },
  { label: 'Sodio', match: /^(?:sodio(?:\s+serico)?|na|natremia)$/ },
  { label: 'Potasio', match: /^(?:potasio(?:\s+serico)?|k|kalemia)$/ },
  { label: 'Cloro', match: /^(?:cloro|cloruro|cl|cloremia)$/ },
  { label: 'Calcio', match: /^(?:calcio(?:\s+(?:serico|total))?|calcemia)$/ },
  { label: 'Proteínas Totales', match: /^(?:proteinas\s+totales|proteinemia)$/ },
  { label: 'VSG', match: /^(?:vsg|ers|(?:velocidad\s+de\s+)?eritrosedimentacion)$/ },
  { label: 'PCR ultrasensible', match: /^(?:pcr|proteina\s+c\s+reactiva)\s+ultrasensible$/ },
  { label: 'PCR', match: /^(?:pcr|proteina\s+c\s+reactiva)$/ },
];

const MIL_PER_VOLUME = /^mil\s*\/\s*(?:mm[3³]|[uµμ][li1])$/i;

export function canonicalLabUnit(unit: string, indicator = ''): string {
  const cleaned = unit.trim().replace(/\.+$/, '').replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (MIL_PER_VOLUME.test(cleaned)) {
    return canonicalLabIndicator(indicator).key === 'eritrocitos' ? '10^6/µL' : '10^3/µL';
  }
  for (const [pattern, canonical] of UNIT_ALIASES) {
    if (pattern.test(cleaned)) return canonical;
  }
  return cleaned;
}

export function canonicalLabIndicator(indicator: string): { key: string; label?: string } {
  const collapsed = normalize(indicator)
    .replace(/[.:,;]+/g, ' ')
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)\s*/g, ') ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const group of INDICATOR_GROUPS) {
    if (group.match.test(collapsed)) {
      return { key: normalize(group.label), label: group.label };
    }
  }
  return { key: collapsed };
}

const LLM_REFERENCE_CHATTER =
  /(?:^|[\s.;,-]+)\b(?:wait\b[\s\S]*\b(?:check|prompt|schema|origi|img|image|value|ref)|let\s+us\s+check|let's\s+check|omit\s+if\s+unsure|per\s+schema|the\s+prompt\s+says|typo\s+correction|exact\s+ocr|modified\s+check)\b[\s\S]*$/i;

export function cleanLabReference(reference?: string): string | undefined {
  if (!reference) return undefined;
  let cleaned = reference.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  cleaned = cleaned
    .replace(/(?:^|\s)[A-Za-z]*_[A-Za-z][\s\S]*$/, '')
    .replace(/_(?:[A-Za-z]|[-_])[\s\S]*$/, '')
    .replace(LLM_REFERENCE_CHATTER, '')
    .replace(/[\s._-]*page\s*\d+\s*$/i, '')
    .replace(/[\s._]+$/, '')
    .trim();
  if (!cleaned || /(?:^|[\s\d])(?:-|–|—)\s*$/.test(cleaned)) return undefined;
  return cleaned;
}

const PRESERVED_ACRONYMS: Record<string, string> = {
  alt: 'ALT',
  alat: 'ALAT',
  ast: 'AST',
  asat: 'ASAT',
  tgp: 'TGP',
  tgo: 'TGO',
  gpt: 'GPT',
  got: 'GOT',
  rdw: 'RDW',
  cv: 'CV',
  ade: 'ADE',
  vcm: 'VCM',
  mcv: 'MCV',
  hcm: 'HCM',
  mch: 'MCH',
  chcm: 'CHCM',
  mchc: 'MCHC',
  hdl: 'HDL',
  ldl: 'LDL',
  vldl: 'VLDL',
  tsh: 'TSH',
  ft4: 'FT4',
  ft3: 'FT3',
  t4: 'T4',
  t4l: 'T4L',
  t3: 'T3',
  fal: 'FAL',
  alp: 'ALP',
  ggt: 'GGT',
  vsg: 'VSG',
  ers: 'ERS',
  pcr: 'PCR',
  wbc: 'WBC',
  rbc: 'RBC',
  plt: 'PLT',
  hgb: 'HGB',
  hct: 'HCT',
  hb: 'Hb',
  hto: 'Hto',
  hba1c: 'HbA1c',
  hiv: 'HIV',
  vih: 'VIH',
  vdrl: 'VDRL',
  igg: 'IgG',
  igm: 'IgM',
  iga: 'IgA',
  ige: 'IgE',
  hbc: 'HBc',
  hbs: 'HBs',
  hbsag: 'HBsAg',
  hcv: 'HCV',
  hav: 'HAV',
  psa: 'PSA',
  cea: 'CEA',
  afp: 'AFP',
  ldh: 'LDH',
  cpk: 'CPK',
  ck: 'CK',
  b12: 'B12',
  d3: 'D3',
  d2: 'D2',
  oh: 'OH',
  ph: 'pH',
  bun: 'BUN',
  egfr: 'eGFR',
  tfg: 'TFG',
  inr: 'INR',
  kptt: 'KPTT',
  aptt: 'APTT',
  tp: 'TP',
  tt: 'TT',
  rh: 'Rh',
  abo: 'ABO',
};

const LOWERCASE_CONNECTORS = new Set([
  'a',
  'al',
  'con',
  'de',
  'del',
  'e',
  'el',
  'en',
  'la',
  'las',
  'los',
  'o',
  'por',
  'sin',
  'u',
  'y',
]);

export function formatLabIndicatorName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  let wordIndex = 0;
  return trimmed.replace(/[\p{L}\d]+/gu, token => {
    const currentIndex = wordIndex++;
    const lower = token.toLocaleLowerCase('es-AR');
    const normalized = normalize(token);
    const preserved = PRESERVED_ACRONYMS[normalized];
    if (preserved) return preserved;
    if (currentIndex > 0 && LOWERCASE_CONNECTORS.has(lower)) return lower;
    if (/^\d+$/.test(token)) return token;
    return lower.charAt(0).toLocaleUpperCase('es-AR') + lower.slice(1);
  });
}

export function preferDisplayIndicator(current: string, candidate: string): string {
  const isAllUpper = (text: string) => text === text.toUpperCase() && text !== text.toLowerCase();
  if (isAllUpper(current) && !isAllUpper(candidate)) return candidate;
  return current;
}

// Only conversions within the same physical dimension are automatic. No
// analyte-independent mass/molar or activity conversions are inferred.
const UNIT_SCALES: Readonly<Record<string, readonly [string, number]>> = {
  'g/L': ['mass/volume', 1],
  'g/dL': ['mass/volume', 10],
  'mg/L': ['mass/volume', 0.001],
  'mg/dL': ['mass/volume', 0.01],
  'µg/dL': ['mass/volume', 0.00001],
  'µg/mL': ['mass/volume', 0.001],
  'ng/mL': ['mass/volume', 0.000001],
  'ng/dL': ['mass/volume', 0.00000001],
  'pg/mL': ['mass/volume', 0.000000001],
  'U/L': ['activity/volume', 1],
  'U/mL': ['activity/volume', 1000],
  '/mm³': ['count/volume', 1],
  '10^3/µL': ['count/volume', 1000],
  '10^6/µL': ['count/volume', 1_000_000],
};

export function labUnitFamily(unit: string, indicator = ''): string {
  const canonical = canonicalLabUnit(unit, indicator);
  return UNIT_SCALES[canonical]?.[0] ?? JSON.stringify(['unit', canonical]);
}

export function convertLabValue(
  indicator: string,
  value: number,
  from: string,
  to: string
): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const source = canonicalLabUnit(from, indicator);
  const target = canonicalLabUnit(to, indicator);
  if (source === target) return value;
  const glucose = canonicalLabIndicator(indicator).key.startsWith('glucemia');
  if (glucose && target === 'mmol/L' && UNIT_SCALES[source]?.[0] === 'mass/volume') {
    const mass = convertLabValue('', value, source, 'mg/dL');
    return mass === undefined ? undefined : Number((mass * 0.0555).toPrecision(14));
  }
  if (glucose && source === 'mmol/L' && UNIT_SCALES[target]?.[0] === 'mass/volume') {
    return convertLabValue('', value / 0.0555, 'mg/dL', target);
  }
  const a = UNIT_SCALES[source];
  const b = UNIT_SCALES[target];
  if (!a || !b || a[0] !== b[0]) return undefined;
  const converted = value * (a[1] / b[1]);
  return Number.isFinite(converted) ? Number(converted.toPrecision(14)) : undefined;
}

export interface LabReferenceBounds {
  lower?: number;
  upper?: number;
  lowerInclusive?: boolean;
  upperInclusive?: boolean;
}

const RAW_NUMBER = '(-?\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|-?\\d+(?:[.,]\\d+)?)';
const AMBIGUOUS_THOUSANDS = /^-?[1-9]\d{0,2}\.\d{3}$/;
const EXPLICIT_DOT_DECIMAL = /^(?:-?0\.\d+|-?[1-9]\d*\.\d{1,2}|-?[1-9]\d*\.\d{4,})$/;

function stripReferenceUnit(text: string, unit?: string): string {
  if (!unit) return text;
  const targetCanonical = canonicalLabUnit(unit);
  const candidates = [...new Set([unit.trim(), targetCanonical].filter(Boolean))];
  for (const candidate of candidates) {
    const escaped = candidate
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/[µμ]/g, '[µμ]')
      .replace(/[3³]/g, '[3³]')
      .replace(/\s+/g, '\\s*');
    const stripped = text.replace(new RegExp(`\\s*${escaped}$`, 'i'), '').trim();
    if (stripped !== text && /\d$/.test(stripped)) return stripped;
  }
  const trailingUnit = text.match(
    /^(.*?\d)\s+((?:(?:x\s*)?10\s*[\^*]?\s*[3³6⁶]\s*\/|[^\d\s]).+)$/i
  );
  if (trailingUnit && canonicalLabUnit(trailingUnit[2]!) === targetCanonical) {
    return trailingUnit[1]!.trim();
  }
  return text;
}

function parseTokenWithDotMode(token: string, dotAsThousands: boolean): number | undefined {
  if (/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(token)) {
    const value = Number(token.replaceAll('.', '').replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
  }
  if (/^-?\d{1,3}(?:\.\d{3}){2,}$/.test(token)) {
    const value = Number(token.replaceAll('.', ''));
    return Number.isFinite(value) ? value : undefined;
  }
  if (AMBIGUOUS_THOUSANDS.test(token)) {
    const value = Number(dotAsThousands ? token.replaceAll('.', '') : token);
    return Number.isFinite(value) ? value : undefined;
  }
  const value = Number(token.replace(',', '.'));
  return Number.isFinite(value) ? value : undefined;
}

function parseReferenceTokens(
  rawTokens: readonly string[],
  unit?: string,
  referenceValue?: number
): number[] | undefined {
  const ambiguous = rawTokens.filter(token => AMBIGUOUS_THOUSANDS.test(token));
  let dotAsThousands = false;
  if (ambiguous.length > 0 && !rawTokens.some(token => EXPLICIT_DOT_DECIMAL.test(token))) {
    const asDecimal = rawTokens.map(token => parseTokenWithDotMode(token, false));
    if (asDecimal.some(n => n === undefined)) return undefined;
    const decimalNums = asDecimal as number[];
    if (referenceValue !== undefined && Number.isFinite(referenceValue)) {
      if (Math.abs(referenceValue) >= 50 && Math.max(...decimalNums.map(Math.abs)) < 50) {
        dotAsThousands = true;
      } else if (Math.abs(referenceValue) < 50) {
        dotAsThousands = false;
      } else {
        dotAsThousands = ambiguous.every(token => /\.\d00$/.test(token));
      }
    } else if (unit && canonicalLabUnit(unit) === '/mm³') {
      dotAsThousands = true;
    } else {
      dotAsThousands = ambiguous.every(token => /\.\d00$/.test(token));
    }
  }
  const parsed = rawTokens.map(token => parseTokenWithDotMode(token, dotAsThousands));
  return parsed.some(n => n === undefined) ? undefined : (parsed as number[]);
}

export function parseLabReference(
  reference?: string,
  unit?: string,
  referenceValue?: number
): LabReferenceBounds | undefined {
  if (!reference) return undefined;
  const text = stripReferenceUnit(reference.trim().replace(/−/g, '-'), unit);
  const range = text.match(
    new RegExp('^' + RAW_NUMBER + '\\s*(?:-|–|a|hasta)\\s*' + RAW_NUMBER + '$', 'i')
  );
  if (range) {
    const parsed = parseReferenceTokens([range[1]!, range[2]!], unit, referenceValue);
    if (!parsed) return undefined;
    const [lower, upper] = parsed as [number, number];
    return lower <= upper
      ? { lower, upper, lowerInclusive: true, upperInclusive: true }
      : undefined;
  }
  const upperText = text.match(new RegExp('^hasta\\s+' + RAW_NUMBER + '$', 'i'));
  if (upperText) {
    const parsed = parseReferenceTokens([upperText[1]!], unit, referenceValue);
    return parsed ? { upper: parsed[0], upperInclusive: true } : undefined;
  }
  const limit = text.match(new RegExp('^(<=|>=|<|>|≤|≥)\\s*' + RAW_NUMBER + '$'));
  if (!limit) return undefined;
  const parsed = parseReferenceTokens([limit[2]!], unit, referenceValue);
  if (!parsed) return undefined;
  const value = parsed[0]!;
  const op = limit[1];
  return op === '<' || op === '<=' || op === '≤'
    ? { upper: value, upperInclusive: op !== '<' }
    : { lower: value, lowerInclusive: op !== '>' };
}

export type LabReferenceStatus = 'low' | 'high' | 'within' | 'unknown';

export type LabReferenceAssessmentState =
  'low' | 'high' | 'near-low' | 'near-high' | 'within' | 'unknown';

export interface LabReferenceAssessment {
  state: LabReferenceAssessmentState;
  bounds?: LabReferenceBounds;
  /** Visual marker position (0..100) for two-sided ranges where the normal band spans 20..80. */
  position?: number;
}

export function evaluateLabReference(
  value: number,
  reference?: string,
  unit?: string
): LabReferenceAssessment {
  const bounds = parseLabReference(reference, unit, value);
  if (!bounds || !Number.isFinite(value)) return { state: 'unknown' };

  const isLow =
    bounds.lower !== undefined &&
    (value < bounds.lower || (value === bounds.lower && !bounds.lowerInclusive));
  const isHigh =
    bounds.upper !== undefined &&
    (value > bounds.upper || (value === bounds.upper && !bounds.upperInclusive));

  let position: number | undefined;
  if (bounds.lower !== undefined && bounds.upper !== undefined && bounds.upper > bounds.lower) {
    const t = (value - bounds.lower) / (bounds.upper - bounds.lower);
    position =
      t < 0
        ? Math.max(4, 18 - Math.min(1, Math.abs(t)) * 14)
        : t > 1
          ? Math.min(96, 82 + Math.min(1, t - 1) * 14)
          : 20 + t * 60;
  }

  if (isLow) return { state: 'low', bounds, position };
  if (isHigh) return { state: 'high', bounds, position };

  if (bounds.lower !== undefined && bounds.upper !== undefined) {
    const span = bounds.upper - bounds.lower;
    if (span > 0) {
      const margin = span * 0.1 * (1 + 1e-9);
      if (value - bounds.lower <= margin) return { state: 'near-low', bounds, position };
      if (bounds.upper - value <= margin) return { state: 'near-high', bounds, position };
    }
    return { state: 'within', bounds, position };
  }

  if (bounds.upper !== undefined && bounds.upper > 0 && value >= bounds.upper * 0.9) {
    return { state: 'near-high', bounds, position };
  }
  if (bounds.lower !== undefined && bounds.lower > 0 && value <= bounds.lower * 1.1) {
    return { state: 'near-low', bounds, position };
  }

  return { state: 'within', bounds, position };
}

export function labReferenceStatus(
  value: number,
  reference?: string,
  unit?: string
): LabReferenceStatus {
  const bounds = parseLabReference(reference, unit, value);
  if (!bounds || !Number.isFinite(value)) return 'unknown';
  if (
    bounds.lower !== undefined &&
    (value < bounds.lower || (value === bounds.lower && !bounds.lowerInclusive))
  )
    return 'low';
  if (
    bounds.upper !== undefined &&
    (value > bounds.upper || (value === bounds.upper && !bounds.upperInclusive))
  )
    return 'high';
  return 'within';
}

export function convertLabReference(
  indicator: string,
  reference: string | undefined,
  from: string,
  to: string,
  referenceValue?: number
): LabReferenceBounds | undefined {
  const bounds = parseLabReference(reference, from, referenceValue);
  if (!bounds) return undefined;
  const result = { ...bounds };
  for (const key of ['lower', 'upper'] as const) {
    if (bounds[key] === undefined) continue;
    const converted = convertLabValue(indicator, bounds[key], from, to);
    if (converted === undefined) return undefined;
    result[key] = converted;
  }
  return result;
}

export function alternativeLabUnits(unit: string, indicator = ''): string[] {
  const canonical = canonicalLabUnit(unit, indicator);
  const conventional = canonicalLabIndicator(indicator).key.startsWith('glucemia')
    ? ['mg/dL', 'mmol/L']
    : [];
  const candidates = [...conventional, ...Object.keys(UNIT_SCALES)];
  return [...new Set(candidates)].filter(
    candidate =>
      candidate !== canonical && convertLabValue(indicator, 1, canonical, candidate) !== undefined
  );
}
