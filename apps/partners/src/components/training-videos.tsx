'use client';

import {
  TRAINING_TOPICS,
  TRAINING_WATCH_PCT,
  type TrainingTopic,
  type TrainingVideo,
} from '@barakah/contracts';
import { Icon } from '@barakah/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { act, get } from '@/lib/api';

/**
 * The short training, played in the page. Each topic's first video is required: the partner has to watch at least
 * TRAINING_WATCH_PCT of it. What counts is the seconds actually played, so skipping ahead does not add to it.
 * Progress is kept on this device (which seconds were seen) and on the server (the share), which also refuses
 * to complete the training before every required video is far enough along.
 */

// ---------------------------------------------------------------- the YouTube player API, loaded once

interface YTPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  cueVideoById(id: string): void;
  destroy(): void;
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      width?: string;
      height?: string;
      playerVars?: Record<string, string | number>;
      events?: { onStateChange?: (e: { data: number }) => void; onReady?: () => void };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYING = 1;
const ENDED = 0;
const PAUSED = 2;

let ytReady: Promise<YTNamespace> | null = null;
function loadYouTube(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  ytReady ??= new Promise((resolve, reject) => {
    const before = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      before?.();
      if (window.YT) resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      ytReady = null;
      reject(new Error('The video player could not load.'));
    };
    document.head.appendChild(s);
  });
  return ytReady;
}

// ---------------------------------------------------------------- seconds seen, per video, on this device

const seenKey = (partnerId: string, videoId: string) =>
  `barakah.partner.training.${partnerId}.${videoId}`;

function readSeen(partnerId: string, videoId: string): Set<number> {
  try {
    const raw = JSON.parse(localStorage.getItem(seenKey(partnerId, videoId)) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((n): n is number => Number.isInteger(n)) : []);
  } catch {
    return new Set();
  }
}
function writeSeen(partnerId: string, videoId: string, seen: Set<number>) {
  try {
    localStorage.setItem(seenKey(partnerId, videoId), JSON.stringify([...seen]));
  } catch {
    /* private browsing: the server still keeps the share */
  }
}

// ---------------------------------------------------------------- the player

function TrainingPlayer({
  partnerId,
  video,
  onProgress,
}: {
  partnerId: string;
  video: TrainingVideo;
  onProgress: (videoId: string, pct: number, final: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const current = useRef(video.id);
  const seen = useRef<Set<number>>(new Set());
  const last = useRef<number | null>(null);
  const [failed, setFailed] = useState(false);
  const report = useRef(onProgress);
  report.current = onProgress;

  const share = useCallback(() => {
    const p = player.current;
    const d = p ? Math.floor(p.getDuration() || 0) : 0;
    if (d <= 0) return null;
    return Math.min(100, Math.floor((seen.current.size / d) * 100));
  }, []);

  // create the player once
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    seen.current = readSeen(partnerId, current.current);

    loadYouTube()
      .then((YT) => {
        if (cancelled || !host.current) return;
        const el = document.createElement('div');
        host.current.replaceChildren(el);
        player.current = new YT.Player(el, {
          videoId: current.current,
          width: '100%',
          height: '100%',
          playerVars: { rel: 0, playsinline: 1, modestbranding: 1 },
          events: {
            onStateChange: (e) => {
              if (e.data !== PLAYING) last.current = null;
              if (e.data === PAUSED || e.data === ENDED) {
                const pct = share();
                if (pct !== null) report.current(current.current, pct, true);
              }
            },
          },
        });
        // every half second while playing: the seconds between two readings were watched; a jump is a skip
        timer = setInterval(() => {
          const p = player.current;
          if (!p || typeof p.getPlayerState !== 'function' || p.getPlayerState() !== PLAYING)
            return;
          const t = p.getCurrentTime();
          const prev = last.current;
          last.current = t;
          if (prev === null || t <= prev || t - prev > 2.5) return;
          let added = false;
          for (let s = Math.floor(prev); s <= Math.floor(t); s++) {
            if (!seen.current.has(s)) {
              seen.current.add(s);
              added = true;
            }
          }
          if (!added) return;
          writeSeen(partnerId, current.current, seen.current);
          const pct = share();
          if (pct !== null) report.current(current.current, pct, false);
        }, 500);
      })
      .catch(() => !cancelled && setFailed(true));

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      player.current?.destroy();
      player.current = null;
    };
  }, [partnerId, share]);

  // switch videos in the same player
  useEffect(() => {
    if (current.current === video.id) return;
    current.current = video.id;
    seen.current = readSeen(partnerId, video.id);
    last.current = null;
    player.current?.cueVideoById(video.id);
  }, [partnerId, video.id]);

  if (failed) {
    return (
      <div className="ph-player ph-player-failed">
        <p style={{ margin: 0 }}>
          The video player could not load. Check your connection, or{' '}
          <a href={`https://youtu.be/${video.id}`} target="_blank" rel="noopener noreferrer">
            watch it on YouTube
          </a>
          ; progress is only counted when it plays here.
        </p>
      </div>
    );
  }
  return <div className="ph-player" ref={host} title={video.title} />;
}

// ---------------------------------------------------------------- the topics and progress

