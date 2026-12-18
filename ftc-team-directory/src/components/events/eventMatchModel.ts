type FirstRecord = Record<string, unknown>;
export type EventMatch = {
  matchNumber: number;
  firstSeries: number;
  description: string;
  tournamentLevel: string;
  startTime: string | null;
  scoreRedFinal: number | null;
  scoreBlueFinal: number | null;
  redTeams: FirstRecord[];
  blueTeams: FirstRecord[];
  unknownTeams?: FirstRecord[];
  awaitingFirst?: boolean;
  videos?: {youtubeVideoId: string; startSeconds: number; youtubeUrl: string}[];
};
export type EventMatchResponse = {
  success: boolean;
  mode?: string;
  events?: {event: {code: string}; matches: EventMatch[]; matchDataWarnings?: string[]}[];
  error?: string;
};
export type VideoFilter = 'all' | 'with-video' | 'without-video';

export function matchTeamNumbers(teams: FirstRecord[]): number[] {
  return teams.map(team => Number(team.teamNumber ?? team.team))
    .filter(n => Number.isSafeInteger(n) && n > 0);
}

// Query each distinct team once; bounded IN filters keep request URLs short.
export function eventTeamNumberBatches(matches: EventMatch[]): number[][] {
  const numbers = [...new Set(matches.flatMap(match => matchTeamNumbers([
    ...match.redTeams, ...match.blueTeams, ...(match.unknownTeams ?? []),
  ])))];
  const batches: number[][] = [];
  for (let i = 0; i < numbers.length; i += 100) batches.push(numbers.slice(i, i + 100));
  return batches;
}

export function matchTeamLabels(teams: FirstRecord[], names: ReadonlyMap<number, string>) {
  return matchTeamNumbers(teams).map(number => ({number, name: names.get(number)?.trim() || ''}));
}

export async function loadEventTeamNames(matches: EventMatch[], fetchBatch: (numbers: number[]) => Promise<{team_number: number; team_name: string | null}[]>) {
  const batches = eventTeamNumberBatches(matches);
  const results = await Promise.allSettled(batches.map(async numbers => fetchBatch(numbers)));
  const names = new Map<number, string>();
  for (const result of results) {
    if (result.status === 'rejected') continue;
    for (const row of result.value) {
      if (typeof row.team_name === 'string' && row.team_name.trim()) {
        names.set(Number(row.team_number), row.team_name.trim());
      }
    }
  }
  return {names, unavailable: results.some(result => result.status === 'rejected')};
}

export function eventMatchLabel(match: EventMatch): string {
  const description = match.description.trim();
  if (description) return description;
  const playoff = match.tournamentLevel.toLowerCase() === 'playoff';
  if (!playoff) return 'Qualification ' + match.matchNumber;
  return 'Playoff match ' + (match.firstSeries > 0 && match.matchNumber === 1 ? match.firstSeries : match.matchNumber);
}

// The stored ID and start offset define the canonical deep link. Do not
// pretend the full-event stream URL is the recording of a particular match.
export function matchVideos(match: EventMatch) {
  const unique = new Map<string, {youtubeVideoId: string; startSeconds: number; youtubeUrl: string}>();
  for (const video of match.videos ?? []) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(video.youtubeVideoId) || !Number.isInteger(video.startSeconds) || video.startSeconds < 0) continue;
    const youtubeUrl = `https://www.youtube.com/watch?v=${video.youtubeVideoId}&t=${video.startSeconds}s`;
    unique.set(youtubeUrl, {...video, youtubeUrl});
  }
  return [...unique.values()];
}

export function groupEventMatches(matches: EventMatch[], filter: VideoFilter) {
  const filtered = matches.filter(match => {
    const hasVideo = matchVideos(match).length > 0;
    return filter === 'all' || (filter === 'with-video' ? hasVideo : !hasVideo);
  });
  return {
    qualifications: filtered.filter(match => match.tournamentLevel.toLowerCase() !== 'playoff'),
    playoffs: filtered.filter(match => match.tournamentLevel.toLowerCase() === 'playoff'),
  };
}
