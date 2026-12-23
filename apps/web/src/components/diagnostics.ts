export function splitDiagnosticText(
  raw: string,
  maxLen = 120
): { summary: string; hasDetails: boolean } {
  const trimmed = raw.trim();
  const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed;
  if (firstLine.length > maxLen || trimmed.includes("\n")) {
    return {
      summary: firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 3)}…` : firstLine,
      hasDetails: true
    };
  }
  return { summary: trimmed, hasDetails: false };
}
