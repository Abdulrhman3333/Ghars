'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type TouchEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import type { ErrorSubtype, ErrorType } from '@/lib/mushaf/load';
import type { Line, LineItem, WordItem } from '@/lib/mushaf/model';
import { errorColor, errorPalette } from '@/lib/mushaf/error-palette';
import { clusterize } from '@/lib/mushaf/clusters';
import { planLetter, planWord, type MarkPlan, type MarkRow, type Tool } from '@/lib/mushaf/plan';
import {
  clearSessionMarkChanges,
  flushSessionMarkChanges,
  getSessionMarkChanges,
  mergeSessionMarkChanges,
  saveSessionMarkChange,
  type LocalMarkChange,
} from '@/lib/mushaf/local-marks';
import {
  getDefaultAppearancePrefs,
  loadAppearancePrefs,
  type MushafAppearancePrefs,
} from '@/lib/mushaf/appearance';
import { savePersonalMarks } from '@/lib/actions/marks';
import { uploadWordCorrection } from '@/lib/actions/sessions';
import { QuickMushafRecorder, type QuickContactOption } from './quick-mushaf-recorder';
import { fitLines } from './fit';
import './mushaf.css';

export type { MarkRow };

export type VerseSegmentAudio = {
  verseKey: string;
  startMs: number;
  endMs: number;
};

export type WordCorrectionAudio = {
  location: string;
  audioUrl: string;
};

const EMPTY_CONTACTS: QuickContactOption[] = [];
const EMPTY_SEGMENTS: VerseSegmentAudio[] = [];
const EMPTY_WORD_CORRECTIONS: WordCorrectionAudio[] = [];

type Props = {
  page: number;
  lines: Array<[number, Line]>;
  chapterNames: Record<number, string>;
  types: ErrorType[];
  subtypes: ErrorSubtype[];
  initialMarks: MarkRow[];
  hrefBase: string;
  sessionId: string | null;
  canEdit: boolean;
  isGuest?: boolean;
  localStoreKey?: string;
  contacts?: QuickContactOption[];
  studentAudioUrl?: string | null;
  verseSegments?: VerseSegmentAudio[];
  initialWordCorrections?: WordCorrectionAudio[];
};

const FONT_BASE = 'https://verses.quran.foundation/fonts/quran/hafs/v2/woff2';
const LONG_PRESS_MS = 400;
const MAX_CACHED_FONTS = 7;
const SWIPE_MIN_X = 60;
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toAr = (n: number | string) => String(n).replace(/\d/g, (d) => AR_DIGITS[Number(d)]);

const fontFaces = new Map<number, FontFace>();

async function loadPageFont(page: number): Promise<string> {
  const family = `QCFV2 P${page}`;
  if (!fontFaces.has(page)) {
    const face = new FontFace(family, `url(${FONT_BASE}/p${page}.woff2) format('woff2')`);
    await face.load();
    document.fonts.add(face);
    fontFaces.set(page, face);
    while (fontFaces.size > MAX_CACHED_FONTS) {
      const oldest = fontFaces.keys().next().value;
      if (oldest === undefined || oldest === page) break;
      document.fonts.delete(fontFaces.get(oldest)!);
      fontFaces.delete(oldest);
    }
  }
  return family;
}

