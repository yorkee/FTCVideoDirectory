import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Clock3, ExternalLink, MapPin, RefreshCw, Trophy } from 'lucide-react';
import { hasSupabaseConfig, supabase } from './lib/supabase';
import type { Team } from './types';
import EventVideos from './components/events/EventVideos';

type FirstRecord = Record<string, unknown>;
type Match = {
  matchNumber: number;
  firstSeries?: number;
  videos?: { youtubeVideoId: string; startSeconds: number; youtubeUrl: string }[];
  description: string;
  tournamentLevel: string;
  startTime: string | null;
  scoreRedFinal: number | null;
  scoreBlueFinal: number | null;
  redTeams: FirstRecord[];
  blueTeams: FirstRecord[];
};
type TeamEvent = { event: FirstRecord & { youtubeUrl?: string | null; youtubeVerified?: boolean }; matches: Match[]; hasMatchVideos?: boolean };
type HistoryResponse = { success: boolean; season: number; teamNumber: number; events: TeamEvent[]; error?: string };

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}
function dateRange(event: FirstRecord): string {
  function format(value: unknown): string {
    const raw = text(value);
    // FIRST may return either a calendar date or an ISO date-time.
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T| )/.exec(raw);
    if (!match) return '';

    const [, year, month, day] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day), 12);
    if (
      date.getFullYear() !== Number(year) ||
      date.getMonth() !== Number(month) - 1 ||
      date.getDate() !== Number(day)
    ) {
      return '';
    }

    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  const start = format(event.dateStart);
  const end = format(event.dateEnd);

  if (!start) return end;
  return end && end !== start ? `${start} – ${end}` : start;
}
function teamList(teams: FirstRecord[], teamNumber: number) {
  const numbers = teams.map(team => Number(team.teamNumber ?? team.team ?? 0)).filter(Boolean);
  if (!numbers.length) return 'Alliance details pending';
  return numbers.map((number, index) => <span key={index}>{index > 0 && ' · '}{number === teamNumber ? <strong className="current-team-number">#{number}</strong> : `#${number}`}</span>);
}
function isPlayed(match: Match): boolean {
  return match.scoreRedFinal !== null && match.scoreBlueFinal !== null;
}

export default function TeamMatchHistory({ team }: { team: Team }) {
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<Record<string, string>>({});
  async function copyVideo(url: string) {
    try { await navigator.clipboard.writeText(url); setCopyFeedback(prev => ({ ...prev, [url]: 'Copied!' })); }
    catch { setCopyFeedback(prev => ({ ...prev, [url]: 'Select and copy the URL manually' })); }
  }

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [eventLoading, setEventLoading] = useState<Record<string, boolean>>({});
  const [eventErrors, setEventErrors] = useState<Record<string, string>>({});
  const versionRef = useRef(0);
  const controllersRef = useRef(new Set<AbortController>());
  const inFlightRef = useRef(new Map<string, Promise<void>>());
  const loadedRef = useRef(new Set<string>());

  function abortPending() {
    for (const controller of controllersRef.current) controller.abort();
    controllersRef.current.clear();
    inFlightRef.current.clear();
    loadedRef.current.clear();
  }

  async function loadEvent(eventCode: string, version: number): Promise<void> {
    if (!supabase || version !== versionRef.current || loadedRef.current.has(eventCode)) return;
    const existing = inFlightRef.current.get(eventCode);
    if (existing) return existing;
    const controller = new AbortController();
    controllersRef.current.add(controller);
    setEventLoading(prev => ({ ...prev, [eventCode]: true }));
    setEventErrors(prev => ({ ...prev, [eventCode]: '' }));
    const request = (async () => {
      try {
        const { data, error: invokeError } = await supabase!.functions.invoke('get-ftc-team-matches', {
          body: { teamNumber: team.team_number, seasonYear: team.season_year, mode: 'event', eventCode },
          signal: controller.signal,
        });
        if (invokeError) throw invokeError;
        const result = data as HistoryResponse;
        if (!result?.success) throw new Error(result?.error || 'Event matches could not be loaded.');
        const detail = result.events.find(item => text(item.event.code) === eventCode);
        if (!detail) throw new Error('Event results were not returned.');
        if (version !== versionRef.current) return;
        const hasVideos = detail.matches.some(match => (match.videos?.length ?? 0) > 0);
        loadedRef.current.add(eventCode);
        setHistory(prev => prev ? {
          ...prev,
          events: prev.events.map(item =>
            text(item.event.code) === eventCode ? { ...detail, hasMatchVideos: hasVideos } : item),
        } : prev);
        // Preserve an explicit user choice while automatically expanding video-bearing events.
        setExpanded(prev => Object.prototype.hasOwnProperty.call(prev, eventCode)
          ? prev : { ...prev, [eventCode]: hasVideos });
      } catch (e) {
        if (version === versionRef.current && !controller.signal.aborted) {
          setEventErrors(prev => ({
            ...prev, [eventCode]: e instanceof Error ? e.message : 'Could not load event matches.',
          }));
        }
      } finally {
        controllersRef.current.delete(controller);
        if (version === versionRef.current) {
          setEventLoading(prev => ({ ...prev, [eventCode]: false }));
        }
      }
    })();
    inFlightRef.current.set(eventCode, request);
    await request;
    if (inFlightRef.current.get(eventCode) === request) inFlightRef.current.delete(eventCode);
  }

  function toggleEvent(event: TeamEvent) {
    const code = text(event.event.code);
    if (!code) return;
    const next = !expanded[code];
    setExpanded(prev => ({ ...prev, [code]: next }));
    // No-video events stay collapsed by default, but their full FIRST history
    // is still available on demand when explicitly expanded.
    if (next && !loadedRef.current.has(code) && !inFlightRef.current.has(code)) {
      void loadEvent(code, versionRef.current);
    }
  }

  async function loadHistory() {
    const version = ++versionRef.current;
    abortPending();
    setHistory(null);
    setExpanded({});
    setEventLoading({});
    setEventErrors({});
    if (!hasSupabaseConfig || !supabase) {
      setLoading(false);
      setError('Connect the live Supabase project to load FIRST match history.');
      return;
    }
    setLoading(true);
    setError('');
    const controller = new AbortController();
    controllersRef.current.add(controller);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('get-ftc-team-matches', {
        body: { teamNumber: team.team_number, seasonYear: team.season_year, mode: 'events' },
        signal: controller.signal,
      });
      if (invokeError) throw invokeError;
      const result = data as HistoryResponse;
      if (!result?.success) throw new Error(result?.error || 'FIRST event history could not be loaded.');
      if (version !== versionRef.current) return;
      setHistory(result);

      // Gracefully handle an older deployed Edge Function until the new version ships.
      if (result.events.some(item => item.hasMatchVideos === undefined)) {
        const initialExpansion: Record<string, boolean> = {};
        for (const item of result.events) {
          const code = text(item.event.code);
          if (!code) continue;
          loadedRef.current.add(code);
          initialExpansion[code] = item.matches.some(match => (match.videos?.length ?? 0) > 0);
        }
        setExpanded(initialExpansion);
        return;
      }

      const withVideos = result.events.filter(item => item.hasMatchVideos === true);
      setEventLoading(Object.fromEntries(withVideos.map(item => [text(item.event.code), true])));
      let nextIndex = 0;
      // Four concurrent event requests, with each event appearing as soon as it finishes.
      void Promise.all(Array.from({ length: Math.min(4, withVideos.length) }, async () => {
        while (version === versionRef.current) {
          const index = nextIndex++;
          if (index >= withVideos.length) return;
          const code = text(withVideos[index].event.code);
          if (code) await loadEvent(code, version);
        }
      }));
    } catch (e) {
      if (version === versionRef.current && !controller.signal.aborted) {
        setError(e instanceof Error ? e.message : 'Match history could not be loaded. Please try again.');
      }
    } finally {
      controllersRef.current.delete(controller);
      if (version === versionRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    void loadHistory();
    return () => { versionRef.current++; abortPending(); };
  }, [team.team_number, team.season_year]);

  if (loading) return <div className="match-history-state"><span className="spinner" />Loading competitions from FIRST…</div>;
  if (error) return <div className="match-history-state"><p>{error}</p><button className="match-retry" onClick={() => void loadHistory()}><RefreshCw size={14} /> Try again</button></div>;

  const events = history?.events ?? [];
  const matchesCount = events.reduce((count, item) => count + item.matches.length, 0);

  return <section className="match-history">
    <div className="match-history-heading">
      <div><strong>Season match history</strong><small>{events.length} event{events.length === 1 ? '': 's'} · {matchesCount} match{matchesCount === 1 ? '' : 'es'} loaded</small></div>
      <button className="match-refresh" onClick={() => void loadHistory()} aria-label="Refresh match history"><RefreshCw size={14} /></button>
    </div>
    {!events.length ? <div className="match-history-empty">FIRST has not published event or match data for this team and season yet.</div> :
      events.map((item) => {
        const { event, matches } = item;
        const eventCode = text(event.code);
        const isExpanded = expanded[eventCode] === true;
        const isLoadingEvent = Boolean(eventLoading[eventCode]);
        const eventError = eventErrors[eventCode];
        const eventName = text(event.name, text(event.code, 'FTC Event'));
        const location = [text(event.venue), [text(event.city), text(event.stateprov), text(event.country)].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
        return <article className="event-history-card" key={text(event.code, eventName)}>
          <button type="button" className="event-history-top" aria-expanded={isExpanded}
            onClick={() => toggleEvent(item)}
            style={{ width: '100%', textAlign: 'left', background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer' }}>
            <div><span className="event-code">{text(event.code, 'EVENT')}</span><h3>{eventName}</h3></div>
            <span className="event-match-count">{isLoadingEvent
              ? <><span className="spinner" style={{ width: 14, height: 14, borderWidth: 2, display: 'inline-block', verticalAlign: 'middle' }} /> Loading videos…</>
              : eventError ? 'LOAD FAILED'
              : loadedRef.current.has(eventCode) ? `${matches.length} MATCH${matches.length === 1 ? '' : 'ES'}`
              : 'NO MATCH VIDEOS'} {isExpanded ? '▾' : '▸'}</span>
          </button>
          <div className="event-meta">
            {dateRange(event) && <span><CalendarDays size={13} />{dateRange(event)}</span>}
            {location && <span><MapPin size={13} />{location}</span>}
          </div>
          {isExpanded && loadedRef.current.has(eventCode) && text(event.code) && (
            <EventVideos
              event={{
                season_year: team.season_year,
                event_code: text(event.code),
                youtube_url: event.youtubeUrl ?? null,
                youtube_verified: Boolean(event.youtubeVerified),
              }}
            />
          )}
          {eventError && <div className="match-history-state"><p>{eventError}</p><button className="match-retry" onClick={() => void loadEvent(eventCode, versionRef.current)}><RefreshCw size={14} /> Try again</button></div>}
          {isExpanded && !eventError && (isLoadingEvent ? <div className="match-history-state"><span className="spinner" /> Loading match videos…</div> : !matches.length ? <p className="event-no-matches">No published matches for this team at this event yet.</p> :
            <div className="match-list">{matches.map((match, index) => {
              const played = isPlayed(match);
              const redWon = match.scoreRedFinal !== null && match.scoreBlueFinal !== null && match.scoreRedFinal > match.scoreBlueFinal;
              const blueWon = match.scoreRedFinal !== null && match.scoreBlueFinal !== null && match.scoreBlueFinal > match.scoreRedFinal;
              const thisTeamRed = match.redTeams.some(item => Number(item.teamNumber ?? item.team) === team.team_number);
              const thisTeamBlue = match.blueTeams.some(item => Number(item.teamNumber ?? item.team) === team.team_number);
              const primaryVideo = match.videos?.[0];
              return <div className={`match-row${primaryVideo ? " match-row-clickable" : ""}`} key={`${match.tournamentLevel}-${match.matchNumber}-${index}`}>
                <div className="match-label"><strong>{match.description || `${match.tournamentLevel.toLowerCase() === 'playoff' ? 'Playoff' : 'Qualification'} ${match.matchNumber}`}</strong><small>{match.startTime ? new Date(match.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</small></div>
                <div className={`match-alliance red ${thisTeamRed ? 'team-alliance' : ''} `}><span className="alliance-label">RED{redWon && <Trophy size={13} aria-label="Winning alliance" />}</span><small>{teamList(match.redTeams, team.team_number)}</small><b>{played ? match.scoreRedFinal : '—'}</b></div>
                <div className={`match-alliance blue ${thisTeamBlue ? 'team-alliance' : ''}`}><span className="alliance-label">BLUE{blueWon && <Trophy size={13} aria-label="Winning alliance" />}</span><small>{teamList(match.blueTeams, team.team_number)}</small><b>{played ? match.scoreBlueFinal : '—'}</b></div>
                {primaryVideo && <a className="match-row-overlay" href={primaryVideo.youtubeUrl} target="_blank" rel="noopener noreferrer" aria-label={`Watch ${match.description || 'match ' + match.matchNumber}`} />}
                <div className="match-video-links">
                  {(match.videos ?? []).map((video, i) => <div className="match-video-item" key={`${video.youtubeVideoId}-${video.startSeconds}`}>
                    <a href={video.youtubeUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Watch match{(match.videos?.length ?? 0) > 1 ? ` (${i + 1})` : ''}</a>
                    <div className="match-video-actions"><button type="button" onClick={() => void copyVideo(video.youtubeUrl)}>Copy link</button><details open={copyFeedback[video.youtubeUrl] === 'Select and copy the URL manually' ? true : undefined}><summary>Show URL</summary><input readOnly value={video.youtubeUrl} aria-label={`YouTube URL for recording ${i + 1}`} onFocus={e => e.currentTarget.select()} /></details></div>
                    <span className="copy-feedback" role="status">{copyFeedback[video.youtubeUrl] ?? ''}</span>
                  </div>)}
                  {!primaryVideo && <small>Video unavailable</small>}
                </div>
                {!played && <span className="match-upcoming"><Clock3 size={12} /> NOT SCORED</span>}
              </div>;
            })}</div>)}
        </article>;
      })}
    <p className="first-attribution">Match and event data provided by <a href="https://ftc-events.firstinspires.org/services/API" target="_blank" rel="noreferrer">FIRST Tech Challenge Events API <ExternalLink size={11} /></a>.</p>
  </section>;
}
