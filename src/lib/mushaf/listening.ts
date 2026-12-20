'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const pad = (part: string) => part.padStart(3, '0');

export function wordAudioUrl(location: string) {
  return 'https://audio.qurancdn.com/wbw/' + location.split(':').map(pad).join('_') + '.mp3';
}

export function ayahAudioUrl(verse: string, reader: 'husary' | 'minshawy' = 'husary') {
  // CDN path returned by Quran.com's ayah recitation API for Al-Husary (6).
  const folder = reader === 'husary' ? 'Husary_64kbps' : 'Minshawy_Murattal_128kbps';
  return 'https://mirrors.quranicaudio.com/everyayah/' + folder + '/' +
    verse.split(':').map(pad).join('') + '.mp3';
}

let stopCurrent: (() => void) | undefined;
const recorders = new Set<MediaRecorder>();

export function stopListening() {
  stopCurrent?.();
}

export function startMushafRecording(recorder: MediaRecorder, interval: number) {
  stopListening();
  recorder.start(interval);
  recorders.add(recorder);
  recorder.addEventListener('stop', () => recorders.delete(recorder), { once: true });
}

export function useMushafListening(scope: string) {
  const current = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [preparing, setPreparing] = useState(false);

  const stop = useCallback(() => {
    window.clearInterval(timer.current);
    current.current?.pause();
    current.current = null;
    if (stopCurrent === stop) stopCurrent = undefined;
    setPlaying(null);
    setPreparing(false);
  }, []);

  useEffect(() => {
    setFailed(false);
    return stop;
  }, [scope, stop]);

  async function toggle(id: string, url: string, startMs?: number, endMs?: number,
    options?: { queue?: readonly string[]; clip?: () => Promise<{startMs:number; endMs:number}> }) {
    const same = current.current !== null && playing === id;
    stopListening();
    setFailed(false);
    if (same || [...recorders].some(recorder => recorder.state !== 'inactive')) return;
    document.querySelectorAll('audio').forEach(audio => audio.pause());

    const audio = new Audio(url);
    current.current = audio;
    stopCurrent = stop;
    setPlaying(id);
    const fail = () => {
      if (current.current !== audio) return;
      stop();
      setFailed(true);
    };
    let index = 0;
    audio.onended = () => {
      if (current.current !== audio) return;
      const next = options?.queue?.[index++];
      if (!next) return stop();
      audio.src = next;
      void audio.play().catch(fail);
    };
    audio.onerror = fail;
    if (options?.clip) {
      setPreparing(true);
      try {
        const clip = await options.clip();
        if (current.current !== audio) return;
        startMs = clip.startMs;
        endMs = clip.endMs;
        setPreparing(false);
      } catch {
        return fail();
      }
    }
    if (startMs !== undefined) audio.currentTime = startMs / 1000;
    if (endMs !== undefined) {
      const checkEnd = () => {
        if (current.current === audio && audio.currentTime >= endMs / 1000) stop();
      };
      audio.ontimeupdate = checkEnd;
      timer.current = window.setInterval(checkEnd, 25);
    }
    try {
      await audio.play();
    } catch {
      fail();
    }
  }

  return { playing, failed, preparing, stop, toggle };
}
