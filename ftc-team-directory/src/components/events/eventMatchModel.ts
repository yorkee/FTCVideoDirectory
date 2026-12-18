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
