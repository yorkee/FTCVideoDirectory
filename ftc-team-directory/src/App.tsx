import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, CircleHelp, Compass, Database, ExternalLink, Film, Heart, Search, Sparkles, X } from 'lucide-react';
import { hasSupabaseConfig, supabase } from './lib/supabase';
import { demoTeams } from './data/demoTeams';
import type { Team } from './types';
import EventSearch from './EventSearch';
import TeamMatchHistory from './TeamMatchHistory';
import posthog from './lib/posthog';
import { readDirectorySearch } from './lib/directoryLinks';

const demoMode = import.meta.env.VITE_DEMO_MODE === 'true';

const MOBILE_BREAKPOINT = '(max-width: 760px)';
const MOBILE_VISIT_KEY = 'ftc-directory-mobile-visit-count';
// Cache once per page load, including React Strict Mode's repeated initializers.
let pageMobileVisitCount: number | undefined;

function isMobileView() {
  return window.matchMedia(MOBILE_BREAKPOINT).matches;
}

function getMobileVisitCount() {
  if (!isMobileView()) return 0;
  if (pageMobileVisitCount !== undefined) return pageMobileVisitCount;
  try {
    const stored = Number(window.localStorage.getItem(MOBILE_VISIT_KEY));
    const previousCount = Number.isFinite(stored) ? Math.min(4, Math.max(0, stored)) : 0;
    const count = Math.min(4, previousCount + 1);
    window.localStorage.setItem(MOBILE_VISIT_KEY, String(count));
    return (pageMobileVisitCount = count);
  } catch {
    // Storage may be disabled: leave onboarding visible rather than breaking search.
    return (pageMobileVisitCount = 1);
  }
}


