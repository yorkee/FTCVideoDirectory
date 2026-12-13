import { createClient } from "npm:@supabase/supabase-js@2.49.4";
const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : null;
const reply = (v: unknown, status = 200) => Response.json(v, { status });
Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "POST required" }, 405);
  const token = Deno.env.get("FIRST_API_TOKEN");
  if (!token || req.headers.get("x-ftc-sync-token") !== token)
    return reply({ error: "Unauthorized" }, 401);
  let written = 0;
  try {
    const body = await req.json();
    const year = body.seasonYear ?? 2026;
    const dry = body.dryRun !== false;
    if (year !== 2026 || (body.dryRun !== undefined && typeof body.dryRun !== "boolean"))
      return reply({ error: "Only season 2026 and boolean dryRun supported" }, 400);
    const user = Deno.env.get("FIRST_API_USERNAME");
    const url = Deno.env.get("SUPABASE_URL");
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (!user || !url || !key) throw Error("Missing server configuration");
    const db = createClient(url, key, { auth: { persistSession: false } });
    const response = await fetch("https://ftc-api.firstinspires.org/v2.0/" + year + "/events", {
      headers: { Authorization: "Basic " + btoa(user + ":" + token), Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error("FIRST HTTP " + response.status);
    const payload = await response.json();
    if (!Array.isArray(payload.events) || !payload.events.length) throw Error("Empty or invalid FIRST event directory");
    const seen = new Set<string>();
    const rows = payload.events.map((e: Record<string, unknown>) => {
      const code = text(e.code)?.toUpperCase(), name = text(e.name);
      if (!code || !/^[A-Z0-9_-]{2,40}$/.test(code) || !name || seen.has(code))
        throw Error("Invalid or duplicate FIRST event identity");
      seen.add(code);
      const row: Record<string, unknown> = { season_year: year, event_code: code, event_name: name };
      for (const [dest, source] of Object.entries({ date_start: "dateStart", date_end: "dateEnd", venue: "venue", city: "city", state_prov: "stateprov", country: "country", official_livestream_url: "liveStreamUrl" })) {
        let value = text(e[source]);
        if (value && dest.startsWith("date_")) {
          value = value.slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw Error("Invalid event date: " + code);
        }
        if (value) row[dest] = value;
      }
      const parent = text(e.divisionCode)?.toUpperCase() ?? null;
      if (parent && (!/^[A-Z0-9_-]{2,40}$/.test(parent) || parent === code))
        throw Error("Invalid division parent: " + code);
      row.parent_event_code = parent;
      if (typeof e.fieldCount === "number" && Number.isInteger(e.fieldCount) && e.fieldCount >= 0)
        row.field_count = e.fieldCount;
      const typeId = Number(e.type);
      if (e.type != null && String(e.type).trim() && Number.isInteger(typeId))
        row.first_event_type_id = typeId;
      if (text(e.typeName)) row.first_event_type_name = text(e.typeName);
      if (text(e.regionCode)) row.region_code = text(e.regionCode);
      return row;
    });
    const existing = new Set<string>();
    for (let offset = 0;; offset += 500) {
      const { data, error } = await db.from("ftc_events").select("event_code").eq("season_year", year).order("event_code").range(offset, offset + 499);
      if (error) throw Error(error.message);
      for (const row of data ?? []) existing.add(row.event_code);
      if (!data || data.length < 500) break;
    }
    const summary = { seasonYear: year, dryRun: dry, first_count: rows.length, database_count_before: existing.size,
      new_count: rows.filter((r: Record<string, unknown>) => !existing.has(String(r.event_code))).length,
      existing_count: rows.filter((r: Record<string, unknown>) => existing.has(String(r.event_code))).length,
      database_only_count: [...existing].filter(c => !seen.has(c)).length, madison_heights_in_first: seen.has("USMIMHQ") };
    // Group identical column sets so missing optional data never clears existing values.
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const row of rows) {
      const shape = Object.keys(row).sort().join(",");
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape)!.push(row);
    }
    if (!dry) for (const group of groups.values()) {
      for (let i = 0; i < group.length; i += 200) {
        const batch = group.slice(i, i + 200);
        const { error } = await db.from("ftc_events").upsert(batch, { onConflict: "season_year,event_code", defaultToNull: false });
        if (error) throw Error(error.message);
        written += batch.length;
      }
    }
    return reply({ success: true, ...summary, written });
  } catch (e) {
    console.error("FTC event sync failed", e instanceof Error ? e.message : "Unknown error");
    return reply({ success: false, error: "Sync failed; inspect function logs", written }, 502);
  }
});
