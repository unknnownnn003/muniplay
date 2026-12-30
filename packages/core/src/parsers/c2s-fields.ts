export function splitC2sRecord(line: string): string[] | undefined {
  if (!line.trim()) return undefined;
  return line.split('\t').map(field => field.trim());
}
