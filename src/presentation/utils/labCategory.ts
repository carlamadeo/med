import { normalize } from '@domain/utils';

export function labCategory(name: string): string {
  const key = normalize(name);
  if (/hemoglobina|hematocrito|leucocitos|eritrocitos|plaquetas|rdw|vcm|hcm|chcm/.test(key))
    return 'Hemograma';
  if (/colesterol|trigliceridos|glucemia|hba1c/.test(key)) return 'Metabolismo';
  if (/alt|ast|ggt|bilirrubina|fosfatasa|albumina/.test(key)) return 'Hígado y proteínas';
  if (/creatinina|urea|sodio|potasio|cloro|calcio|acido urico/.test(key))
    return 'Riñón y electrolitos';
  if (/tsh|t4|t3/.test(key)) return 'Tiroides';
  if (/vitamina|ferritina|ferremia/.test(key)) return 'Vitaminas y hierro';
  return 'Otros indicadores';
}