export default function App() {
  const [mobileVisits] = useState(getMobileVisitCount);
  const [isMobile, setIsMobile] = useState(isMobileView);
  const [howItWorksOpen, setHowItWorksOpen] = useState(() => !isMobileView() || mobileVisits <= 3);
  useEffect(() => {
    const media = window.matchMedia(MOBILE_BREAKPOINT);
    const handleChange = () => {
      setIsMobile(media.matches);
      if (!media.matches) setHowItWorksOpen(true);
      else if (mobileVisits > 3) setHowItWorksOpen(false);
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, [mobileVisits]);
  const [initialSearch] = useState(() => readDirectorySearch(window.location.search));
  const seasonYear = initialSearch.season;
  const seasonLabel = `${seasonYear}–${String(seasonYear + 1).slice(-2)}`;
  const [mode, setMode] = useState<'teams'|'events'>(initialSearch.mode);
  const [eventQuery,setEventQuery] = useState(initialSearch.eventQuery);
  const [exactCode,setExactCode] = useState(initialSearch.exactEventCode);
  const [query, setQuery] = useState(initialSearch.teamQuery);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);
  const [searchTrigger, setSearchTrigger] = useState(0);
  const immediateSearchRef = useRef(Boolean(initialSearch.teamQuery));
  const submitSearch = () => { immediateSearchRef.current = true; setSearchTrigger(n => n + 1); };
  const term = query.trim();
  const isNumber = /^\d+$/.test(term);

  useEffect(() => {
    if (mode !== 'teams') return;
    if (!term) { setTeams([]); setError(''); setLoading(false); return; }
    let active = true;
    const controller = new AbortController();
    const delay = immediateSearchRef.current ? 0 : 300;
    immediateSearchRef.current = false;
    const timer = window.setTimeout(async () => {
      if (!active) return;
      setLoading(true);
      setError('');
      try {
        if (hasSupabaseConfig && supabase) {
          // Filter and limit in PostgreSQL: never download the entire team directory.
          let request = supabase.from('ftc_teams').select('team_number, team_name, season_year').eq('season_year', seasonYear).limit(30);
          request = isNumber ? request.eq('team_number', Number(term)) : request.ilike('team_name', `%${term}%`);
          const { data, error: queryError } = await request.order('team_number', { ascending: true }).abortSignal(controller.signal);
          if (queryError) throw queryError;
          if (!active) return;
          const matches = (data ?? []) as Team[];
          posthog.capture('team_search_performed', { query_type: isNumber ? 'team_number' : 'team_name', result_count: matches.length });
          setTeams(matches);
          const exactMatch = matches.length === 1 && (
            isNumber
              ? matches[0].team_number === Number(term)
              : (matches[0].team_name ?? '').trim().toLowerCase() === term.toLowerCase()
          );
          setSelectedTeam(exactMatch ? matches[0] : null);
        } else if (demoMode) {
          const matches = demoTeams.filter(team => team.season_year === seasonYear && (isNumber ? String(team.team_number).includes(term) : (team.team_name ?? '').toLowerCase().includes(term.toLowerCase())));
          if (!active) return;
          posthog.capture('team_search_performed', { query_type: isNumber ? 'team_number' : 'team_name', result_count: matches.length });
          setTeams(matches);
          const exactMatch = matches.length === 1 && (
            isNumber
              ? matches[0].team_number === Number(term)
              : (matches[0].team_name ?? '').trim().toLowerCase() === term.toLowerCase()
          );
          setSelectedTeam(exactMatch ? matches[0] : null);
        } else if (active) setTeams([]);
      } catch (e) {
        if (active && !controller.signal.aborted) {
          posthog.logger.error('team_search_failed', { error_name: e instanceof Error ? e.name : 'unknown', search_mode: mode });
          setTeams([]);
          setError(e instanceof Error ? e.message : 'Search failed. Please try again.');
        }
      } finally { if (active) setLoading(false); }
    }, delay);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [term, isNumber, mode, searchTrigger, seasonYear]);

  const heading = useMemo(() => !term ? 'Find your team.' : isNumber ? `Team number ${term}` : `Results for “${term}”`, [term, isNumber]);
  const clear = () => { setQuery(''); setSelectedTeam(null); };
  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><a href="/" className="brand-home" aria-label="FTC Directory home"><img className="brand-logo" src={`${import.meta.env.BASE_URL}images/infinity-tech-white.svg`} alt="Infinity Tech" /></a><div className="brand-copy"><a className="brand-title" href="/"><strong>FTC DIRECTORY</strong></a><small>THE COMPETITION VIDEO INDEX</small><a className="brand-affiliation" href="?team_number=13684">Affiliated with Infinity Tech #13684</a></div></div>
      <div className="topbar-right"><span className="season-pill"><i />{seasonLabel} SEASON</span><a className="first-link" href="https://www.firstinspires.org/robotics/ftc" target="_blank" rel="noreferrer">About FTC <ExternalLink size={13} /></a></div>
    </header>
    <aside className="support-banner" aria-label="Support the FTC Directory">
      <p>Find this site helpful? Please consider supporting Infinity Tech #13684 with a donation.</p>
      <a href="https://gofund.me/d0091cf81" target="_blank" rel="noopener noreferrer" aria-label="Donate on GoFundMe (opens in a new tab)">
        <Heart size={16} aria-hidden="true" /> Donate on GoFundMe <ExternalLink size={12} aria-hidden="true" />
      </a>
    </aside>
    <main>
      <section aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="how-it-works-heading">
          <button type="button" className="how-it-works-toggle" aria-expanded={!isMobile || howItWorksOpen} aria-controls="how-it-works-content" onClick={() => setHowItWorksOpen(open => !open)}>
            How it works <ChevronRight className={(!isMobile || howItWorksOpen) ? 'how-it-works-chevron open' : 'how-it-works-chevron'} size={16} />
          </button>
        </h2>
        {(!isMobile || howItWorksOpen) && <div id="how-it-works-content"><div className="feature-strip"><div className="feature"><span className="feature-icon"><Search size={18} /></span><div><strong>1. Scan</strong><small>Read livestream scoreboards using OCR</small></div></div><div className="feature"><span className="feature-icon"><Database size={18} /></span><div><strong>2. Match</strong><small>Match official FTC competition data</small></div></div><div className="feature"><span className="feature-icon"><Film size={18} /></span><div><strong>3. Watch</strong><small>Jump directly to individual matches</small></div></div></div></div>}
      </section>
      <section className="hero compact-search"><div className="search-panel">{(!isMobile || mobileVisits <= 3) && <p style={{ fontSize: '1.1rem', fontWeight: 500, lineHeight: 1.5, opacity: 1, margin: '0 0 1rem' }}>Quickly find FTC match videos by team number or name. Jump directly to matches without searching through hours of livestreams.</p>}<div className="search-modes" aria-label="Search mode"><button aria-pressed={mode==='teams'} onClick={()=>{if(mode!=='teams')posthog.capture('search_mode_changed',{mode:'teams'});setMode('teams');setSelectedTeam(null);}}>Teams</button><button aria-pressed={mode==='events'} onClick={()=>{if(mode!=='events')posthog.capture('search_mode_changed',{mode:'events'});setMode('events');setSelectedTeam(null);}}>Events</button></div>{mode==='events' ? <><div className="search-label"><span>EVENT DIRECTORY</span><span className="search-hint">Search by code, name or location</span></div><div className="search-box"><Search size={21}/><input value={eventQuery} onChange={e=>{setExactCode(false);setEventQuery(e.target.value);}} placeholder="Try Michigan Qualifier or USMIROQ" aria-label="Search FTC events"/>{eventQuery && <button className="clear-button" aria-label="Clear event search" onClick={()=>{setExactCode(false);setEventQuery('');}}><X size={18}/></button>}</div></> : <><div className="search-label"><span>TEAM DIRECTORY</span><span className="search-hint">Search by team name or number</span></div><div className="search-box"><Search size={21} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Try “13684” or “Infinity Tech”" onKeyDown={e => { if (e.key === 'Enter') submitSearch(); }} aria-label="Search by FTC team name or number" />{query && <button className="clear-button" onClick={clear} aria-label="Clear search"><X size={18} /></button>}<span className="search-shortcut">↵</span></div><div className="search-foot"><span><Sparkles size={13} /> Search across this season</span><span>{term ? (isNumber ? 'TEAM NUMBER' : 'TEAM NAME') : 'START TYPING TO SEARCH'}</span></div></>}</div>
      </section>
      {mode==='events' ? <EventSearch query={eventQuery} season={seasonYear} exactCode={exactCode}/> : <section className="content-section"><div className="section-heading"><div><div className="eyebrow dark"><b />TEAM EXPLORER</div><h2>{heading}</h2></div>{term && <span className="result-count">{loading ? 'SEARCHING…' : `${teams.length} MATCH${teams.length === 1 ? '' : 'ES'}`}</span>}</div>
        {!term ? <div className="start-state"><div className="start-icon"><Compass size={25} /></div><div><strong>Your next match starts here.</strong><p>Enter a team name or number above to explore the directory.</p></div><div className="start-decoration">FTC<span>✳</span></div></div>
          : loading ? <div className="loading-state"><span className="spinner" />Searching teams…</div>
            : error ? <div className="empty-state"><div className="empty-icon"><CircleHelp size={25} /></div><h3>We couldn't complete that search.</h3><p>{error}</p><button className="text-button" onClick={submitSearch}>Try again <ArrowRight size={15} /></button></div>
              : teams.length ? <>{demoMode && !hasSupabaseConfig && <div className="demo-banner">DEMO PREVIEW <span>Sample teams are illustrative, not live FIRST records.</span></div>}<div className="team-grid">{teams.map(team => <button className="team-card" key={team.team_number} onClick={() => { posthog.capture('team_selected', { team_number: team.team_number, season_year: team.season_year }); setSelectedTeam(team); }}><div className="card-top"><span className="team-number">#{team.team_number}</span><span className="card-arrow"><ArrowRight size={16} /></span></div>
                <div className="team-identity">
                  <h3>#{team.team_number}</h3>
                  <h3>{team.team_name || `FTC Team ${team.team_number}`}</h3>
                </div>
                <div className="card-bottom"><span><Film size={14} /> Competition videos</span><span className="view-link">VIEW TEAM <ChevronRight size={13} /></span></div></button>)}</div></>
                : <div className="empty-state"><div className="empty-icon"><Database size={25} /></div><h3>{hasSupabaseConfig ? 'No teams found yet.' : 'The directory is getting ready.'}</h3><p>{hasSupabaseConfig ? 'No matching teams are in the selected-season directory. Team data will appear here once the FIRST sync is complete.' : 'Connect the Supabase project to search the live team directory. You can still explore the interface in demo mode.'}</p>{hasSupabaseConfig && <button className="text-button" onClick={clear}>Clear search <ArrowRight size={15} /></button>}</div>}
      </section>}


    </main>
    <footer className="footer"><span>FTC DIRECTORY <i>·</i> COMMUNITY BUILT</span><span>FIRST® Tech Challenge is a program of FIRST. This is an independent community project.</span></footer>
    {mode==='teams' && selectedTeam && <div className="modal-backdrop" onClick={() => setSelectedTeam(null)}><div className="team-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onClick={e => e.stopPropagation()}><button className="modal-close" onClick={() => setSelectedTeam(null)} aria-label="Close"><X size={19} /></button><span className="modal-kicker">FTC TEAM · {seasonYear}–{seasonYear + 1}</span><div className="modal-number">#{selectedTeam.team_number}</div><h2 id="modal-title">{selectedTeam.team_name || `FTC Team ${selectedTeam.team_number}`}</h2><div className="modal-divider" /><TeamMatchHistory team={selectedTeam} /><button className="modal-done" onClick={() => setSelectedTeam(null)}>Back to search</button></div></div>}
  </div>;
}
