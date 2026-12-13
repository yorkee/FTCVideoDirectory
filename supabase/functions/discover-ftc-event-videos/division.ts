export type Division = { event_code: string; event_name: string };

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// Require a unique full official division name, not just a shared championship name.
export function recordingDivision(title: string, divisions: Division[]): string | null {
  const normalized = " " + normalize(title) + " ";
  const matches = divisions.filter(d => {
    const name = normalize(d.event_name);
    return name.length > 0 && normalized.includes(" " + name + " ");
  });
  return matches.length === 1 ? matches[0].event_code : null;
}
