import { matchesPublishedIdentity, type PublishedMatch } from "./match-attachment.ts";

type FirstRecord = Record<string, unknown>;
type PublishedRow = PublishedMatch & {
  ftc_match_videos: Array<{ youtube_video_id: string; start_seconds: number; youtube_url: string }>;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function normalizeMatch(match: FirstRecord) {
  const teams = Array.isArray(match.teams) ? match.teams as FirstRecord[] : [];
  return {
    matchNumber: Number(match.matchNumber ?? 0),
    firstSeries: Number(match.series ?? 0),
    description: typeof match.description === "string" ? match.description : "",
    tournamentLevel: typeof match.tournamentLevel === "string" ? match.tournamentLevel : "qual",
    startTime: typeof match.startTime === "string" ? match.startTime : null,
    scoreRedFinal: numberOrNull(match.scoreRedFinal),
    scoreBlueFinal: numberOrNull(match.scoreBlueFinal),
    redTeams: teams.filter(team => String(team.station ?? "").toLowerCase().startsWith("red")),
    blueTeams: teams.filter(team => String(team.station ?? "").toLowerCase().startsWith("blue")),
  };
}
function matchMergeKey(match: FirstRecord): string {
  const teams = Array.isArray(match.teams) ? (match.teams as FirstRecord[])
    .map(team => `${String(team.station ?? "").toLowerCase()}:${String(team.teamNumber ?? team.team ?? "")}`)
    .sort()
    .join(",") : "";
  const description = text(match.description)?.toLowerCase() ?? "";
  // Match numbers can repeat in playoff brackets. Alliance assignments distinguish
  // those matches while still matching the scheduled row to its result row.
  const fallback = `${description}:${String(match.field ?? "")}:${String(match.startTime ?? "")}`;
  // FIRST playoff brackets can reuse a match number and the same alliance teams
  // in different bracket series. Include series so those distinct matches do
  // not overwrite each other when schedule rows and results are merged.
  return [
    String(match.series ?? ""),
    String(match.matchNumber ?? ""),
    teams || fallback,
  ].join("|");
}
export function mergeScheduleAndResults(schedulePayload: FirstRecord, resultPayload: FirstRecord, level: string): FirstRecord[] {
  const scheduled = Array.isArray(schedulePayload.schedule) ? schedulePayload.schedule as FirstRecord[] : [];
  const results = Array.isArray(resultPayload.matches) ? resultPayload.matches as FirstRecord[] : [];
  const merged = new Map<string, FirstRecord>();
  function identity(match: FirstRecord): string | null {
    const n = Number(match.matchNumber);
    const series = match.series == null && level === "qual" ? 0 : Number(match.series);
    if (!Number.isInteger(n) || n <= 0 || !Number.isInteger(series) || series < 0 ||
        (level === "playoff" && series <= 0)) return null;
    return `${series}|${n}`;
  }
  function counts(rows: FirstRecord[]) {
    const map = new Map<string, number>();
    for (const row of rows) {
      const key = identity(row);
      if (key != null) map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }
  const scheduleCounts = counts(scheduled), resultCounts = counts(results);
  function keyFor(match: FirstRecord) {
    const key = identity(match);
    if (key != null && (scheduleCounts.get(key) ?? 0) <= 1 && (resultCounts.get(key) ?? 0) <= 1)
      return "identity:" + key;
    return "roster:" + matchMergeKey(match);
  }
  for (const match of scheduled) {
    const key = keyFor(match);
    merged.set(key, { ...match, tournamentLevel: match.tournamentLevel ?? level });
  }
  for (const match of results) {
    const key = keyFor(match);
    merged.set(key, { ...(merged.get(key) ?? {}), ...match, tournamentLevel: match.tournamentLevel ?? level });
  }
  return [...merged.values()];
}

/** All official matches, with safely attached recordings. Team history keeps
 * its existing filter; event search passes null and sees the entire event. */
export function buildEventMatches(matchesForEvent: FirstRecord[], published: PublishedRow[], teamNumber: number | null) {
  const normalized = matchesForEvent.map(normalizeMatch);
  const candidates = normalized.map(match => published.filter(row => matchesPublishedIdentity(row, match)));
  const candidateUses = new Map<PublishedRow, number>();
  for (const rows of candidates) for (const row of rows)
    candidateUses.set(row, (candidateUses.get(row) ?? 0) + 1);
  const attached = new Set<PublishedRow>();
  function videosFor(row: PublishedRow) {
    return row.ftc_match_videos.map(v => ({
      youtubeVideoId: v.youtube_video_id, startSeconds: v.start_seconds, youtubeUrl: v.youtube_url,
    })).sort((a,b) => a.youtubeVideoId.localeCompare(b.youtubeVideoId) || a.startSeconds-b.startSeconds);
  }
  const matches = normalized.map((match, i) => {
    const rows = candidates[i];
    const row = rows.length === 1 && candidateUses.get(rows[0]) === 1 ? rows[0] : null;
    if (row) attached.add(row);
    return { ...match, videos: row ? videosFor(row) : [], awaitingFirst: false, unknownTeams: [] as FirstRecord[] };
  }).filter(match => teamNumber === null || [...match.redTeams, ...match.blueTeams].some(team => Number(team.teamNumber) === teamNumber));

  for (const row of published) {
    if (attached.has(row) || !row.ftc_match_videos.length ||
        (teamNumber !== null && !row.ftc_match_teams.some(t => Number(t.team_number) === teamNumber))) continue;
    if (!["qualification", "playoff"].includes(row.match_phase)) continue;
    const teams = row.ftc_match_teams.map(t => ({ teamNumber: t.team_number, alliance: t.alliance, station: t.station }));
    // A recording whose identity cannot be attached is not presented as an
    // official match result. Keep it accessible in the awaiting-FIRST group.
    matches.push({
      matchNumber: row.match_number, firstSeries: row.first_series ?? 0,
      description: "", tournamentLevel: row.match_phase === "playoff" ? "playoff" : "qual",
      startTime: null, scoreRedFinal: null, scoreBlueFinal: null,
      redTeams: teams.filter(t => t.alliance === "red"), blueTeams: teams.filter(t => t.alliance === "blue"),
      unknownTeams: teams.filter(t => t.alliance !== "red" && t.alliance !== "blue"),
      awaitingFirst: true, videos: videosFor(row),
    });
  }
  const isPlayoff = (match: {tournamentLevel: string}) => match.tournamentLevel.toLowerCase() === "playoff";
  matches.sort((a, b) => Number(isPlayoff(a)) - Number(isPlayoff(b))
    || (isPlayoff(a) ? a.firstSeries - b.firstSeries : 0)
    || a.matchNumber - b.matchNumber);
  return matches;
}
