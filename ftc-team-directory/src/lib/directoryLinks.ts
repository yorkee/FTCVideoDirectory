export const DEFAULT_DIRECTORY_SEASON = 2026;

function withSeason(params: URLSearchParams, season: number): string {
  if (season !== DEFAULT_DIRECTORY_SEASON) params.set('season', String(season));
  return `?${params.toString()}`;
}

export function teamSearchHref(teamNumber: number, season = DEFAULT_DIRECTORY_SEASON): string {
  return withSeason(new URLSearchParams({team_number: String(teamNumber)}), season);
}

export function eventSearchHref(eventCode: string, season = DEFAULT_DIRECTORY_SEASON): string {
  return withSeason(new URLSearchParams({event: eventCode}), season);
}

export function readDirectorySearch(search: string) {
  const params = new URLSearchParams(search);
  const eventCode = (params.get('event') ?? params.get('event_code') ?? '').trim();
  const eventQuery = eventCode || (params.get('event_search') ?? '').trim();
  const teamQuery = params.get('team_number')?.trim() || params.get('team_name')?.trim() || '';
  const rawSeason = params.get('season') ?? '';
  const season = /^\d{4}$/.test(rawSeason) && Number(rawSeason) > 0 ? Number(rawSeason) : DEFAULT_DIRECTORY_SEASON;
  const mode: 'teams' | 'events' = params.has('event') || params.has('event_code') || params.has('event_search') ? 'events' : 'teams';
  return {mode, eventQuery, exactEventCode: Boolean(eventCode), teamQuery, season};
}
