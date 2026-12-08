export function deduplicateFilename(name: string, usedLowerNames: Set<string>): string {
  if (!usedLowerNames.has(name.toLowerCase())) {
    usedLowerNames.add(name.toLowerCase());
    return name;
  }
  const match = /^(.*?)(\.(?:pdf|jpe?g|png))$/i.exec(name);
  const base = match ? match[1]! : name;
  const ext = match ? match[2]! : '';
  let suffix = 2;
  let candidate = `${base}-${suffix}${ext}`;
  while (usedLowerNames.has(candidate.toLowerCase())) {
    suffix += 1;
    candidate = `${base}-${suffix}${ext}`;
  }
  usedLowerNames.add(candidate.toLowerCase());
  return candidate;
}
