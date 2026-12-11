import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const FIRST_BASE_URL = "https://ftc-api.firstinspires.org/v2.0";
const ALLOWED_SEASONS = new Set([2026]);
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type FirstRecord = Record<string, unknown>;
type EventRow = {
  event_code: string;
  season_year: number;
  event_name: string;
  date_start: string | null;
  date_end: string | null;
  venue: string | null;
  city: string | null;
  state_prov: string | null;
  country: string | null;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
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
async function firstGet(path: string, headers: HeadersInit) {
  const response = await fetch(`${FIRST_BASE_URL}/${path}`, { headers, signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    const retryAfter = response.headers.get("Retry-After");
    throw new Error(`FIRST API returned HTTP ${response.status}${retryAfter ? ` (Retry-After: ${retryAfter})` : ""}.`);
  }
  return await response.json();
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
function mergeScheduleAndResults(schedulePayload: FirstRecord, resultPayload: FirstRecord, level: string): FirstRecord[] {
  const scheduled = Array.isArray(schedulePayload.schedule) ? schedulePayload.schedule as FirstRecord[] : [];
  const results = Array.isArray(resultPayload.matches) ? resultPayload.matches as FirstRecord[] : [];
  const merged = new Map<string, FirstRecord>();
  for (const match of scheduled) {
    const key = matchMergeKey(match);
    merged.set(key, { ...match, tournamentLevel: match.tournamentLevel ?? level });
  }
  for (const match of results) {
    const key = matchMergeKey(match);
    merged.set(key, { ...(merged.get(key) ?? {}), ...match, tournamentLevel: match.tournamentLevel ?? level });
  }
  return [...merged.values()];
}
function getEventStreamUrl(event: FirstRecord): string | null {
  // FIRST's Event schema exposes liveStreamUrl and may also provide webcasts.
  // Prefer the explicitly designated live stream, then the first webcast.
  const liveStreamUrl = text(event.liveStreamUrl);
  if (liveStreamUrl) return liveStreamUrl;
  const webcasts = Array.isArray(event.webcasts) ? event.webcasts : [];
  for (const webcast of webcasts) {
    const url = text(webcast);
    if (url) return url;
  }
  return null;
}
function toEventRow(event: FirstRecord, seasonYear: number): EventRow | null {
  const eventCode = text(event.code);
  const eventName = text(event.name);
  if (!eventCode || !eventName) return null;
  return {
    event_code: eventCode,
    season_year: seasonYear,
    event_name: eventName,
    date_start: text(event.dateStart),
    date_end: text(event.dateEnd),
    venue: text(event.venue),
    city: text(event.city),
    state_prov: text(event.stateprov),
    country: text(event.country),
  };
}
function parseIsoDuration(value: string): number {
  const match = value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (!match) return 0;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}
function meaningfulTokens(value: string): string[] {
  const ignored = new Set(["first", "tech", "challenge", "ftc", "robotics", "robot", "2026", "2027", "2026-2027", "event", "qualifier", "qualification", "tournament", "the", "and"]);
  return [...new Set(value.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(token => token.length > 2 && !ignored.has(token)))];
}
function youtubeVideoUrl(value: string): string | null {
  try {
    const u = new URL(value.replace(/&amp;/g, "&"));
    if (u.protocol !== "https:") return null;
    const id = u.hostname === "youtu.be" ? u.pathname.split("/")[1] :
      ["youtube.com","www.youtube.com","m.youtube.com","www.youtube-nocookie.com"].includes(u.hostname) ?
      (u.pathname === "/watch" ? u.searchParams.get("v") : /^\/(?:live|embed)\//.test(u.pathname) ? u.pathname.split("/")[2] : null) : null;
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? "https://www.youtube.com/watch?v="+id : null;
  } catch { return null; }
}
function providerUrl(event: EventRow, value: string): string | null {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.hostname !== "fimav.us" || u.port || u.username || u.password) return null;
    if (u.pathname.toLowerCase() !== ("/live/"+event.season_year+"/"+event.event_code).toLowerCase()) return null;
    return u.origin+u.pathname;
  } catch { return null; }
}
async function pageHtml(url: string): Promise<string> {
  const r = await fetch(url, {redirect:"error",signal:AbortSignal.timeout(10000)});
  return r.ok ? await r.text() : "";
}
function extractRecordings(html:string): Array<{url:string;kind:string}> {
  const found = new Map<string,{url:string;kind:string}>();
  for (const m of html.matchAll(/<(?:a|iframe)\b[^>]*(?:href|src)\s*=\s*["']([^"']+)["'][^>]*>(?:([^<]*)<\/a>)?/gi)) {
    const url=youtubeVideoUrl(m[1]); if(!url) continue;
    const label=(m[2]??"")+" "+m[0];
    const kind=/practice|inspection/i.test(label)?"practice":/day\s*\d|competition|qualification|playoff/i.test(label)?"competition":"unknown";
    const old=found.get(url); if(!old || old.kind==="unknown") found.set(url,{url,kind});
  }
  return [...found.values()];
}
async function discoverOfficialRecordings(event: EventRow, apiUrl: string|null): Promise<Array<{url:string;kind:string}>> {
  const direct=apiUrl && youtubeVideoUrl(apiUrl);
  if(direct) return [{url:direct,kind:"unknown"}];
  const page=await pageHtml("https://ftc-events.firstinspires.org/"+event.season_year+"/"+encodeURIComponent(event.event_code));
  const directLinks=extractRecordings(page);
  const provider=(apiUrl && providerUrl(event,apiUrl)) || [...page.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map(m=>providerUrl(event,m[1])).find(Boolean);
  if(!provider) return directLinks;
  try { return [...directLinks,...extractRecordings(await pageHtml(provider))]; }
  catch(e) {console.error("Official provider fetch failed",e);return directLinks;}
}

async function discoverYoutubeUrl(event: EventRow, apiKey: string): Promise<string | null> {
  // Qualifier/tournament are intentionally ignored, so city and state provide
  // useful matching tokens for events such as "Athens Qualifier".
  const eventTokens = meaningfulTokens([event.event_name, event.city, event.state_prov].filter(Boolean).join(" "));
  if (!eventTokens.length) return null;

  const query = [event.event_name, event.city, event.state_prov, "FIRST Tech Challenge FTC"].filter(Boolean).join(" ");
  const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
  searchUrl.search = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoDuration: "long",
    maxResults: "25",
    q: query,
    key: apiKey,
  }).toString();

  const searchResponse = await fetch(searchUrl);
  if (!searchResponse.ok) throw new Error(`YouTube search returned HTTP ${searchResponse.status}.`);
  const searchPayload = await searchResponse.json();
  const ids = (Array.isArray(searchPayload.items) ? searchPayload.items : [])
    .map((item: FirstRecord) => text((item.id as FirstRecord | undefined)?.videoId))
    .filter((id: string | null): id is string => Boolean(id));
  if (!ids.length) return null;

  const videosUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
  videosUrl.search = new URLSearchParams({
    part: "snippet,contentDetails",
    id: ids.join(","),
    key: apiKey,
  }).toString();
  const videosResponse = await fetch(videosUrl);
  if (!videosResponse.ok) throw new Error(`YouTube video lookup returned HTTP ${videosResponse.status}.`);
  const videosPayload = await videosResponse.json();
  const candidates = (Array.isArray(videosPayload.items) ? videosPayload.items : [])
    .map((video: FirstRecord) => {
      const snippet = (video.snippet ?? {}) as FirstRecord;
      const title = text(snippet.title) ?? "";
      const description = text(snippet.description) ?? "";
      const content = (video.contentDetails ?? {}) as FirstRecord;
      const duration = parseIsoDuration(String(content.duration ?? ""));
      const titleTokens = new Set(meaningfulTokens(title));
      const descriptionTokens = new Set(meaningfulTokens(description));
      const titleOverlap = eventTokens.filter(token => titleTokens.has(token)).length;
      const descriptionOverlap = eventTokens.filter(token => descriptionTokens.has(token)).length;
      // Prefer event names in the title, but allow a match in the description
      // when a video title is generic (for example, "FTC Match Replay").
      const score = titleOverlap / eventTokens.length + (descriptionOverlap / eventTokens.length) * 0.25;
      return { id: text(video.id), score, titleOverlap, duration };
    })
    .filter((video: { id: string | null; score: number; titleOverlap: number; duration: number }) =>
      video.id && video.duration >= 7200 && (video.titleOverlap > 0 || video.score >= 0.5))
    .sort((a: { score: number }, b: { score: number }) => b.score - a.score);

  return candidates.length ? `https://www.youtube.com/watch?v=${candidates[0].id}` : null;
}

Deno.serve(async (req: Request) => {
  const requestStart = performance.now();
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: { ...corsHeaders, "Access-Control-Max-Age": "86400" },
  });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed." }, 405);

  try {
    const username = Deno.env.get("FIRST_API_USERNAME");
    const token = Deno.env.get("FIRST_API_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!username || !token) throw new Error("FIRST API credentials are not configured on this Edge Function.");
    if (!supabaseUrl || !secretKeysRaw) throw new Error("Supabase server environment configuration is missing.");

    const secretKeys = JSON.parse(secretKeysRaw);
    const serviceKey = secretKeys["default"];
    if (!serviceKey) throw new Error("Default Supabase secret key is unavailable to this function.");
    const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const body = await req.json();
    const teamNumber = Number(body.teamNumber);
    const seasonYear = Number(body.seasonYear);
    // Older clients can still request the complete history without specifying a mode.
    const mode = body.mode === "known-events" || body.mode === "events" || body.mode === "event" ? body.mode : "all";
    if (!Number.isInteger(teamNumber) || teamNumber < 1 || teamNumber > 99999) {
      return json({ success: false, error: "Enter a valid FTC team number." }, 400);
    }
    if (!ALLOWED_SEASONS.has(seasonYear)) {
      return json({ success: false, error: "Match history is not enabled for that season yet." }, 400);
    }

    const authorization = `Basic ${btoa(`${username}:${token}`)}`;
    const headers = { Authorization: authorization, Accept: "application/json" };
    let sourceEvents: FirstRecord[];
    if (mode === "known-events") {
      const [mapped, indexed] = await Promise.all([
        supabase.from("ftc_team_events").select("event_code").eq("season_year", seasonYear).eq("team_number", teamNumber),
        supabase.from("ftc_matches").select("event_code,ftc_match_teams!inner(),ftc_match_videos(id)")
          .eq("season_year", seasonYear).eq("ftc_match_teams.team_number", teamNumber),
      ]);
      if (mapped.error) throw mapped.error;
      if (indexed.error) throw indexed.error;
      const codes = [...new Set([...(mapped.data ?? []).map(r => r.event_code), ...(indexed.data ?? []).map(r => r.event_code)])];
      const videos = new Set((indexed.data ?? []).filter(r => r.ftc_match_videos.length > 0).map(r => r.event_code));
      const stored = codes.length ? await supabase.from("ftc_events")
        .select("event_code,event_name,date_start,date_end,venue,city,state_prov,country,official_livestream_url,youtube_url,youtube_verified")
        .eq("season_year", seasonYear).in("event_code", codes).order("date_start").order("event_code") : {data: [], error: null};
      if (stored.error) throw stored.error;
      return json({success: true, season: seasonYear, teamNumber, events: (stored.data ?? []).map(row => ({
        event: {code: row.event_code, name: row.event_name, dateStart: row.date_start, dateEnd: row.date_end,
          venue: row.venue, city: row.city, stateprov: row.state_prov, country: row.country,
          liveStreamUrl: row.official_livestream_url, youtubeUrl: row.youtube_url, youtubeVerified: row.youtube_verified},
        matches: [], hasMatchVideos: videos.has(row.event_code),
      }))});
    }
    if (mode === "event") {
      const eventCode = text(body.eventCode);
      if (!eventCode || !/^[a-z0-9_-]{1,40}$/i.test(eventCode)) {
        return json({ success: false, error: "Enter a valid event code." }, 400);
      }
      // Never trust the client to assign an arbitrary event to a team.
      const [relationship, stored] = await Promise.all([
        supabase.from("ftc_team_events").select("event_code").eq("team_number", teamNumber)
          .eq("season_year", seasonYear).eq("event_code", eventCode).maybeSingle(),
        supabase.from("ftc_events").select("event_code,event_name,date_start,date_end,venue,city,state_prov,country,official_livestream_url")
          .eq("season_year", seasonYear).eq("event_code", eventCode).maybeSingle(),
      ]);
      if (relationship.error) throw relationship.error;
      if (stored.error) throw stored.error;
      if (!stored.data) return json({ success: false, error: "Team event not found." }, 404);
      if (!relationship.data) {
        const indexed = await supabase.from("ftc_matches").select("id,ftc_match_teams!inner()")
          .eq("season_year", seasonYear).eq("event_code", eventCode)
          .eq("ftc_match_teams.team_number", teamNumber).limit(1);
        if (indexed.error) throw indexed.error;
        if (!indexed.data?.length) return json({ success: false, error: "Team event not found." }, 404);
      }
      const row = stored.data;
      sourceEvents = [{ code: row.event_code, name: row.event_name, dateStart: row.date_start,
        dateEnd: row.date_end, venue: row.venue, city: row.city, stateprov: row.state_prov,
        country: row.country, liveStreamUrl: row.official_livestream_url }];
    } else {
      const eventPayload = await firstGet(`${seasonYear}/events?teamNumber=${teamNumber}`, headers);
      if (!Array.isArray(eventPayload.events)) throw new Error("FIRST returned an unexpected events response.");
      sourceEvents = eventPayload.events as FirstRecord[];
    }

    console.log("match_history_first_events", { teamNumber, mode, elapsedMs: Math.round(performance.now() - requestStart) });
    const eventRows = sourceEvents
      .map(event => toEventRow(event, seasonYear))
      .filter((event): event is EventRow => Boolean(event));

    if (eventRows.length && mode !== "event") {
      const { error: eventUpsertError } = await supabase.from("ftc_events").upsert(eventRows, { onConflict: "season_year,event_code" });
      if (eventUpsertError) throw new Error(`Could not save FIRST events: ${eventUpsertError.message}`);

      const mappings = eventRows.map(event => ({ team_number: teamNumber, season_year: seasonYear, event_code: event.event_code }));
      const { error: mappingError } = await supabase.from("ftc_team_events").upsert(mappings, {
        onConflict: "team_number,season_year,event_code",
        ignoreDuplicates: true,
      });
      if (mappingError) throw new Error(`Could not save team/event relationships: ${mappingError.message}`);
    }

    if (mode === "events") {
      const eventCodes = eventRows.map(row => row.event_code);
      const videoEventCodes = new Set<string>();
      if (eventCodes.length) {
        // Lightweight existence check: only matches involving this team with a published video.
        // Existing match/team/video indexes support these joins without new schema changes.
        const { data: linked, error: linkedError } = await supabase.from("ftc_matches")
          .select("event_code,ftc_match_teams!inner(),ftc_match_videos!inner()")
          .eq("season_year", seasonYear)
          .eq("ftc_match_teams.team_number", teamNumber)
          .in("event_code", eventCodes)
          .limit(1000);
        if (linkedError) throw new Error("Could not check published video availability: " + linkedError.message);
        for (const row of linked ?? []) videoEventCodes.add(row.event_code);
      }
      const availableEvents = sourceEvents.filter(event => eventRows.some(row => row.event_code === text(event.code)));
      return json({ success: true, season: seasonYear, teamNumber, events: availableEvents.map(event => ({
        event, matches: [], hasMatchVideos: videoEventCodes.has(String(event.code)),
      })) });
    }

    const youtubeApiKey = Deno.env.get("YOUTUBE_API_KEY");
    const eventCodes = [...new Set(eventRows.map(row => row.event_code))];
    const saved = eventCodes.length ? await supabase.from("ftc_events").select("event_code,youtube_url,youtube_verified,youtube_last_searched_at,event_name").eq("season_year", seasonYear).in("event_code", eventCodes) : { data: [], error: null };
    if (saved.error) throw new Error(saved.error.message);
    const savedByCode = new Map((saved.data ?? []).map(row => [row.event_code, row]));
    const discoveryJobs: Array<() => Promise<void>> = [];
    const enrichedEvents = [];

    // Fetch the team's schedule/results and attach the persisted event record.
    for (let offset = 0; offset < sourceEvents.length; offset += 2) {
      const batch = await Promise.all(sourceEvents.slice(offset, offset + 2).map(async event => {
      const eventStart = performance.now();
      const eventCode = String(event.code ?? "");
      if (!eventCode) {
        return { event, matches: [] };
      }

      const eventStreamUrl = getEventStreamUrl(event);
      const storedEvent = savedByCode.get(eventCode) as FirstRecord | undefined;
      if (storedEvent && (eventStreamUrl !== text(storedEvent.youtube_url) || !storedEvent.youtube_verified || !text(storedEvent.youtube_url))) {
        discoveryJobs.push(async () => {
        const row = eventRows.find(item => item.event_code === eventCode);
        if (row) {
          try {
            // The FIRST API's event-level Live Streams field is the strongest
            // source. Use it before scraping the event page or searching YouTube.
            const recordings = await discoverOfficialRecordings(row,eventStreamUrl);
            if(recordings.length) {
              const {error: recordingError}=await supabase.from("ftc_event_videos").upsert(recordings.map(v=>({season_year:seasonYear,event_code:eventCode,youtube_url:v.url,recording_type:v.kind,verified:true})),{onConflict:"season_year,event_code,youtube_url",ignoreDuplicates:true});
              if(recordingError) throw recordingError;
            }
            const officialUrl = recordings.find(v=>v.kind==="competition")?.url ?? recordings.find(v=>v.kind==="unknown")?.url ?? null;
            if (officialUrl && officialUrl !== text(storedEvent.youtube_url)) {
              const { error: officialUpdateError } = await supabase.from("ftc_events")
                .update({ youtube_url: officialUrl, youtube_verified: true, updated_at: new Date().toISOString() })
                .eq("season_year", seasonYear).eq("event_code", eventCode);
              if (officialUpdateError) console.error("Could not save official FIRST event video URL:", officialUpdateError.message);
            } else if (!text(storedEvent.youtube_url) && !officialUrl && youtubeApiKey) {
              // Search for event videos, not just long livestreams. Respect the
              // seven-day cooldown because this search consumes YouTube API quota.
              const lastSearched = storedEvent.youtube_last_searched_at ? new Date(String(storedEvent.youtube_last_searched_at)).getTime() : 0;
              const sevenDays = 7 * 24 * 60 * 60 * 1000;
              if (!lastSearched || Date.now() - lastSearched >= sevenDays) {
                await supabase.from("ftc_events").update({ youtube_last_searched_at: new Date().toISOString() })
                  .eq("season_year", seasonYear).eq("event_code", eventCode);
                const discoveredUrl = await discoverYoutubeUrl(row, youtubeApiKey);
                if (discoveredUrl) {
                  const { error: youtubeUpdateError } = await supabase.from("ftc_events")
                    .update({ youtube_url: discoveredUrl, youtube_verified: false, updated_at: new Date().toISOString() })
                    .eq("season_year", seasonYear).eq("event_code", eventCode)
                    .is("youtube_url", null);
                  if (youtubeUpdateError) console.error("Could not save discovered YouTube URL:", youtubeUpdateError.message);
                }
              }
            }
          } catch (youtubeError) {
            console.error("Event video discovery failed:", youtubeError instanceof Error ? youtubeError.message : youtubeError);
          }
        }
        });
      }

      const [recordingResponse, publishedResponse, matchGroups] = await Promise.all([
        supabase.from("ftc_event_videos")
        .select("youtube_url,recording_type,verified").eq("season_year", seasonYear).eq("event_code", eventCode)
        .eq("verified", true).eq("recording_type", "competition").order("youtube_url"),
        supabase.from("ftc_matches")
        .select("match_phase,match_number,first_series,ftc_match_teams(team_number,alliance,station),ftc_match_videos(youtube_video_id,start_seconds,youtube_url)")
        .eq("season_year", seasonYear).eq("event_code", eventCode),
        Promise.all(["qual", "playoff"].map(async level => {
          const [scheduleResult, matchResult] = await Promise.allSettled([
            firstGet(`${seasonYear}/schedule/${encodeURIComponent(eventCode)}?tournamentLevel=${level}`, headers),
            firstGet(`${seasonYear}/matches/${encodeURIComponent(eventCode)}?tournamentLevel=${level}`, headers),
          ]);
          for (const result of [scheduleResult, matchResult]) {
            if (result.status === "rejected") console.warn("FIRST match data unavailable", eventCode, level, result.reason);
          }
          return mergeScheduleAndResults(scheduleResult.status === "fulfilled" ? scheduleResult.value : {}, matchResult.status === "fulfilled" ? matchResult.value : {}, level);
        })),
      ]);
      const { data: recordings, error: recordingsError } = recordingResponse;
      const { data: published, error: publishedError } = publishedResponse;
      if (recordingsError) throw new Error("Could not load event recordings: " + recordingsError.message);
      const primaryRecording = recordings?.[0];
      if (publishedError) throw new Error("Could not load published matches: " + publishedError.message);
      const eventWithVideo = {
        ...event,
        youtubeUrl: primaryRecording?.youtube_url ?? text(storedEvent?.youtube_url),
        youtubeVerified: Boolean(primaryRecording || storedEvent?.youtube_verified),
      };

      const matchesForEvent = matchGroups.flat();
      const attached = new Set<NonNullable<typeof published>[number]>();
      const matches = matchesForEvent.map(match => {
        const normalized = normalizeMatch(match);
        const level = normalized.tournamentLevel.toLowerCase();
        const phase = level === "playoff" ? "playoff" : ["qual", "qualification"].includes(level) ? "qualification" : null;
        const officialTeams = [...normalized.redTeams, ...normalized.blueTeams];
        const roster = officialTeams.map(t => `${String(t.station).toLowerCase()}:${Number(t.teamNumber)}`).sort().join(",");
        const teamSet = officialTeams.map(t => Number(t.teamNumber)).sort((a,b)=>a-b).join(",");
        const displayNumber = phase === "playoff" ? Number(normalized.description.match(/(?:playoff|match)\s*#?\s*(\d+)/i)?.[1] ?? 0) : normalized.matchNumber;
        const candidates = (published ?? []).filter(row => {
          if (row.match_phase !== phase) return false;
          const teams = row.ftc_match_teams;
          const exact = row.match_number === normalized.matchNumber && row.first_series === normalized.firstSeries &&
            teams.map(t => `${t.alliance}${t.station}:${t.team_number}`).sort().join(",") === roster;
          if (exact) return true;
          if (teams.length !== 4 || officialTeams.length !== 4 || !teams.every(t => t.alliance == null && t.station == null)) return false;
          if (teams.map(t => Number(t.team_number)).sort((a,b)=>a-b).join(",") !== teamSet) return false;
          return phase === "qualification" ? row.match_number === normalized.matchNumber :
            phase === "playoff" && row.first_series === 0 && displayNumber > 0 && row.match_number === displayNumber;
        });
        if (candidates.length === 1) attached.add(candidates[0]);
        const videos = candidates.length === 1 ? candidates[0].ftc_match_videos.map(v => ({
          youtubeVideoId: v.youtube_video_id, startSeconds: v.start_seconds, youtubeUrl: v.youtube_url
        })).sort((a,b) => a.youtubeVideoId.localeCompare(b.youtubeVideoId) || a.startSeconds-b.startSeconds) : [];
        return { ...normalized, videos, awaitingFirst: false, unknownTeams: [] as FirstRecord[] };
      })
        .filter(match => [...match.redTeams, ...match.blueTeams].some(team => Number(team.teamNumber) === teamNumber))
      ;
      for (const row of published ?? []) {
        if (attached.has(row) || !row.ftc_match_videos.length || !row.ftc_match_teams.some(t => Number(t.team_number) === teamNumber)) continue;
        if (!["qualification", "playoff"].includes(row.match_phase)) continue;
        const teams = row.ftc_match_teams.map(t => ({ teamNumber: t.team_number, alliance: t.alliance, station: t.station }));
        matches.push({
          matchNumber: row.match_number,
          firstSeries: row.first_series ?? 0,
          description: "",
          tournamentLevel: row.match_phase === "playoff" ? "playoff" : "qual",
          startTime: null, scoreRedFinal: null, scoreBlueFinal: null,
          redTeams: teams.filter(t => t.alliance === "red"),
          blueTeams: teams.filter(t => t.alliance === "blue"),
          unknownTeams: teams.filter(t => t.alliance !== "red" && t.alliance !== "blue"),
          awaitingFirst: true,
          videos: row.ftc_match_videos.map(v => ({ youtubeVideoId: v.youtube_video_id, startSeconds: v.start_seconds, youtubeUrl: v.youtube_url }))
            .sort((a,b) => a.youtubeVideoId.localeCompare(b.youtubeVideoId) || a.startSeconds-b.startSeconds),
        });
      }
      matches.sort((a, b) => a.tournamentLevel.toLowerCase() === b.tournamentLevel.toLowerCase()
          ? a.firstSeries - b.firstSeries || a.matchNumber - b.matchNumber
          : a.tournamentLevel.toLowerCase() === "playoff" ? 1 : -1);
      console.log("match_history_event", { eventCode, elapsedMs: Math.round(performance.now() - eventStart) });
      return { event: eventWithVideo, matches };
      }));
      enrichedEvents.push(...batch);
    }
    if (discoveryJobs.length) EdgeRuntime.waitUntil((async () => {
      for (const job of discoveryJobs) await job();
    })().catch(error => console.error("Background video discovery failed", error)));
    console.log("match_history_complete", { teamNumber, events: enrichedEvents.length, elapsedMs: Math.round(performance.now() - requestStart) });

    return json({ success: true, season: seasonYear, teamNumber, events: enrichedEvents });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown FIRST API error.";
    console.error("FTC team match history failed:", message);
    return json({ success: false, error: message }, 502);
  }
});
