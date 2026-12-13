import { createClient } from '@supabase/supabase-js';
const root = document.getElementById('root')!;
root.innerHTML = `<style>body{font:16px system-ui;max-width:48rem;margin:auto;padding:20px}label{display:block;margin:12px 0}input,button{font:inherit;padding:10px;box-sizing:border-box}input{width:100%}button{margin:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere}fieldset{margin:16px 0}</style>
<h1>Live administration</h1><p id="environment"></p><form id="login"><label>Email<input id="email" type="email" required autocomplete="username"></label><label>Password<input id="password" type="password" required autocomplete="current-password"></label><button>Sign in</button></form>
<section id="panel" hidden><button id="logout">Sign out</button><fieldset><legend>Stream settings</legend><label>Season<input id="season" type="number" value="2026"></label><label>Event code<input id="event" value="USMISECMPWF"></label><label>YouTube URL<input id="url" type="url"></label><label>Offset in seconds<input id="offset" type="number" min="0" value="0"></label><label>Publication mode<select id="publication"><option value="disabled">Disabled (collection only)</option><option value="preview">Preview (no public writes)</option><option value="automatic">Automatic (publish validated matches)</option></select></label><label><input id="verify-video" type="checkbox" style="width:auto"> Verify and register competition video</label><button id="start">Start</button><button id="stop">Stop</button><button id="switch">Switch stream</button></fieldset><h2>Status</h2><pre id="status"></pre><h2>Recent detections <span id="results-event"></span></h2><button id="clear-results" disabled>Clear display</button><button id="show-results" disabled>Show all</button><pre id="results"></pre></section><p id="error" role="alert"></p><a href="/">Public directory</a>`;
const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
el('environment').textContent = url || 'Supabase not configured';
const db = createClient(url, key, {auth:{storageKey:'ftc-live-admin-auth'}});
let version: number | null = null;
let busy = false;
let timer: number | undefined;
let generation = 0;
type Detection = { updated_at?: string };
let recentResults: Detection[] = [];
let clearedThrough: number | null = null;
let resultsEvent = "";
function renderResults() {
  const rows = clearedThrough === null ? recentResults : recentResults.filter(row => Date.parse(row.updated_at ?? "") > clearedThrough!);
  el("results").textContent = JSON.stringify(rows, null, 2);
  (el("clear-results") as HTMLButtonElement).disabled = rows.length === 0;
  (el("show-results") as HTMLButtonElement).disabled = clearedThrough === null;
}
el("clear-results").onclick = () => {
  const timestamps = recentResults.map(row => Date.parse(row.updated_at ?? "")).filter(Number.isFinite);
  if (!timestamps.length) return;
  clearedThrough = Math.max(...timestamps, clearedThrough ?? -Infinity);
  renderResults();
};
el("show-results").onclick = () => { clearedThrough = null; renderResults(); };
function error(message: string) { el('error').textContent = message; }
async function request(body?: object) {
  const {data:{session}} = await db.auth.getSession();
  if (!session) throw new Error('Sign in required');
  const response = await fetch(url + '/functions/v1/remote-live-control', {
    method: body ? 'POST' : 'GET',
    headers: {apikey:key,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body: body ? JSON.stringify(body) : undefined,
    cache:'no-store',
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed');
  return result;
}
async function refresh() {
  if (busy) return;
  busy = true;
  const g = generation;
  try {
    const data = await request();
    if (g !== generation) return;
    if (version === null) {
      input('season').value = String(data.control.season ?? 2026);
      input('event').value = data.control.event_code || 'USMISECMPWF';
      input('url').value = data.control.youtube_url ?? '';
      input('offset').value = String(data.control.offset_seconds ?? 0);
    }
    version = data.control.command_version;
    const heartbeat = Date.parse(data.status.heartbeat_at ?? '');
    el('status').textContent = JSON.stringify({desired:data.control.desired_state,
      online:Number.isFinite(heartbeat) && Date.now()-heartbeat < 30000,
      ...data.status,command_version:version},null,2);
    const event = data.control.event_code ? `${data.control.season} / ${data.control.event_code}` : "";
    if (event !== resultsEvent) { clearedThrough = null; resultsEvent = event; }
    el("results-event").textContent = event ? `(${event})` : "";
    recentResults = Array.isArray(data.results) ? data.results : [];
    renderResults();
    error('');
  } catch(e) { if(g===generation) error(String(e)); }
  finally {busy=false;}
}
async function command(action: string) {
  if (busy || version === null) return;
  busy=true;
  try {
    const body: Record<string,unknown> = {action,command_version:version};
    if(action !== 'stop') {
      const u = new URL(input('url').value);
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) :
        ['www.youtube.com','youtube.com','m.youtube.com'].includes(u.hostname) ?
        (u.pathname.startsWith('/live/') ? u.pathname.split('/')[2] : u.searchParams.get('v')) : null;
      if(!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error('Invalid YouTube URL');
      Object.assign(body,{season:Number(input('season').value),event_code:input('event').value.trim().toUpperCase(),
        youtube_url:'https://www.youtube.com/watch?v='+id,offset_seconds:Number(input('offset').value),publication_mode:(el('publication') as HTMLSelectElement).value,verify_video:input('verify-video').checked});
    }
    if(body.verify_video && !window.confirm('Verify this recording as competition video for '+body.event_code+'? This registers the video even in Preview or Disabled mode.')) return;
    if(body.publication_mode === 'automatic' && !window.confirm('Publish validated matches to the public directory for '+body.event_code+'?')) return;
    const data=await request(body);
    version=data.control.command_version;
    input('verify-video').checked=false;
    error('');
  } catch(e){error(String(e));}
  finally{busy=false;}
  await refresh();
}
for(const action of ['start','stop','switch']) el(action).onclick=()=>void command(action);
function show(signedIn:boolean) {
  generation++;
  version=null;
  recentResults = [];
  resultsEvent = "";
  el("results-event").textContent = "";
  clearedThrough = null;
  renderResults();
  el('login').hidden=signedIn;
  el('panel').hidden=!signedIn;
  window.clearInterval(timer);
  if(signedIn){void refresh();timer=window.setInterval(()=>void refresh(),5000);}
  else {el('status').textContent='';el('results').textContent='';}
}
el('login').onsubmit=async(e)=>{
  e.preventDefault();
  const {error:failure}=await db.auth.signInWithPassword({email:input('email').value,password:input('password').value});
  input('password').value='';
  if(failure) error(failure.message);else show(true);
};
el('logout').onclick=async()=>{await db.auth.signOut();show(false);};
void db.auth.getSession().then(({data})=>show(Boolean(data.session)));
