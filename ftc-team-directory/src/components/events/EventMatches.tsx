import { useEffect, useState } from 'react';
import { Clock3, ExternalLink, RefreshCw, Trophy } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import posthog from '../../lib/posthog';
import { teamSearchHref } from '../../lib/directoryLinks';
import type { EventRow } from './types';
import { eventMatchLabel, groupEventMatches, loadEventTeamNames, matchTeamLabels, matchVideos, type EventMatch, type EventMatchResponse, type VideoFilter } from './eventMatchModel';

function TeamList({teams, names, season}: {teams: Record<string, unknown>[]; names: ReadonlyMap<number, string>; season: number}) {
  const labels = matchTeamLabels(teams, names);
  if (!labels.length) return <span>—</span>;
  return <ul className="event-match-teams">
    {labels.map(({number, name}, index) => <li key={`${number}-${index}`}>
      <a className="event-match-team-link" href={teamSearchHref(number, season)} aria-label={`View team #${number}${name ? `, ${name}` : ''}`}>
        <span className="event-match-team-number">#{number}</span>
        {name && <span className="event-match-team-name">{name}</span>}
      </a>
    </li>)}
  </ul>;
}

export default function EventMatches({event}: {event: EventRow}) {
  const [matches, setMatches] = useState<EventMatch[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [teamNames, setTeamNames] = useState<ReadonlyMap<number, string>>(new Map());
  const [teamNamesUnavailable, setTeamNamesUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<VideoFilter>('all');
  const [copied, setCopied] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError('');
    setWarnings([]);
    setMatches([]);
    setTeamNames(new Map());
    setTeamNamesUnavailable(false);
    setFilter('all');
    setCopied('');
    void (async () => {
      try {
        if (!supabase) throw new Error('Connect Supabase to load event matches.');
        const {data, error: invokeError} = await supabase.functions.invoke('get-ftc-team-matches', {
          body: {mode: 'event-all', eventCode: event.event_code, seasonYear: event.season_year},
          signal: controller.signal,
        });
        if (invokeError) throw invokeError;
        const response = data as EventMatchResponse;
        if (!response?.success || response.mode !== 'event-all') {
          throw new Error(response?.error || 'Full event match results are unavailable. Please try again.');
        }
        const detail = response.events?.find(item => item.event.code === event.event_code);
        if (!detail || !Array.isArray(detail.matches)) throw new Error('No event match results were returned.');
        if (!active) return;
        setMatches(detail.matches);
        setWarnings(detail.matchDataWarnings ?? []);
        setLoading(false);

        // Team names enrich the official match data, never gate it. Look up
        // only participating teams in the same season as this event.
        const client = supabase;
        const {names, unavailable} = await loadEventTeamNames(detail.matches, async numbers => {
          const {data: rows, error: lookupError} = await client.from('ftc_teams')
            .select('team_number,team_name')
            .eq('season_year', event.season_year)
            .in('team_number', numbers)
            .abortSignal(controller.signal);
          if (lookupError) throw lookupError;
          return rows ?? [];
        });
        if (!active) return;
        setTeamNames(names);
        setTeamNamesUnavailable(unavailable);
      } catch (e) {
        if (active && !controller.signal.aborted) setError(e instanceof Error ? e.message : 'Could not load event matches.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {active = false; controller.abort();};
  }, [event.event_code, event.season_year, retry]);

  const official = matches.filter(match => !match.awaitingFirst);
  const withVideo = official.filter(match => matchVideos(match).length > 0).length;
  const waiting = matches.filter(match => match.awaitingFirst);
  const groups = groupEventMatches(official, filter);
  const track = (match: EventMatch, action: string) => posthog.capture(action, {
    event_code: event.event_code, season_year: event.season_year,
    tournament_level: match.tournamentLevel, match_number: match.matchNumber,
    first_series: match.firstSeries,
  });

  async function copyLink(match: EventMatch, url: string) {
    track(match, 'event_match_video_link_copied');
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
    } catch {
      // If clipboard access is unavailable, clicking the adjacent link still
      // opens the video at the exact match timestamp.
      setCopied('unavailable:' + url);
    }
  }

  function matchRow(match: EventMatch, index: number) {
    const videos = matchVideos(match);
    const played = match.scoreRedFinal !== null && match.scoreBlueFinal !== null;
    const redWon = played && Number(match.scoreRedFinal) > Number(match.scoreBlueFinal);
    const blueWon = played && Number(match.scoreBlueFinal) > Number(match.scoreRedFinal);
    const label = eventMatchLabel(match);
    return (
      <div className="event-match-table-row" role="row" key={`${match.tournamentLevel}-${match.firstSeries}-${match.matchNumber}-${index}`}>
        <div className="event-match-name" role="cell">
          <strong>{label}</strong>
          {!played && !match.awaitingFirst && <small><Clock3 size={12} /> Not scored</small>}
          {match.awaitingFirst && <small>Awaiting FIRST match identity</small>}
          {!!match.unknownTeams?.length && <div className="event-match-unknown-teams"><small>Teams (alliances pending)</small><TeamList teams={match.unknownTeams} names={teamNames} season={event.season_year} /></div>}
        </div>
        <div className="event-match-alliance event-match-red" role="cell">
          <span className="event-match-mobile-label">Red</span>
          <TeamList teams={match.redTeams} names={teamNames} season={event.season_year} />
          <strong>{played ? match.scoreRedFinal : '—'}{redWon && <Trophy size={13} aria-label="Winning alliance" />}</strong>
        </div>
        <div className="event-match-alliance event-match-blue" role="cell">
          <span className="event-match-mobile-label">Blue</span>
          <TeamList teams={match.blueTeams} names={teamNames} season={event.season_year} />
          <strong>{played ? match.scoreBlueFinal : '—'}{blueWon && <Trophy size={13} aria-label="Winning alliance" />}</strong>
        </div>
        <div className="event-match-recordings" role="cell">
          {videos.length ? videos.map((video, i) => <div key={video.youtubeUrl} className="event-match-video">
            <a href={video.youtubeUrl} target="_blank" rel="noopener noreferrer"
              aria-label={`Watch ${label}${videos.length > 1 ? ' recording ' + (i + 1) : ''}`}
              onClick={() => track(match, 'event_match_video_clicked')}>
              <ExternalLink size={13} /> Watch{videos.length > 1 ? ' ' + (i + 1) : ' match'}
            </a>
            <button type="button" onClick={() => void copyLink(match, video.youtubeUrl)}
              aria-label={`Copy link for ${label}${videos.length > 1 ? ' recording ' + (i + 1) : ''}`} className="event-match-copy">
              {copied === video.youtubeUrl ? 'Copied!' : 'Copy'}
            </button>
            {copied === 'unavailable:' + video.youtubeUrl && <input readOnly value={video.youtubeUrl} aria-label="Copy this recording URL" onFocus={e => e.currentTarget.select()} />}
          </div>) : <span className="event-match-no-video">Video unavailable</span>}
        </div>
      </div>
    );
  }

  function matchTable(rows: EventMatch[], heading: string) {
    if (!rows.length) return null;
    return <section className="event-match-group" key={heading}>
      <h4>{heading} <small>{rows.length}</small></h4>
      <div className="event-match-table" role="table" aria-label={heading}>
        <div className="event-match-table-header" role="row">
          <span role="columnheader">Match</span><span role="columnheader">Red alliance / score</span>
          <span role="columnheader">Blue alliance / score</span><span role="columnheader">Recording</span>
        </div>
        {rows.map(matchRow)}
      </div>
    </section>;
  }

  return <section className="match-history event-matches" aria-label="Event matches">
    <div className="match-history-heading">
      <div>
        <strong>Event matches</strong>
        {!loading && !error && <small>{official.length} official {official.length === 1 ? 'match' : 'matches'} · {withVideo} with video</small>}
      </div>
      <button type="button" className="match-refresh" disabled={loading} onClick={() => setRetry(n => n + 1)} aria-label="Refresh event matches"><RefreshCw size={16} /></button>
    </div>
    {loading ? <div className="match-history-state" role="status"><span className="spinner" /> Loading FIRST schedule and results…</div>
      : error ? <div className="match-history-state" role="alert"><p>{error}</p><button className="match-retry" onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /> Try again</button></div>
      : <>
        {warnings.length > 0 && <p className="event-match-warning" role="status">Some FIRST schedule or result data is unavailable. Showing available matches and recordings. Refresh to retry.</p>}
        {teamNamesUnavailable && <p className="event-match-warning" role="status">Some team names could not be loaded. Team numbers, scores and recording links are still available.</p>}
        {!!official.length && <div className="event-match-filters" aria-label="Filter event matches">
          {([
            ['all', 'All matches', official.length],
            ['with-video', 'With video', withVideo],
            ['without-video', 'Missing video', official.length - withVideo],
          ] as const).map(([value, label, count]) => <button type="button" key={value} aria-pressed={filter === value}
            onClick={() => setFilter(value)}>{label} <span>{count}</span></button>)}
        </div>}
        {matchTable(groups.qualifications, 'Qualifications')}
        {matchTable(groups.playoffs, 'Playoffs & finals')}
        {!groups.qualifications.length && !groups.playoffs.length &&
          <div className="match-history-empty">{official.length ? 'No matches match this filter.' : warnings.length ? 'FIRST match data could not be loaded in full.' : 'No matches published by FIRST for this event yet.'}</div>}
        {waiting.length > 0 && filter !== 'without-video' && matchTable(waiting, 'Indexed recordings awaiting FIRST identity')}
        <p className="first-attribution">Match data from <a href="https://ftc-events.firstinspires.org/services/API" target="_blank" rel="noreferrer">FIRST Tech Challenge Events API <ExternalLink size={11} /></a>.</p>
      </>}
  </section>;
}
