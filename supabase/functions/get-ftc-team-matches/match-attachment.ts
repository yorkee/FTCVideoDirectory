/** Attach only an unambiguous published match identity for this event.
 * OCR publication may store the verified four-team roster without stations.
 * Championship finals are official playoff games with a nonzero raw series;
 * their official description and exact raw pair disambiguate them.
 */
export type PublishedMatch = {
  match_phase: string;
  match_number: number;
  first_series: number;
  ftc_match_teams: Array<{
    team_number: number;
    alliance: string | null;
    station: number | null;
  }>;
};

export type OfficialMatch = {
  matchNumber: number;
  firstSeries: number;
  description: string;
  tournamentLevel: string;
  redTeams: Array<Record<string, unknown>>;
  blueTeams: Array<Record<string, unknown>>;
};

function finalNumber(description: string): number | null {
  const match = description.trim().match(/^finals?(?:\s+match)?\s*#?\s*(\d+)$/i);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

export function matchesPublishedIdentity(row: PublishedMatch, official: OfficialMatch): boolean {
  const level = official.tournamentLevel.toLowerCase();
  const phase = level === "playoff" ? "playoff" : ["qual", "qualification"].includes(level) ? "qualification" : null;
  if (row.match_phase !== phase) return false;
  const officialTeams = [...official.redTeams, ...official.blueTeams];
  const teams = row.ftc_match_teams;
  const exactIdentity = row.match_number === official.matchNumber && row.first_series === official.firstSeries;
  const roster = officialTeams.map(t => `${String(t.station).toLowerCase()}:${Number(t.teamNumber)}`).sort().join(",");
  if (exactIdentity && teams.map(t => `${t.alliance}${t.station}:${t.team_number}`).sort().join(",") === roster) return true;
  if (teams.length !== 4 || officialTeams.length !== 4 ||
      !teams.every(t => t.alliance == null && t.station == null)) return false;

  const actualNumbers = teams.map(t => Number(t.team_number)).sort((a,b) => a-b);
  const officialNumbers = officialTeams.map(t => Number(t.teamNumber)).sort((a,b) => a-b);
  if (new Set(actualNumbers).size !== 4 || new Set(officialNumbers).size !== 4 ||
      actualNumbers.join(",") !== officialNumbers.join(",")) return false;

  if (phase === "qualification") return row.match_number === official.matchNumber;
  if (phase !== "playoff") return false;

  const final = finalNumber(official.description);
  if (final !== null) {
    // All games can share series 1, and their rosters may be identical.
    // Never use team-set-only or displayed-number matching for these matches.
    return exactIdentity && row.first_series > 0 &&
      (final === official.matchNumber || final === official.firstSeries);
  }

  // Preserve the existing legacy ordinary-playoff convention.
  const displayNumber = Number(official.description.match(/(?:playoff|match)\s*#?\s*(\d+)/i)?.[1] ?? 0);
  return row.first_series === 0 && displayNumber > 0 && row.match_number === displayNumber;
}
