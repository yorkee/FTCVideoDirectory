import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import type { EventRow } from './types';
import posthog from '../../lib/posthog';

type Recording = {
  youtube_url: string;
  recording_type: string;
};

type VideoEvent = Pick<EventRow, 'season_year' | 'event_code' | 'youtube_url' | 'youtube_verified' | 'official_livestream_url'>;

export default function EventVideos({ event }: { event: VideoEvent }) {
  const [videos, setVideos] = useState<Recording[]>([]);

  const [discoveredProvider, setDiscoveredProvider] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);

  useEffect(() => {
    let active = true;
    setVideos([]);
    setDiscoveredProvider(null);
    const client = supabase;
    if (client) {
      const refresh = async () => {
        const [{ data }, { data: stored }] = await Promise.all([
          client.from('ftc_event_videos')
            .select('youtube_url,recording_type')
            .eq('season_year', event.season_year)
            .eq('event_code', event.event_code),
          client.from('ftc_events')
            .select('official_livestream_url')
            .eq('season_year', event.season_year)
            .eq('event_code', event.event_code)
            .maybeSingle(),
        ]);
        if (active) {
          setVideos(data ?? []);
          if (stored?.official_livestream_url) setDiscoveredProvider(stored.official_livestream_url);
        }
        return (data?.length ?? 0) > 0;
      };
      void (async () => {
        const hasRecordings = await refresh();
        // Do not repeatedly discover a source when an indexed recording or
        // existing event YouTube link is already available.
        if (!active || hasRecordings || event.youtube_url) return;
        setDiscovering(true);
        try {
          const { data, error } = await client.functions.invoke('discover-ftc-event-videos', {
            body: { seasonYear: event.season_year, eventCode: event.event_code },
          });
          if (!error && active) {
            if (data?.official_livestream_url) {
              setDiscoveredProvider(data.official_livestream_url);
            }
            await refresh();
          }
        } finally {
          if (active) setDiscovering(false);
        }
      })().catch(console.error);
    }
    return () => { active = false; };
  }, [event.season_year, event.event_code, event.youtube_url]);

  const provider = discoveredProvider ?? event.official_livestream_url;
  const hasProvider = provider && /^https:\/\/fimav\.us\/live\//.test(provider);
  const recordings = videos.filter(video =>
    /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(video.youtube_url)
  );
  const legacyUrl = event.youtube_url;
  const trackVideoClick = (linkType: string) => posthog.capture('event_video_link_clicked', { event_code: event.event_code, season_year: event.season_year, link_type: linkType });

  function renderRecordings() {
    if (recordings.length) {
      return recordings.map(video => (
        <p key={video.youtube_url}>
          <a
            href={video.youtube_url}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackVideoClick('recording')}
          >
            Watch {video.recording_type === 'unknown' ? 'event recording' : video.recording_type}
          </a>
        </p>
      ));
    }
    if (legacyUrl && /^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(legacyUrl)) {
      return (
        <p>
          <a
            href={legacyUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackVideoClick('legacy_video')}
          >
            Watch event video{event.youtube_verified ? '' : ' (unverified)'}
          </a>
        </p>
      );
    }
    return <p>{hasProvider ? 'Direct recording not indexed yet.' : 'No event video indexed yet.'}</p>;
  }

  return (
    <>
      {hasProvider && (
        <p>
          <a
            href={provider}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackVideoClick('official_livestream')}
          >
            Official livestream
          </a>
        </p>
      )}
      {renderRecordings()}
      {discovering && <p role="status">Checking official livestream sources…</p>}
    </>
  );
}