function TopicProgress({ pct }: { pct: number }) {
  const done = pct >= TRAINING_WATCH_PCT;
  return (
    <span className="ph-topic-meter" aria-hidden="true">
      <span className="ph-topic-meter-bar" style={{ inlineSize: `${pct}%` }} data-done={done} />
    </span>
  );
}

export function TrainingVideos({
  partnerId,
  onAllWatched,
}: {
  partnerId: string;
  onAllWatched: (done: boolean) => void;
}) {
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [topicKey, setTopicKey] = useState(TRAINING_TOPICS[0]!.key);
  const [videoId, setVideoId] = useState(TRAINING_TOPICS[0]!.videos[0].id);
  const sent = useRef<Record<string, number>>({});

  // the server's record, merged with anything this device saw that has not reached it yet
  useEffect(() => {
    let live = true;
    get<{ watched: Record<string, number> }>('/partner/onboarding/training')
      .then((r) => {
        if (!live) return;
        sent.current = { ...r.watched };
        setProgress((p) => {
          const merged = { ...r.watched };
          for (const [id, pct] of Object.entries(p)) merged[id] = Math.max(pct, merged[id] ?? 0);
          return merged;
        });
        // the first topic not yet done is the one to show
        const next = TRAINING_TOPICS.find(
          (t) => (r.watched[t.videos[0].id] ?? 0) < TRAINING_WATCH_PCT,
        );
        if (next) {
          setTopicKey(next.key);
          setVideoId(next.videos[0].id);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [partnerId]);

  const onProgress = useCallback((id: string, pct: number, final: boolean) => {
    setProgress((p) => ((p[id] ?? 0) >= pct ? p : { ...p, [id]: pct }));
    const before = sent.current[id] ?? 0;
    // to the server at each tenth, on reaching the bar, and when the video pauses or ends
    const crossed =
      Math.floor(pct / 10) > Math.floor(before / 10) ||
      (pct >= TRAINING_WATCH_PCT && before < TRAINING_WATCH_PCT);
    if (pct > before && (crossed || final)) {
      sent.current[id] = pct;
      void act<{ watchedPct: number }>('POST', '/partner/onboarding/training/progress', {
        videoId: id,
        watchedPct: pct,
      }).catch(() => {
        sent.current[id] = before; // try again on the next step
      });
    }
  }, []);

  const required = (t: TrainingTopic) => progress[t.videos[0].id] ?? 0;
  const doneCount = TRAINING_TOPICS.filter((t) => required(t) >= TRAINING_WATCH_PCT).length;
  useEffect(() => {
    onAllWatched(doneCount === TRAINING_TOPICS.length);
  }, [doneCount, onAllWatched]);

  const topic = TRAINING_TOPICS.find((t) => t.key === topicKey) ?? TRAINING_TOPICS[0]!;
  const video = topic.videos.find((v) => v.id === videoId) ?? topic.videos[0];
  const videoPct = progress[video.id] ?? 0;
  const isRequired = video.id === topic.videos[0].id;

  return (
    <div className="ph-training">
      <p style={{ margin: 0 }}>
        Watch the main video for each topic, at least {TRAINING_WATCH_PCT}% of it. Skipping ahead
        does not count.
      </p>
      <p className="small muted" style={{ margin: 0 }} aria-live="polite">
        {doneCount} of {TRAINING_TOPICS.length} topics done
      </p>

      <div className="ph-training-grid">
        <div className="ph-stage">
          <TrainingPlayer partnerId={partnerId} video={video} onProgress={onProgress} />
          <div className="ph-stage-meta">
            <div>
              <strong>{video.title}</strong>
              <span className="small muted">
                {' '}
                · {isRequired ? 'Main video' : 'Extra video, optional'}
              </span>
            </div>
            <span className="small" aria-live="polite">
              {videoPct}% watched
              {isRequired
                ? videoPct >= TRAINING_WATCH_PCT
                  ? ' · done'
                  : ` · ${TRAINING_WATCH_PCT}% needed`
                : ''}
            </span>
          </div>
          <TopicProgress pct={videoPct} />
          {topic.videos.length > 1 ? (
            <div className="ph-video-chips" role="group" aria-label={`Videos for ${topic.title}`}>
              {topic.videos.map((v, i) => (
                <button
                  key={v.id}
                  type="button"
                  className="ph-video-chip"
                  aria-pressed={v.id === video.id}
                  onClick={() => setVideoId(v.id)}
                >
                  {i === 0 ? <Icon name="check" size="sm" /> : null}
                  {v.title}
                  {i === 0 ? <span className="visually-hidden"> (main video)</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <ol className="ph-topics">
          {TRAINING_TOPICS.map((t, i) => {
            const pct = required(t);
            const done = pct >= TRAINING_WATCH_PCT;
            const active = t.key === topic.key;
            return (
              <li key={t.key}>
                <button
                  type="button"
                  className={`ph-topic${done ? ' done' : ''}${active ? ' active' : ''}`}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => {
                    setTopicKey(t.key);
                    setVideoId(t.videos[0].id);
                  }}
                >
                  <span className="ph-topic-check" aria-hidden="true">
                    {done ? <Icon name="check" size="sm" /> : i + 1}
                  </span>
                  <span className="ph-topic-body">
                    <span className="ph-topic-title">{t.title}</span>
                    <TopicProgress pct={pct} />
                    <span className="small muted">
                      {done ? 'Done' : pct > 0 ? `${pct}% watched` : 'Not started'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
