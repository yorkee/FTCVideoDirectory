# Remote livestream control

Initial scope: one manually launched local worker for the SE Michigan championship. No systemd or automatic startup.

## Database contract (proposed, not deployed)

Four new tables only:
- ftc_live_stream_control: singleton control row, desired state (stopped/running), command version, season, event code, canonical YouTube URL, nonnegative offset. Default stopped.
- ftc_live_stream_sessions: immutable command/session identity and source video, start/end times and outcome.
- ftc_live_stream_status: worker heartbeat, acknowledged command version, actual state, current video timestamp and OCR counters.
- ftc_live_stream_results: session-scoped match detections and publication outcomes, idempotent by session and local record identity.

Enable RLS on every new table. Deny anonymous access. Authorize administrators explicitly using existing trusted server-side authorization, not editable user metadata. Worker credentials remain local. Separate control writes from worker status writes. No changes to existing tables, triggers, policies or publication RPCs.

## Worker behavior

Poll every five seconds independently of capture. A new command version starts a fresh session at the requested offset (zero by default); switching URL drains the old session before starting the new one. Stop leaves the polling service running. Preserve original video identity and timestamps. Never silently substitute live edge for an unavailable requested offset. Reuse existing live capture and publication safety gates. Keep local audit files for recovery. Report stale heartbeat, capture errors and publication failures separately. No automatic URL discovery or concurrent streams.

## Acceptance tests

- Default stopped; no capture until explicit Start.
- Unauthorized browser cannot read or change controls.
- Start at zero and at explicit offset; unavailable DVR position is reported.
- Stop and rapid stop/start commands are acknowledged by version.
- Switch URL while capturing; old publication records retained, no orphan subprocesses.
- Network interruption and stream end do not prevent subsequent commands.
- Repeated result uploads do not duplicate records.
- Existing batch, standalone live capture, public search and publication behavior remain unchanged.

No production migration or deployment until schema, authorization and end-to-end tests pass.