export function MushafView(props: Props) {
  const {
    page,
    lines,
    chapterNames,
    types,
    subtypes,
    initialMarks,
    hrefBase,
    sessionId,
    canEdit,
    isGuest = false,
    localStoreKey,
    contacts = EMPTY_CONTACTS,
    studentAudioUrl = null,
    verseSegments = EMPTY_SEGMENTS,
    initialWordCorrections = EMPTY_WORD_CORRECTIONS,
  } = props;
  const router = useRouter();
  const storageKey = sessionId ?? localStoreKey ?? 'self';

  const typeById = useMemo(() => new Map(types.map((t) => [t.id, t])), [types]);
  const [appearance, setAppearance] = useState<MushafAppearancePrefs>(() =>
    getDefaultAppearancePrefs(types),
  );

  useEffect(() => {
    setAppearance(loadAppearancePrefs(types));
    function onAppearanceChange() {
      setAppearance(loadAppearancePrefs(types));
    }
    window.addEventListener('ghars:appearance-changed', onAppearanceChange);
    return () => window.removeEventListener('ghars:appearance-changed', onAppearanceChange);
  }, [types]);

  const orderedTypes = useMemo(() => {
    const byCode = new Map(types.map((t) => [t.code, t]));
    const ordered = appearance.orderedTypeCodes
      .map((code) => byCode.get(code))
      .filter((t): t is ErrorType => t !== undefined);
    const remaining = types.filter((t) => !appearance.orderedTypeCodes.includes(t.code));
    return [...ordered, ...remaining];
  }, [types, appearance.orderedTypeCodes]);

  const quickTypes = useMemo(() => {
    const hiddenSet = new Set(appearance.hiddenTypeCodes);
    const visible = orderedTypes.filter((t) => !hiddenSet.has(t.code));
    return visible.length > 0 ? visible : orderedTypes.slice(0, 1);
  }, [orderedTypes, appearance.hiddenTypeCodes]);

  const defaultTool: Tool = quickTypes[0]?.id ?? types[0]?.id ?? 'erase';

  const [rows, setRows] = useState<MarkRow[]>(initialMarks);
  const rowsRef = useRef<MarkRow[]>(initialMarks);
  const [tool, setTool] = useState<Tool>(defaultTool);
  const [subtypeId, setSubtypeId] = useState<number | null>(null);
  const palette = useMemo(() => errorPalette(types, subtypes), [types, subtypes]);
  const subtypeById = useMemo(() => new Map(subtypes.map(subtype => [subtype.id, subtype])), [subtypes]);
  const [modalTool, setModalTool] = useState<Tool | null>(null);
  const [modalSubtype, setModalSubtype] = useState<number | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedTypeId, setAdvancedTypeId] = useState<number | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fontFor, setFontFor] = useState<number | null>(null);
  const [fontError, setFontError] = useState(false);
  const [modal, setModal] = useState<{ location: string; text: string } | null>(null);
  const [unsavedCount, setUnsavedCount] = useState(0);
  const [savingAll, setSavingAll] = useState(false);
  const [leavePromptTarget, setLeavePromptTarget] = useState<string | null>(null);

  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  // Audio playback & Push-to-Talk state
  const [liveStudentUrl, setLiveStudentUrl] = useState<string | null>(studentAudioUrl);
  const [liveSegments, setLiveSegments] = useState<VerseSegmentAudio[]>(verseSegments);
  const [wordCorrections, setWordCorrections] = useState<Map<string, string>>(
    () => new Map(initialWordCorrections.map((c) => [c.location, c.audioUrl])),
  );
  const [lastHighlightedWord, setLastHighlightedWord] = useState<{ location: string; text: string } | null>(null);
  const [playingVerseKey, setPlayingVerseKey] = useState<string | null>(null);
  const [playingWordLoc, setPlayingWordLoc] = useState<string | null>(null);
  const [pttRecording, setPttRecording] = useState(false);
  const [pttUploading, setPttUploading] = useState(false);

  const studentAudioRef = useRef<HTMLAudioElement | null>(null);
  const studentTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wordAudioRef = useRef<HTMLAudioElement | null>(null);
  const pttRecorderRef = useRef<MediaRecorder | null>(null);
  const pttStreamRef = useRef<MediaStream | null>(null);
  const pttChunksRef = useRef<Blob[]>([]);
  const pttStartRef = useRef<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressLong = useRef(false);

  const editable = canEdit;

  useEffect(() => {
    setLiveStudentUrl(studentAudioUrl);
  }, [studentAudioUrl]);

  useEffect(() => {
    setLiveSegments(verseSegments);
  }, [verseSegments]);

  useEffect(() => {
    setWordCorrections(new Map(initialWordCorrections.map((c) => [c.location, c.audioUrl])));
  }, [initialWordCorrections]);

  // Listen for live verse segmentation events dispatched by SessionAudioRecorder on the same page
  useEffect(() => {
    function onLiveSegments(event: Event) {
      const custom = event as CustomEvent<{ audioUrl: string; segments: VerseSegmentAudio[] }>;
      if (custom.detail) {
        setLiveStudentUrl(custom.detail.audioUrl);
        setLiveSegments(custom.detail.segments);
      }
    }
    window.addEventListener('ghars:live-segments', onLiveSegments);
    // Also check if an active recorder store already has live segments when this page mounts
    const activeStore = (
      window as unknown as {
        __gharsActiveRecorder?: {
          sessionId: string;
          audioUrl: string | null;
          segments: VerseSegmentAudio[];
        };
      }
    ).__gharsActiveRecorder;
    if (
      activeStore &&
      sessionId &&
      activeStore.sessionId === sessionId &&
      activeStore.audioUrl &&
      activeStore.segments.length > 0
    ) {
      setLiveStudentUrl(activeStore.audioUrl);
      setLiveSegments(activeStore.segments);
    }
    return () => window.removeEventListener('ghars:live-segments', onLiveSegments);
  }, [sessionId]);

  useEffect(() => () => {
    if (studentTimerRef.current) clearInterval(studentTimerRef.current);
    studentAudioRef.current?.pause();
    wordAudioRef.current?.pause();
    pttStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const segmentByVerse = useMemo(
    () => new Map(liveSegments.map((s) => [s.verseKey, s])),
    [liveSegments],
  );

  // Build map of location -> text and set of verseKeys present on this page
  const { wordTextByLoc, pageVerseKeys } = useMemo(() => {
    const map = new Map<string, string>();
    const vKeys = new Set<string>();
    for (const [, line] of lines) {
      if (line.kind !== 'words') continue;
      for (const item of line.items) {
        if (item.kind === 'word') {
          map.set(item.location, item.text);
          const [ch, v] = item.location.split(':');
          if (ch && v) vKeys.add(`${ch}:${v}`);
        } else if (item.kind === 'badge') {
          vKeys.add(item.verseKey);
        }
      }
    }
    return { wordTextByLoc: map, pageVerseKeys: vKeys };
  }, [lines]);

  const pageSegments = useMemo(
    () => liveSegments.filter((s) => pageVerseKeys.has(s.verseKey)),
    [liveSegments, pageVerseKeys],
  );

  function stopAllAudio() {
    if (studentTimerRef.current) {
      clearInterval(studentTimerRef.current);
      studentTimerRef.current = null;
    }
    studentAudioRef.current?.pause();
    wordAudioRef.current?.pause();
    setPlayingVerseKey(null);
    setPlayingWordLoc(null);
  }

  async function togglePlayVerse(verseKey: string) {
    if (playingVerseKey === verseKey) {
      stopAllAudio();
      return;
    }
    const seg = segmentByVerse.get(verseKey);
    if (!liveStudentUrl || !seg) return;
    stopAllAudio();

    const orderedSegments = [...liveSegments].sort((a, b) => a.startMs - b.startMs);
    const startIdx = orderedSegments.findIndex((s) => s.verseKey === verseKey);
    const queue = startIdx >= 0 ? orderedSegments.slice(startIdx) : [seg];
    const finalEndSec = queue[queue.length - 1]!.endMs / 1000;

    const audio = new Audio(liveStudentUrl);
    studentAudioRef.current = audio;
    audio.currentTime = seg.startMs / 1000;
    setPlayingVerseKey(verseKey);
    try {
      await audio.play();
      studentTimerRef.current = setInterval(() => {
        const nowMs = audio.currentTime * 1000;
        if (audio.currentTime >= finalEndSec || audio.ended) {
          audio.pause();
          if (studentTimerRef.current) clearInterval(studentTimerRef.current);
          studentTimerRef.current = null;
          setPlayingVerseKey(null);
          return;
        }
        const currentSeg =
          queue.find((s) => nowMs >= s.startMs - 50 && nowMs <= s.endMs + 100) ??
          queue.find((s) => nowMs <= s.endMs);
        if (currentSeg) {
          setPlayingVerseKey((prev) => (prev === currentSeg.verseKey ? prev : currentSeg.verseKey));
        }
      }, 60);
    } catch {
      setPlayingVerseKey(null);
    }
  }

  async function togglePlayWordCorrection(location: string) {
    if (playingWordLoc === location) {
      stopAllAudio();
      return;
    }
    const url = wordCorrections.get(location);
    if (!url) return;
    stopAllAudio();
    const audio = new Audio(url);
    wordAudioRef.current = audio;
    setPlayingWordLoc(location);
    audio.onended = () => setPlayingWordLoc(null);
    try {
      await audio.play();
    } catch {
      setPlayingWordLoc(null);
    }
  }

  async function startPttRecording() {
    if (!editable || !sessionId || pttRecording || pttUploading) return;
    if (!lastHighlightedWord) {
      flashBanner(ar.mushaf.pttNoWord);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      flashBanner(ar.sessions.audio.unsupported);
      return;
    }
    stopAllAudio();
    try {
      const capture = await navigator.mediaDevices.getUserMedia({ audio: true });
      pttStreamRef.current = capture;
      pttChunksRef.current = [];
      const preferred = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = preferred ? new MediaRecorder(capture, { mimeType: preferred }) : new MediaRecorder(capture);
      pttRecorderRef.current = recorder;
      const targetLoc = lastHighlightedWord.location;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) pttChunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        pttStreamRef.current?.getTracks().forEach((track) => track.stop());
        pttStreamRef.current = null;
        const durationSec = Math.max(1, Math.round((Date.now() - pttStartRef.current) / 1000));
        const mime = (recorder.mimeType || 'audio/webm').split(';')[0]?.trim() || 'audio/webm';
        const blob = new Blob(pttChunksRef.current, { type: mime });
        if (blob.size < 200) return;

        // Immediately bind local blob URL so teacher can listen right away
        const localUrl = URL.createObjectURL(blob);
        setWordCorrections((prev) => {
          const next = new Map(prev);
          next.set(targetLoc, localUrl);
          return next;
        });

        setPttUploading(true);
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
        const form = new FormData();
        form.set('sessionId', sessionId);
        form.set('location', targetLoc);
        form.set('durationSeconds', String(durationSec));
        form.set('audio', blob, `word-correction.${ext}`);
        const res = await uploadWordCorrection(form);
        setPttUploading(false);
        if (res.error) {
          flashBanner(res.error);
        } else if (res.correction) {
          if (res.correction.audioUrl) {
            setWordCorrections((prev) => {
              const next = new Map(prev);
              next.set(targetLoc, res.correction!.audioUrl);
              return next;
            });
          }
          flashBanner(ar.mushaf.pttSaved);
        }
      };

      pttStartRef.current = Date.now();
      recorder.start(100);
      setPttRecording(true);
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotReadableError' || errName === 'TrackStartError' || errName === 'AbortError') {
        flashBanner(ar.mushaf.pttCallBusyNotice);
      } else {
        flashBanner(ar.sessions.audio.unsupported);
      }
    }
  }

  function stopPttRecording() {
    if (!pttRecording) return;
    setPttRecording(false);
    if (pttRecorderRef.current && pttRecorderRef.current.state !== 'inactive') {
      pttRecorderRef.current.stop();
    }
  }

  function commit(next: MarkRow[]) {
    rowsRef.current = next;
    setRows(next);
  }

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      const changes = await getSessionMarkChanges(storageKey);
      if (!cancelled) {
        commit(mergeSessionMarkChanges(initialMarks, changes));
        setUnsavedCount(isGuest ? 0 : changes.length);
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [initialMarks, storageKey, isGuest]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ghars:unsaved-count', { detail: { count: unsavedCount } }));
  }, [unsavedCount]);

  useEffect(() => {
    if (isGuest || unsavedCount === 0) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isGuest, unsavedCount]);

  const handleSaveMarks = useCallback(async (): Promise<boolean> => {
    if (isGuest) {
      flashBanner(ar.mushaf.guestLocalNotice);
      return true;
    }
    if (sessionId) {
      const sendBtn = document.querySelector<HTMLButtonElement>('button[data-session-send="true"]');
      if (sendBtn) {
        sendBtn.click();
        return true;
      }
    }
    setSavingAll(true);
    try {
      await flushSessionMarkChanges(storageKey);
      const changes = await getSessionMarkChanges(storageKey);
      if (changes.length === 0) {
        setUnsavedCount(0);
        return true;
      }
      const res = await savePersonalMarks(changes);
      if (res.error) {
        flashBanner(res.error);
        return false;
      }
      await clearSessionMarkChanges(storageKey);
      setUnsavedCount(0);
      flashBanner(ar.mushaf.savedMarks);
      router.refresh();
      return true;
    } finally {
      setSavingAll(false);
    }
  }, [isGuest, router, sessionId, storageKey]);

  useEffect(() => {
    function onRequestSave() {
      void handleSaveMarks();
    }
    window.addEventListener('ghars:request-save', onRequestSave);
    return () => window.removeEventListener('ghars:request-save', onRequestSave);
  }, [handleSaveMarks]);

  useEffect(() => {
    let cancelled = false;
    setFontError(false);
    loadPageFont(page)
      .then(() => !cancelled && setFontFor(page))
      .catch(() => !cancelled && setFontError(true));
    return () => {
      cancelled = true;
    };
  }, [page]);

  // Preload adjacent pages (Next.js route + QCF v2 fonts for page-1 and page+1) for instant swipes
  useEffect(() => {
    const prevPage = Math.max(1, page - 1);
    const nextPage = Math.min(604, page + 1);
    const timer = setTimeout(() => {
      if (prevPage !== page) {
        router.prefetch(`${hrefBase}${prevPage}`);
        void loadPageFont(prevPage).catch(() => {});
      }
      if (nextPage !== page) {
        router.prefetch(`${hrefBase}${nextPage}`);
        void loadPageFont(nextPage).catch(() => {});
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [page, hrefBase, router]);

  const fontReady = fontFor === page;
  const familyStyle = { '--qcf': `'QCFV2 P${page}'` } as CSSProperties;

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!fontReady || !el) return;
    fitLines(el);
    const ro = new ResizeObserver(() => fitLines(el));
    ro.observe(el);
    const t = setTimeout(() => fitLines(el), 400);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [fontReady, lines]);

  /* Apply changes instantly in memory and persist them locally for the final batch send. */
  function enqueue(build: () => MarkPlan | null) {
    if (!editable) return;
    const plan = build();
    if (!plan) return;
    const removeIds = new Set(plan.removeIds);
    const insertId = plan.insert ? crypto.randomUUID() : null;
    const next = rowsRef.current.filter((row) => !removeIds.has(row.id));
    if (plan.insert) {
      next.push({
        id: insertId!,
        location: plan.location,
        letterIndex: plan.insert.letterIndex,
        typeId: plan.insert.typeId,
        subtypeId: plan.insert.subtypeId,
        readonly: false,
      });
      // Automatically link Push-to-Talk to the last highlighted word
      const text = wordTextByLoc.get(plan.location) ?? plan.location;
      setLastHighlightedWord({ location: plan.location, text });
    } else {
      // If all marks on this word were erased and it was the PTT target, clear or keep if other marks remain
      const remainingOnLoc = next.some((r) => r.location === plan.location);
      if (remainingOnLoc) {
        const text = wordTextByLoc.get(plan.location) ?? plan.location;
        setLastHighlightedWord({ location: plan.location, text });
      }
    }
    commit(next);
    const change: LocalMarkChange = {
      ...plan,
      id: crypto.randomUUID(),
      insertId,
      createdAt: Date.now(),
    };
    setBusy(true);
    if (!isGuest) {
      setUnsavedCount((c) => c + 1);
    } else {
      flashBanner(ar.mushaf.guestLocalNotice);
    }
    void saveSessionMarkChange(storageKey, change).finally(() => setBusy(false));
  }

  function flashBanner(text: string) {
    setBanner(text);
    setTimeout(() => setBanner(null), 3000);
  }

  function navigateToPage(targetPage: number) {
    if (targetPage < 1 || targetPage > 604 || targetPage === page) return;
    const targetHref = `${hrefBase}${targetPage}`;
    if (!isGuest && !sessionId && unsavedCount > 0) {
      setLeavePromptTarget(targetHref);
      return;
    }
    router.push(targetHref);
  }

  function onFrameClick(e: MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest('.qw') || target.closest('.ayah') || target.closest('button')) return;
    window.dispatchEvent(new CustomEvent('ghars:toggle-chrome'));
  }

  function onFrameTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0]!;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
  }

  function onFrameTouchEnd(e: TouchEvent<HTMLDivElement>) {
    if (!touchStartRef.current || e.changedTouches.length !== 1) return;
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (pressLong.current) return;
    const touch = e.changedTouches[0]!;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (elapsed > 900) return;
    if (Math.abs(deltaX) >= SWIPE_MIN_X && Math.abs(deltaX) > Math.abs(deltaY) * 1.4) {
      // RTL Mushaf book direction: swipe right (deltaX > 0) -> next page; swipe left (deltaX < 0) -> prev page
      if (deltaX > 0 && page < 604) {
        navigateToPage(page + 1);
      } else if (deltaX < 0 && page > 1) {
        navigateToPage(page - 1);
      }
    }
  }

  function onWordTap(item: WordItem) {
    if (!editable) {
      // Student or viewer mode:
      // 1. If this word has a teacher voice correction, clicking the word plays the teacher's voice!
      if (wordCorrections.has(item.location)) {
        void togglePlayWordCorrection(item.location);
        return;
      }
      // 2. Otherwise, if the verse has student audio, clicking any word in the verse plays the student's verse recitation!
      const [ch, v] = item.location.split(':');
      const verseKey = `${ch}:${v}`;
      if (segmentByVerse.has(verseKey)) {
        void togglePlayVerse(verseKey);
      }
      return;
    }
    if (item.location.startsWith('1:1:')) return flashBanner(ar.mushaf.bismillahBlocked);
    // One click: open/pop up the letters modal so the user can accurately highlight individual letters
    setModalTool(tool);
    setModalSubtype(subtypeId);
    setModal({ location: item.location, text: item.text });
    setLastHighlightedWord({ location: item.location, text: item.text });
  }

  function startPress(item: WordItem) {
    pressLong.current = false;
    pressTimer.current = setTimeout(() => {
      pressLong.current = true;
      if (navigator.vibrate) navigator.vibrate(15);
      if (item.location.startsWith('1:1:')) return flashBanner(ar.mushaf.bismillahBlocked);
      // Long-press: color the whole word directly
      enqueue(() => planWord(rowsRef.current, item.location, tool, subtypeId));
    }, LONG_PRESS_MS);
  }

  function cancelPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  }

  const rowsByLoc = useMemo(() => {
    const m = new Map<string, MarkRow[]>();
    for (const r of rows) {
      const list = m.get(r.location);
      if (list) list.push(r);
      else m.set(r.location, [r]);
    }
    return m;
  }, [rows]);

  const colorOf = (typeId: number, subtype: number | null = null) => {
    const type = typeById.get(typeId);
    return type ? errorColor(type, subtype === null ? undefined : subtypeById.get(subtype)) : '';
  };

  function wordColors(loc: string) {
    const list = [...(rowsByLoc.get(loc) ?? [])].sort((a, b) => Number(a.readonly) - Number(b.readonly));
    let word: string | null = null;
    const letters = new Map<number, string>();
    for (const r of list) {
      if (r.letterIndex === null) {
        if (word === null) word = colorOf(r.typeId, r.subtypeId);
      } else if (!letters.has(r.letterIndex)) {
        letters.set(r.letterIndex, colorOf(r.typeId, r.subtypeId));
      }
    }
    return { word, letters };
  }

  function renderItem(item: LineItem, key: number) {
    if (item.kind === 'badge') {
      const hasVerseAudio = Boolean(liveStudentUrl && segmentByVerse.has(item.verseKey));
      const isPlayingVerse = playingVerseKey === item.verseKey;
      return (
        <span
          key={`b${key}`}
          role={hasVerseAudio ? 'button' : undefined}
          tabIndex={hasVerseAudio ? 0 : undefined}
          onClick={hasVerseAudio ? () => void togglePlayVerse(item.verseKey) : undefined}
          className={`ayah${hasVerseAudio ? ' has-audio' : ''}${isPlayingVerse ? ' playing' : ''}`}
          title={
            hasVerseAudio
              ? `${ar.mushaf.playStudentVerse} (${toAr(item.verseNumber)})`
              : toAr(item.verseNumber)
          }
        >
          {isPlayingVerse ? '⏸' : toAr(item.verseNumber)}
        </span>
      );
    }
    const blocked = item.location.startsWith('1:1:');
    const { word, letters } = wordColors(item.location);
    const hasTeacherVoice = wordCorrections.has(item.location);
    const isPttTarget = editable && lastHighlightedWord?.location === item.location;
    const isPlayingWord = playingWordLoc === item.location;
    const cls = `qw${letters.size ? ' lm' : ''}${blocked ? ' blocked' : ''}${hasTeacherVoice ? ' has-voice' : ''}${isPttTarget ? ' ptt-target' : ''}`;
    const common = {
      'data-loc': item.location,
      title: hasTeacherVoice ? ar.mushaf.playTeacherWord : undefined,
      onPointerDown: () => !blocked && editable && startPress(item),
      onPointerUp: cancelPress,
      onPointerLeave: cancelPress,
      onPointerCancel: cancelPress,
      onClick: blocked
        ? () => flashBanner(ar.mushaf.bismillahBlocked)
        : () => {
            if (!editable || !pressLong.current) onWordTap(item);
          },
      onContextMenu: (e: MouseEvent) => e.preventDefault(),
    };
    if (letters.size) {
      const clusters = clusterize(item.text);
      return (
        <span
          key={`w${key}`}
          className={cls}
          style={{
            color: word ?? undefined,
            backgroundColor: isPlayingWord ? '#d1fae5' : undefined,
          }}
          {...common}
        >
          {clusters.map((cl, i) => (
            <b key={i} style={{ color: letters.get(i) ?? word ?? undefined }}>
              {cl}
            </b>
          ))}
        </span>
      );
    }
    return (
      <span
        key={`w${key}`}
        className={cls}
        style={{
          color: word ?? undefined,
          backgroundColor: isPlayingWord ? '#d1fae5' : undefined,
        }}
        {...common}
      >
        {item.codeV2}
      </span>
    );
  }

  function renderLine(n: number, line: Line) {
    if (line.kind === 'header') {
      return (
        <div key={n} className="hrow" data-line={n}>
          <span className="hrow-name">﴿ سُورَةُ {chapterNames[line.chapterId] ?? ''} ﴾</span>
        </div>
      );
    }
    if (line.kind === 'basmala') {
      return (
        <div key={n} className="hrow" data-line={n}>
          <span className="font-quran text-ink">بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ</span>
        </div>
      );
    }
    return (
      <div key={n} data-line={n} className={`mline${line.flush ? ' flush' : ''}`}>
        {line.markers.map((m) => (
          <span
            key={m}
            data-fit="no"
            className={`mark mark-${m}`}
            title={m === 'sajda' ? 'موضع سجدة' : m === 'hizb' ? 'بداية الحزب' : 'بداية الربع'}
          >
            {m === 'sajda' ? '۩' : m === 'hizb' ? '۞' : ''}
          </span>
        ))}
        {line.items.map((item, i) => renderItem(item, i))}
      </div>
    );
  }

  const modalWordColors = modal ? wordColors(modal.location) : null;
  const letterShortcuts = palette.shortcuts.filter(choice => choice.subtypeId !== null);
  const activeLetterShortcut = letterShortcuts.some(choice =>
    choice.typeId === modalTool && choice.subtypeId === modalSubtype);
  const chooseLetterError = (typeId: number, subtype: number | null) => {
    setModalTool(typeId);
    setModalSubtype(subtype);
  };
  const modalClusters = modal ? clusterize(modal.text) : [];
  /* existing mistake per letter (readonly marks win, same as wordColors) */
  const modalLetterMarks = new Map<number, MarkRow>();
  if (modal) {
    const list = [...(rowsByLoc.get(modal.location) ?? [])].sort(
      (a, b) => Number(a.readonly) - Number(b.readonly),
    );
    for (const r of list) {
      if (r.letterIndex !== null && !modalLetterMarks.has(r.letterIndex)) modalLetterMarks.set(r.letterIndex, r);
    }
  }
  const prev = Math.max(1, page - 1);
  const next = Math.min(604, page + 1);

  return (
    <div className="space-y-3">
      {banner && (
        <p role="status" className="rounded-xl bg-[#20342c] px-4 py-2 text-center text-xs font-bold text-white">
          {banner}
        </p>
      )}
      {!editable && <p className="text-center text-xs font-bold text-amber-brand">{ar.mushaf.sessionReadonly}</p>}

      {/* Interactive audio bar for verses & teacher word corrections on this page */}
      {(pageSegments.length > 0 || wordCorrections.size > 0) && (
        <div className="mx-auto flex max-w-[820px] flex-wrap items-center justify-between gap-2 rounded-xl border border-sand bg-card/90 px-3 py-2 text-xs">
          {pageSegments.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (playingVerseKey) {
                    stopAllAudio();
                  } else if (pageSegments[0]) {
                    void togglePlayVerse(pageSegments[0].verseKey);
                  }
                }}
                className={`rounded-lg border px-2.5 py-1 font-bold transition ${
                  playingVerseKey
                    ? 'border-red-600 bg-red-600 text-white'
                    : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                }`}
              >
                {playingVerseKey
                  ? `⏹ ${ar.mushaf.stopRecitation}`
                  : `▶ ${ar.mushaf.playFromBeginning}`}
              </button>
              <span className="font-bold text-gold-dark">{ar.mushaf.playStudentVerse}:</span>
              {pageSegments.map((seg) => {
                const isPlaying = playingVerseKey === seg.verseKey;
                return (
                  <button
                    key={seg.verseKey}
                    type="button"
                    onClick={() => void togglePlayVerse(seg.verseKey)}
                    className={`rounded-lg border px-2 py-1 font-bold transition ${
                      isPlaying
                        ? 'border-emerald-700 bg-emerald-600 text-white'
                        : 'border-sand bg-white text-gold-dark hover:border-amber-brand'
                    }`}
                  >
                    {isPlaying ? '⏸' : '▶'} {toAr(seg.verseKey)}
                  </button>
                );
              })}
            </div>
          )}
          {wordCorrections.size > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-emerald-800">{ar.mushaf.playTeacherWord}:</span>
              {[...wordCorrections.keys()].map((loc) => {
                const isPlaying = playingWordLoc === loc;
                const label = wordTextByLoc.get(loc) ?? loc;
                return (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => void togglePlayWordCorrection(loc)}
                    className={`rounded-lg border px-2 py-1 font-quran text-sm font-bold transition ${
                      isPlaying
                        ? 'border-emerald-700 bg-emerald-600 text-white'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-600'
                    }`}
                  >
                    {isPlaying ? '⏸' : '🔊'} {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div
        className="mushaf-frame"
        style={familyStyle}
        onClick={onFrameClick}
        onTouchStart={onFrameTouchStart}
        onTouchEnd={onFrameTouchEnd}
      >
        {fontError && (
          <p role="alert" className="py-10 text-center text-sm font-bold text-danger">
            {ar.mushaf.fontError}
          </p>
        )}
        {!fontError && !fontReady && (
          <p className="py-10 text-center text-sm font-bold text-gold-dark">{ar.mushaf.loading}</p>
        )}
        <div ref={containerRef} className="mushaf-lines" style={{ display: fontReady ? undefined : 'none' }}>
          <div className="flex flex-col">{lines.map(([n, line]) => renderLine(n, line))}</div>
          <p className="pt-1 text-center text-sm font-bold text-amber-brand">{toAr(page)}</p>
        </div>
      </div>

      <nav className="sticky bottom-2 z-20 mx-auto flex max-w-[820px] flex-wrap items-center justify-between gap-2 rounded-2xl border border-sand bg-card/95 p-2 shadow-lg backdrop-blur">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => navigateToPage(prev)} disabled={page <= 1} className="btn-secondary px-2 py-1 text-xs">
            {ar.mushaf.prev}
          </button>
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const v = Number(new FormData(e.currentTarget).get('page'));
              if (v >= 1 && v <= 604) navigateToPage(v);
            }}
          >
            <input name="page" type="number" min={1} max={604} key={page} defaultValue={page} dir="ltr" aria-label={ar.mushaf.pageLabel} className="field-input w-16 py-1 text-center text-xs" />
          </form>
          <button type="button" onClick={() => navigateToPage(next)} disabled={page >= 604} className="btn-secondary px-2 py-1 text-xs">
            {ar.mushaf.next}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {quickTypes.map((type) => (
            <button
              key={type.id}
              type="button"
              aria-pressed={tool === type.id}
              onClick={() => {
                setTool(type.id);
                setSubtypeId(
                  type.code === 'harakat_errors'
                    ? subtypes.find((subtype) =>
                        subtype.error_type_id === type.id && subtype.code === 'vowel_form',
                      )?.id ?? null
                    : null,
                );
              }}
              className="flex items-center gap-1 rounded-lg border border-sand bg-white px-2.5 py-1.5 text-xs font-bold text-gold-dark aria-pressed:ring-2 aria-pressed:ring-amber-brand"
            >
              <span className="block h-3 w-3 rounded-full" style={{ background: colorOf(type.id) }} />
              {type.code === 'harakat_errors'
                ? ar.mushaf.harakat
                : type.name_ar}
            </button>
          ))}
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              setShowAdvanced(false);
              setAdvancedOpen(true);
            }}
            className="rounded-lg border border-gold bg-card px-2.5 py-1.5 text-xs font-bold text-gold-dark"
          >
            {ar.mushaf.errorPalette.more}
          </button>

          {/* Push-to-Talk button for the teacher in a session */}
          {editable && sessionId && appearance.showPttButton && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pttUploading}
                onPointerDown={(e) => {
                  e.preventDefault();
                  void startPttRecording();
                }}
                onPointerUp={(e) => {
                  e.preventDefault();
                  stopPttRecording();
                }}
                onPointerLeave={() => {
                  if (pttRecording) stopPttRecording();
                }}
                onPointerCancel={() => {
                  if (pttRecording) stopPttRecording();
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={`flex select-none items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  pttRecording
                    ? 'animate-pulse border-red-600 bg-red-600 text-white'
                    : lastHighlightedWord
                      ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                      : 'border-sand bg-white text-ink/60'
                }`}
              >
                <span>🎙️</span>
                <span>
                  {pttRecording
                    ? ar.mushaf.pttRecording
                    : pttUploading
                      ? ar.mushaf.pttSaving
                      : ar.mushaf.pttHold}
                </span>
                {lastHighlightedWord && (
                  <span className="rounded bg-black/20 px-1.5 py-0.5 font-quran text-sm">
                    {lastHighlightedWord.text}
                  </span>
                )}
              </button>
              {lastHighlightedWord && wordCorrections.has(lastHighlightedWord.location) && (
                <button
                  type="button"
                  onClick={() => void togglePlayWordCorrection(lastHighlightedWord.location)}
                  className="rounded-lg border border-emerald-600 bg-emerald-50 px-2 py-1.5 text-xs font-bold text-emerald-900"
                  title={ar.mushaf.playTeacherWord}
                >
                  {playingWordLoc === lastHighlightedWord.location ? '⏸' : '🔊'}
                </button>
              )}
            </div>
          )}

          {/* Record button on main Mushaf page (creates & segments a recitation session from any page) */}
          {editable && !sessionId && (
            <QuickMushafRecorder
              currentPage={page}
              isGuest={isGuest}
              contacts={contacts}
            />
          )}

          {/* Save button in bottom toolbar when signed in and there are unsaved marks */}
          {editable && !isGuest && unsavedCount > 0 && (
            <button
              type="button"
              disabled={savingAll}
              onClick={() => void handleSaveMarks()}
              className="btn-primary px-3 py-1.5 text-xs"
            >
              {savingAll
                ? ar.mushaf.saving
                : `${sessionId ? ar.mushaf.saveSession : ar.mushaf.saveMarks} (${toAr(unsavedCount)})`}
            </button>
          )}

          {busy && <span className="text-xs text-ink/50">{ar.mushaf.saving}</span>}
        </div>
      </nav>

      {/* Unsaved marks confirmation dialog before leaving */}
      {leavePromptTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setLeavePromptTarget(null)}
        >
          <div className="card w-full max-w-md space-y-4" onClick={(e) => e.stopPropagation()}>
            <p className="text-sm font-bold text-gold-dark">{ar.mushaf.unsavedLeavePrompt}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={savingAll}
                onClick={async () => {
                  const target = leavePromptTarget;
                  const ok = await handleSaveMarks();
                  if (ok && target) {
                    setLeavePromptTarget(null);
                    router.push(target);
                  }
                }}
                className="btn-primary px-4 py-2 text-xs"
              >
                {ar.mushaf.saveAndLeave}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = leavePromptTarget;
                  await clearSessionMarkChanges(storageKey);
                  setUnsavedCount(0);
                  setLeavePromptTarget(null);
                  if (target) router.push(target);
                }}
                className="btn-secondary px-4 py-2 text-xs text-danger"
              >
                {ar.mushaf.discardAndLeave}
              </button>
              <button
                type="button"
                onClick={() => setLeavePromptTarget(null)}
                className="btn-secondary px-4 py-2 text-xs"
              >
                {ar.mushaf.stayHere}
              </button>
            </div>
          </div>
        </div>
      )}

      {advancedOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ar.mushaf.errorPalette.more}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-2 sm:items-center sm:p-4"
          onClick={() => setAdvancedOpen(false)}
        >
          <div
            className="card max-h-[82dvh] w-full max-w-2xl overflow-y-auto space-y-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-bold text-gold-dark">{ar.mushaf.errorPalette.more}</h2>
              <button
                type="button"
                onClick={() => setAdvancedOpen(false)}
                className="btn-secondary px-3 py-1 text-xs"
              >
                {ar.mushaf.close}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {palette.shortcuts.map(choice => (
                <button
                  key={choice.code}
                  type="button"
                  aria-pressed={tool === choice.typeId && subtypeId === choice.subtypeId}
                  className="flex min-h-11 items-center gap-2 rounded-lg border border-sand px-3 py-2 text-start font-bold text-gold-dark"
                  onClick={() => {
                    setTool(choice.typeId);
                    setSubtypeId(choice.subtypeId);
                    setAdvancedOpen(false);
                  }}
                >
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: choice.color }} />
                  {choice.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn-secondary text-xs"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced(!showAdvanced)}
            >
              {ar.mushaf.advancedErrors}
            </button>
            {showAdvanced && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {orderedTypes
                    .filter((type) => subtypes.some((subtype) => subtype.error_type_id === type.id))
                    .map((type) => (
                      <button
                        key={type.id}
                        type="button"
                        aria-pressed={advancedTypeId === type.id}
                        onClick={() => setAdvancedTypeId(type.id)}
                        className="flex items-center gap-1.5 rounded-xl border border-sand bg-white px-3 py-2 text-xs font-bold text-gold-dark aria-pressed:ring-2 aria-pressed:ring-amber-brand"
                      >
                        <span className="block h-3 w-3 rounded-full" style={{ background: colorOf(type.id) }} />
                        {type.name_ar}
                      </button>
                    ))}
                </div>

                {advancedTypeId && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {subtypes
                      .filter((subtype) => subtype.error_type_id === advancedTypeId)
                      .map((subtype) => (
                        <button
                          key={subtype.id}
                          type="button"
                          onClick={() => {
                            setTool(subtype.error_type_id);
                            setSubtypeId(subtype.id);
                            setAdvancedOpen(false);
                          }}
                          className="rounded-xl border border-sand bg-white px-3 py-3 text-start text-sm font-bold text-ink transition active:scale-[0.98] hover:border-amber-brand"
                        >
                          {subtype.name_ar}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {modal && modalWordColors && (
        <div role="dialog" aria-modal="true" aria-label={modal.text} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setModal(null)}>
          <div className="card max-h-[90dvh] w-full max-w-2xl space-y-4 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-quran text-xl font-bold text-gold-dark">{modal.text}</h2>
              <button type="button" onClick={() => setModal(null)} className="btn-secondary px-3 py-1 text-xs">
                {ar.mushaf.close}
              </button>
            </div>
            <div className="flex flex-wrap items-start justify-center gap-2 py-2 font-quran text-3xl" dir="rtl" style={{ fontFamily: 'var(--font-quran), serif' }}>
              {modalClusters.map((cl, i) => {
                const letterMark = modalLetterMarks.get(i);
                return (
                  <span key={i} className="flex flex-col items-center gap-0.5">
                    <button
                      type="button"
                      disabled={!editable}
                      aria-pressed={!!letterMark}
                      onClick={() => {
                        if (modalTool === null) return;
                        enqueue(() => planLetter(rowsRef.current, modal.location, i, modalTool, modalSubtype));
                      }}
                      className="rounded-xl border-2 border-sand bg-white px-2 py-1 leading-loose transition active:scale-95 disabled:opacity-60 aria-pressed:border-amber-brand"
                      style={{ color: modalWordColors.letters.get(i) ?? modalWordColors.word ?? undefined }}
                    >
                      {cl}
                    </button>
                    {letterMark && (
                      <span className="text-[10px] font-bold leading-none" style={{ color: colorOf(letterMark.typeId, letterMark.subtypeId) }}>
                        {(letterMark.subtypeId === null ? undefined : subtypeById.get(letterMark.subtypeId)?.name_ar)
                        ?? typeById.get(letterMark.typeId)?.name_ar}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
            <p
              className={`text-center text-xs${modalTool === null ? ' font-bold' : ' text-ink/60'}`}
              style={modalTool === null ? { color: '#b45309' } : undefined}
            >
              {modalTool === null ? ar.mushaf.chooseKindFirst : ar.mushaf.letterHint}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {palette.categories.map(choice => (
                <button
                  key={choice.typeId}
                  type="button"
                  disabled={!editable}
                  aria-pressed={!activeLetterShortcut && modalTool === choice.typeId}
                  onClick={() => chooseLetterError(choice.typeId, choice.subtypeId)}
                  className="flex items-center gap-1.5 rounded-lg border border-sand bg-white px-2 py-1 text-xs font-bold text-gold-dark aria-pressed:ring-2 aria-pressed:ring-gold-dark"
                >
                  <span className="h-3 w-3 rounded-full" style={{ background: choice.color }} />
                  {choice.label}
                </button>
              ))}
            </div>
            <details open={activeLetterShortcut || undefined} className="text-center">
              <summary className="cursor-pointer text-xs font-bold text-gold-dark">{ar.mushaf.errorPalette.more}</summary>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                {letterShortcuts.map(choice => (
                  <button
                    key={choice.code}
                    type="button"
                    disabled={!editable}
                    aria-pressed={modalTool === choice.typeId && modalSubtype === choice.subtypeId}
                    onClick={() => chooseLetterError(choice.typeId, choice.subtypeId)}
                    className="flex items-center gap-1.5 rounded-lg border border-sand bg-white px-2 py-1 text-xs font-bold text-gold-dark aria-pressed:ring-2 aria-pressed:ring-gold-dark"
                  >
                    <span className="h-3 w-3 rounded-full" style={{ background: choice.color }} />
                    {choice.label}
                  </button>
                ))}
              </div>
              {modalTool !== null && subtypes.some((subtype) => subtype.error_type_id === modalTool) && (
                <select
                  aria-label={ar.mushaf.advancedErrors}
                  value={modalSubtype ?? ''}
                  onChange={(e) => setModalSubtype(e.target.value ? Number(e.target.value) : null)}
                  className="field-input mx-auto w-auto py-1 text-xs"
                >
                  <option value="">{ar.mushaf.anySubtype}</option>
                  {subtypes
                    .filter((s) => s.error_type_id === modalTool)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name_ar}
                      </option>
                    ))}
                </select>
              )}
            </details>
          </div>
        </div>
      )}
    </div>
  );
}
