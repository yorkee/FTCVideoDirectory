import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply({ error: "Unauthorized" }, 401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    const allowed = (Deno.env.get("FTC_LIVE_ADMIN_USER_IDS") ?? "").split(",").map(x => x.trim()).filter(Boolean);
    if (authError || !user || !allowed.includes(user.id)) return reply({ error: "Forbidden" }, 403);
    const control = "ftc_live_stream_control";
    if (req.method === "GET") {
      const [c, s] = await Promise.all([
        db.from(control).select("*").eq("id", 1).single(),
        db.from("ftc_live_stream_status").select("*").eq("id", 1).single(),
      ]);
      if (c.error || s.error) throw new Error("Read failed");
      if (!c.data.season || !c.data.event_code) return reply({ control: c.data, status: s.data, results: [] });
      const r = await db.from("ftc_live_stream_results")
        .select("*,ftc_live_stream_sessions!inner(season,event_code)")
        .eq("ftc_live_stream_sessions.season", c.data.season)
        .eq("ftc_live_stream_sessions.event_code", c.data.event_code)
        .order("updated_at", { ascending: false }).limit(50);
      if (r.error) throw new Error("Read failed");
      return reply({ control: c.data, status: s.data, results: r.data.map(({ftc_live_stream_sessions, ...row}) => row) });
    }
    if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
    const b = await req.json();
    if (!["start", "stop", "switch"].includes(b.action) || !Number.isSafeInteger(b.command_version) || b.command_version < 0)
      return reply({ error: "Invalid command" }, 400);
    const patch: Record<string, unknown> = { command_version: b.command_version + 1, updated_at: new Date().toISOString(),
      desired_state: b.action === "stop" ? "stopped" : "running" };
    if (b.action !== "stop") {
      if (!Number.isInteger(b.season) || b.season < 2023 || b.season > 2100 ||
          typeof b.event_code !== "string" || !/^[A-Z0-9]+$/.test(b.event_code) ||
          typeof b.youtube_url !== "string" || !/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(b.youtube_url) ||
          !Number.isInteger(b.offset_seconds) || b.offset_seconds < 0 || b.offset_seconds > 2147483647 ||
          !["disabled", "preview", "automatic"].includes(b.publication_mode)) return reply({ error: "Invalid settings" }, 400);
      if (b.verify_video !== undefined && typeof b.verify_video !== "boolean")
        return reply({ error: "Invalid verification flag" }, 400);
      if (b.verify_video === true) {
        const current = await db.from(control).select("command_version").eq("id", 1).single();
        if (current.error || current.data.command_version !== b.command_version)
          return reply({ error: "Command changed; refresh and retry" }, 409);
        const event = await db.from("ftc_events").select("event_code").eq("season_year", b.season).eq("event_code", b.event_code).maybeSingle();
        if (event.error) throw new Error("Event lookup failed");
        if (!event.data) return reply({ error: "Event does not exist" }, 400);
        const id = new URL(b.youtube_url).searchParams.get("v")!;
        const videos = await db.from("ftc_event_videos").select("season_year,event_code,youtube_url,recording_type,verified").like("youtube_url", "%"+id+"%");
        if (videos.error) throw new Error("Recording lookup failed");
        const rows = videos.data ?? [];
        if (rows.some(v => v.season_year !== b.season || v.event_code !== b.event_code || v.recording_type === "practice"))
          return reply({ error: "Recording has a conflicting event association or practice classification" }, 409);
        const registered = await db.from("ftc_event_videos").upsert({season_year:b.season,event_code:b.event_code,youtube_url:b.youtube_url,recording_type:"competition",verified:true},{onConflict:"season_year,event_code,youtube_url"});
        if (registered.error) return reply({ error: "Recording registration failed" }, 400);
      }
      Object.assign(patch, { season: b.season, event_code: b.event_code, youtube_url: b.youtube_url,
        offset_seconds: b.offset_seconds, publication_mode: b.publication_mode });
    }
    const { data, error } = await db.from(control).update(patch).eq("id", 1)
      .eq("command_version", b.command_version).select().maybeSingle();
    if (error) throw new Error("Update failed");
    if (!data) return reply({ error: "Command changed; refresh and retry" }, 409);
    return reply({ control: data });
  } catch {
    return reply({ error: "Request failed" }, 500);
  }
});
