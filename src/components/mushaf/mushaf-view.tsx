'use client';

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import type { ErrorSubtype, ErrorType } from '@/lib/mushaf/load';
import type { Line, LineItem, WordItem } from '@/lib/mushaf/model';
import { errorColor, errorPalette } from '@/lib/mushaf/error-palette';
import { clusterize } from '@/lib/mushaf/clusters';
import { GapPicker } from './gaps';
import { sessionMark, planLetter, planWord, type MarkPlan, type MarkRow, type Tool } from '@/lib/mushaf/plan';
import {
  localWordClip,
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
import { syncPersonalMarks } from '@/lib/mushaf/personal-marks-sync';
import { toArabicDigits } from '@/lib/utils';
import { WordRecorder } from './word-recorder';
import { deleteWordCorrection } from '@/lib/actions/word-corrections';
import { TajweedPicker } from './tajweed-picker';
import { CorrectionToolbar, CorrectionToolOptions } from './correction-toolbar';
import { RECITATION_TOOLBAR, correctionTools, toolbarLayout, type CorrectionTool } from '@/lib/mushaf/correction-toolbar';
import { useCorrectionToolbars } from '@/lib/mushaf/correction-toolbar-storage';
import { ayahAudioUrl, stopListening, useMushafListening, wordAudioUrl } from '@/lib/mushaf/listening';
import { ReaderTop } from './reader-top';
import { MarkedGlyph, MushafLine } from './mushaf-line';
import { loadPageFont, OPENING_VERSE_GLYPHS, usePageFont } from './page-font';
import { createClient } from '@/lib/supabase/client';
import { FormMessage } from '@/components/form-feedback';
import { Sheet } from '@/components/sheet';
import { all, matches, type Filter } from '@/lib/mushaf/reading';
import { fitLines } from './fit';
import './mushaf.css';

export type { MarkRow };

export type VerseSegmentAudio = {
  verseKey: string;
  startMs: number;
  endMs: number;
};

export type WordCorrectionAudio = {
  gapIndex?:number|null;
  markerId?:string;
  location: string;
  audioUrl: string;
};

const EMPTY_SEGMENTS: VerseSegmentAudio[] = [];
const EMPTY_WORD_CORRECTIONS: WordCorrectionAudio[] = [];

type Props = {
  page: number;
  lines: Array<[number, Line]>;
  chapterNames: Record<number, string>;
  types: ErrorType[];
  subtypes: ErrorSubtype[];
  initialMarks: MarkRow[];
  marksUnavailable?: boolean;
  historyUnavailable?: boolean;
  readingNotice?: ReactNode;
  sessionSettings?: boolean;
  history?: MarkRow[];
  hrefBase: string;
  sessionId: string | null;
  canEdit: boolean;
  isGuest?: boolean;
  localStoreKey?: string;
  studentAudioUrl?: string | null;
  verseSegments?: VerseSegmentAudio[];
  initialWordCorrections?: WordCorrectionAudio[];
};

function audioKey(location:string,gap?:number|null){return gap==null?location:location+'#'+gap}
const LONG_PRESS_MS = 400;
const SWIPE_MIN_X = 60;

export function MushafView(props: Props) {
  const {
    page,
    lines,
    chapterNames,
    types: sourceTypes,
    subtypes,
    initialMarks,
    history,
    hrefBase,
    sessionId,
    canEdit,
    isGuest = false,
    localStoreKey,
    studentAudioUrl = null,
    verseSegments = EMPTY_SEGMENTS,
    initialWordCorrections = EMPTY_WORD_CORRECTIONS,
  } = props;
  const router = useRouter();
  const storageKey = localStoreKey ?? sessionId ?? 'self';

  const personal = !sessionId && (isGuest || !!localStoreKey?.startsWith('self:'));
  const types = useMemo(() => personal && !sourceTypes.some(t=>t.code==='addition')
    ? [...sourceTypes,{id:-1,code:'addition',name_ar:ar.flow.addition,color_hex:'#1d4ed8'}]
    : sourceTypes,[personal,sourceTypes]);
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
    const byCode = new Map(types.filter(t=>sessionId || personal || t.code!=='addition').map((t) => [t.code, t]));
    const ordered = appearance.orderedTypeCodes
      .map((code) => byCode.get(code))
      .filter((t): t is ErrorType => t !== undefined);
    const remaining = types.filter((t) => (sessionId || personal || t.code!=='addition') && !appearance.orderedTypeCodes.includes(t.code));
    return [...ordered, ...remaining];
  }, [types, appearance.orderedTypeCodes, sessionId]);

  const sessionToolbars = useCorrectionToolbars(storageKey.split(':')[1] ?? storageKey, sessionId ?? undefined);
  const toolbar = sessionId ? sessionToolbars.active : RECITATION_TOOLBAR;
  const options = useMemo(() => correctionTools(types, subtypes), [types, subtypes]);
  const { visible: quickTools, more: extraTools } = useMemo(() => toolbarLayout(toolbar, options), [toolbar, options]);
  const defaultTool: Tool = quickTools[0]?.typeId ?? types[0]?.id ?? 'erase';
  const defaultSubtype = quickTools[0]?.subtypeId ?? null;

  const [rows, setRows] = useState<MarkRow[]>(initialMarks);
  const rowsRef = useRef<MarkRow[]>(initialMarks);
  const [tool, setTool] = useState<Tool>(defaultTool);
  const [subtypeId, setSubtypeId] = useState<number | null>(defaultSubtype);
  const additionId=types.find(t=>t.code==='addition')?.id;
  const [gapWord,setGapWord]=useState<Pick<WordItem, 'location' | 'text'> | null>(null);
  const palette = useMemo(() => errorPalette(types, subtypes), [types, subtypes]);
  const subtypeById = useMemo(() => new Map(subtypes.map(subtype => [subtype.id, subtype])), [subtypes]);
  const [modalTool, setModalTool] = useState<Tool | null>(null);
  const [modalSubtype, setModalSubtype] = useState<number | null>(null);
  const [tajweedOpen, setTajweedOpen] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedTypeId, setAdvancedTypeId] = useState<number | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<{ location: string; text: string } | null>(null);

  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  // Audio playback & Push-to-Talk state
  const [liveStudentUrl, setLiveStudentUrl] = useState<string | null>(studentAudioUrl);
  const [liveSegments, setLiveSegments] = useState<VerseSegmentAudio[]>(verseSegments);
  const [wordCorrections, setWordCorrections] = useState<Map<string, string>>(
    () => new Map(initialWordCorrections.map((c) => [audioKey(c.location,c.gapIndex), c.audioUrl])),
  );
  const [lastHighlightedWord, setLastHighlightedWord] = useState<{ location: string; text: string; gapIndex?:number } | null>(
    null,
  );
  const [listening, setListening] = useState(false);
  const reference = useMushafListening(storageKey + ':' + page);
  function playReference(key: string, word: boolean) {
    if (reference.playing !== key) stopAllAudio();
    void reference.toggle(key, word ? wordAudioUrl(key) : ayahAudioUrl(key));
  }

  const [playingVerseKey, setPlayingVerseKey] = useState<string | null>(null);
  const [playingWordLoc, setPlayingWordLoc] = useState<string | null>(null);
  const fullAudioRef = useRef<HTMLAudioElement>(null);
  const fullPausedByUser = useRef<HTMLAudioElement | null>(null);
  const studentAudioRef = useRef<HTMLAudioElement | null>(null);
  const studentTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wordAudioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressLong = useRef(false);

  const editable = canEdit && (!!sessionId || personal);
  const [filter, setFilter] = useState<Filter>(all);
  const [pickVoice,setPickVoice]=useState(false);
  const [playingFull,setPlayingFull]=useState(false);
  useEffect(() => {
    if (!sessionId || !canEdit) return;
    try {
      const value = JSON.parse(sessionStorage.getItem('ghars:tool:' + storageKey) ?? 'null');
      if (value && (value.preset ?? RECITATION_TOOLBAR.id) === toolbar.id &&
          types.some(t => t.id === value.tool)) {
        setTool(value.tool);
        setSubtypeId(value.subtypeId ?? null);
        return;
      }
    } catch {}
    setTool(defaultTool);
    setSubtypeId(defaultSubtype);
  }, [sessionId, canEdit, storageKey, toolbar.id, defaultTool, defaultSubtype, types]);

  function selectTool(typeId: number, subtype: number | null) {
    setListening(false);
    reference.stop();
    setPickVoice(false);
    setTool(typeId);
    setSubtypeId(subtype);
    if (sessionId && canEdit) {
      try {
        sessionStorage.setItem('ghars:tool:' + storageKey, JSON.stringify({
          tool: typeId, subtypeId: subtype, preset: toolbar.id,
        }));
      } catch {}
    }
  }

  function pickTool(item: CorrectionTool) {
    setMoreToolsOpen(false);
    setPickVoice(false);
    if (item.code === 'tajweed') {
      setListening(false);
      reference.stop();
      setTajweedOpen(true);
      return;
    }
    selectTool(item.typeId, item.subtypeId);
  }
  const [detail, setDetail] = useState<string | null>(null);
  const [voice,setVoice] = useState<{path:string;url:string}>();
  const owner = localStoreKey?.startsWith('self:') ? localStoreKey.slice(5) : '';
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (
        document.querySelector('dialog[open],[role="dialog"]') ||
        (event.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')
      )
        return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        navigateToPage(page + (event.key === 'ArrowLeft' ? 1 : -1));
      }
    }
    function refresh() {
      if (!personal) return;
      try {
        setFilter(JSON.parse(sessionStorage.getItem('ghars:filter:' + (owner || 'guest')) || 'null') || all);
      } catch {}
    }
    refresh();
    window.addEventListener('keydown', keys);
    window.addEventListener('ghars:filter', refresh);
    return () => {
      window.removeEventListener('keydown', keys);
      window.removeEventListener('ghars:filter', refresh);
    };
  }, [sessionId, page, owner, hrefBase, router, storageKey, canEdit]);
  useEffect(() => {
    setLiveStudentUrl(studentAudioUrl);
  }, [studentAudioUrl]);

  useEffect(() => {
    setLiveSegments(verseSegments);
  }, [verseSegments]);

  useEffect(() => {
    setWordCorrections(new Map(initialWordCorrections.map((c) => [audioKey(c.location,c.gapIndex), c.audioUrl])));
  }, [initialWordCorrections]);

  // Listen for live verse segmentation events dispatched by SessionAudioRecorder on the same page
  useEffect(() => {
    function onLiveSegments(event: Event) {
      const custom = event as CustomEvent<{ sessionId: string; audioUrl: string; segments: VerseSegmentAudio[] }>;
      if (custom.detail && custom.detail.sessionId === sessionId) {
        setLiveStudentUrl(custom.detail.audioUrl || null);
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
      activeStore.audioUrl
    ) {
      setLiveStudentUrl(activeStore.audioUrl);
      setLiveSegments(activeStore.segments);
    }
    return () => window.removeEventListener('ghars:live-segments', onLiveSegments);
  }, [sessionId]);

  useEffect(
    () => () => {
      if (studentTimerRef.current) clearInterval(studentTimerRef.current);
      studentAudioRef.current?.pause();
      studentAudioRef.current=null;
      wordAudioRef.current?.pause();
    },
    [],
  );

  const segmentByVerse = useMemo(() => new Map(liveSegments.map((s) => [s.verseKey, s])), [liveSegments]);

  const wordTextByLoc = useMemo(() => {
    const map = new Map<string, string>();
    for (const [, line] of lines) {
      if (line.kind !== 'words') continue;
      for (const item of line.items) if (item.kind === 'word') map.set(item.location,item.text);
    }
    return map;
  }, [lines]);

  async function toggleFull(){
    const audio=fullAudioRef.current;
    if(!audio)return;
    if(!audio.paused){fullPausedByUser.current=audio;audio.pause();return}
    stopAllAudio(true);
    if(audio.ended)audio.currentTime=0;
    else if(fullPausedByUser.current===audio)audio.currentTime=Math.max(0,audio.currentTime-2.5);
    fullPausedByUser.current=null;
    try {await audio.play()}
    catch(error){
      if(error instanceof DOMException && error.name==='AbortError')return;
      setPlayingFull(false);
      flashBanner(ar.flow.playFailed);
    }
  }

  function stopAllAudio(keepFull = false) {
    stopListening();
    if (!keepFull) fullAudioRef.current?.pause();
    if (studentTimerRef.current) {
      clearInterval(studentTimerRef.current);
      studentTimerRef.current = null;
    }
    studentAudioRef.current?.pause();
    studentAudioRef.current=null;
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

    const finalEndSec = seg.endMs / 1000;
    const audio = new Audio(liveStudentUrl);
    studentAudioRef.current = audio;
    audio.currentTime = seg.startMs / 1000;
    setPlayingVerseKey(verseKey);
    try {
      await audio.play();
      if(studentAudioRef.current!==audio || audio.paused)return;
      studentTimerRef.current = setInterval(() => {
        if (audio.currentTime >= finalEndSec || audio.ended) {
          audio.pause();
          if (studentTimerRef.current) clearInterval(studentTimerRef.current);
          studentTimerRef.current = null;
          setPlayingVerseKey(null);
          return;
        }
      }, 60);
    } catch {
      if(studentAudioRef.current!==audio)return;
      flashBanner(ar.flow.playFailed);
      setPlayingVerseKey(null);
    }
  }

  async function togglePlayWordCorrection(location:string,gap?:number) {
    if (playingWordLoc === location) {
      stopAllAudio();
      return;
    }
    const url = wordCorrections.get(audioKey(location,gap));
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

  function commit(next: MarkRow[]) {
    rowsRef.current = next;
    setRows(next);
  }

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      if (!canEdit) {
        commit(initialMarks);
        return;
      }
      await flushSessionMarkChanges(storageKey);
      const changes = await getSessionMarkChanges(storageKey);
      if (!cancelled) {
        const local = personal ? await getSessionMarkChanges(storageKey+':additions') : [];
        if(cancelled)return;
        commit(mergeSessionMarkChanges(mergeSessionMarkChanges(initialMarks,local), changes));
        if(owner && changes.length) syncNotebook();
      }
    }
    void hydrate().catch(() => flashBanner(ar.flow.markError));
    return () => {
      cancelled = true;
    };
  }, [initialMarks, storageKey, isGuest, canEdit]);


  const { fontReady, basmalaFont } = usePageFont(page);

  // Keep personal reading swipes fast without prefetching session or viewer data.
  useEffect(() => {
    const prevPage = Math.max(1, page - 1);
    const nextPage = Math.min(604, page + 1);
    const timer = setTimeout(() => {
      if (prevPage !== page) {
        if (personal) router.prefetch(`${hrefBase}${prevPage}`);
        if (page !== 2) void loadPageFont(prevPage).catch(() => {});
      }
      if (nextPage !== page) {
        if (personal) router.prefetch(`${hrefBase}${nextPage}`);
        void loadPageFont(nextPage).catch(() => {});
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [page, hrefBase, personal, router]);

  const openingVerseGlyphs = OPENING_VERSE_GLYPHS[page];
  const familyStyle = { '--qcf': fontReady ? `'QCFV2 P${page}'` : 'var(--font-quran)' } as CSSProperties;

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    fitLines(el);
    const ro = new ResizeObserver(() => fitLines(el));
    ro.observe(el);
    const t = setTimeout(() => fitLines(el), 400);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [fontReady, basmalaFont, lines]);

  /* Apply changes instantly in memory and persist them locally for the final batch send. */
  function enqueue(build: () => MarkPlan | null) {
    if (!editable) return;
    const plan = build();
    if (!plan) return;
    if(plan.location.startsWith("1:1:")) return flashBanner(ar.mushaf.bismillahBlocked);
    const removeIds = new Set(plan.removeIds);
    const insertId = plan.insert ? crypto.randomUUID() : null;
    const next = rowsRef.current.filter((row) => !removeIds.has(row.id));
    if (plan.insert) {
      next.push({
        id: insertId!,
        location: plan.location,
        letterIndex: plan.insert.letterIndex,
        gapIndex: plan.insert.gapIndex, note:plan.insert.note,
        typeId: plan.insert.typeId,
        subtypeId: plan.insert.subtypeId,
        readonly: false,
      });
      // Automatically link Push-to-Talk to the last highlighted word
      const text = wordTextByLoc.get(plan.location) ?? plan.location;
      setLastHighlightedWord({ location: plan.location, text, gapIndex:plan.insert.gapIndex });
    } else {
      // If all marks on this word were erased and it was the PTT target, clear or keep if other marks remain
      const remainingOnLoc = next.some((r) => r.location === plan.location);
      if (remainingOnLoc) {
        const text = wordTextByLoc.get(plan.location) ?? plan.location;
        setLastHighlightedWord({ location: plan.location, text });
      } else if (lastHighlightedWord?.location === plan.location) setLastHighlightedWord(null);
    }
    const before = rowsRef.current;
    commit(next);
    const deviceOnly = personal && (plan.insert?.typeId===-1 ||
      before.some(row=>row.typeId===-1 && removeIds.has(row.id)));
    const change: LocalMarkChange = {
      ...plan,
      id: crypto.randomUUID(),
      insertId,
      createdAt: Date.now(),
    };
    if(deviceOnly){
      void saveSessionMarkChange(storageKey+':additions',change)
        .then(()=>flashBanner(ar.mushaf.deviceOnly)).catch(()=>flashBanner(ar.flow.markError));
      return;
    }
    setBusy(true);
    void saveSessionMarkChange(storageKey, change)
      .then(syncNotebook)
      .catch(() => flashBanner(ar.common.unexpected))
      .finally(() => setBusy(false));
  }

  function syncNotebook(){
    if(!owner)return;
    void syncPersonalMarks(storageKey,owner).then(changed=>{if(changed)router.refresh()})
      .catch(()=>flashBanner(ar.mushaf.saveFailed));
  }
  useEffect(()=>{
    if(!owner)return;
    window.addEventListener('online',syncNotebook);
    return ()=>window.removeEventListener('online',syncNotebook);
  },[storageKey,owner]);

  const [clipVersion,setClipVersion]=useState(0);
  useEffect(()=>{
    if(!personal || !lastHighlightedWord)return;
    const {location,gapIndex}=lastHighlightedWord;
    const key=audioKey(location,gapIndex);
    let active=true,url='';
    setWordCorrections(new Map());
    void localWordClip(storageKey,key).then(clip=>{
      if(!active || !clip)return;
      url=URL.createObjectURL(clip.audio);
      setWordCorrections(new Map([[key,url]]));
    }).catch(()=>flashBanner(ar.flow.markError));
    return ()=>{active=false;if(url)URL.revokeObjectURL(url)};
  },[personal,storageKey,lastHighlightedWord,clipVersion]);

  function flashBanner(text: string) {
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    setBanner(text);
    bannerTimer.current = setTimeout(() => setBanner(null), 3000);
  }

  function navigateToPage(targetPage: number) {
    if (targetPage < 1 || targetPage > 604 || targetPage === page) return;
    const targetHref = `${hrefBase}${targetPage}`;
    stopAllAudio();
    router.push(targetHref);
  }

  function onFrameClick(e: MouseEvent<HTMLDivElement>) {
    if (pressLong.current) return;
    if (sessionId && editable) return;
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
    if (pressLong.current && pressTimer.current) return;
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
    if(editable && pickVoice){
      setLastHighlightedWord({location:item.location,text:item.text});
      setPickVoice(false);
      return;
    }
    if (!editable) {
      if ((owner || !sessionId || rowsByLoc.get(item.location)?.some(r=>r.historical || r.gapIndex!=null)) && rowsByLoc.has(item.location)) {
        setDetail(item.location);
        return;
      }
      // Student or viewer mode:
      // 1. If this word has a teacher voice correction, clicking the word plays the teacher's voice!
      if (!editable && wordCorrections.has(item.location)) {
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
    if(tool===additionId){
      setGapWord(item);
      return;
    }
    setModalTool(tool);
    setModalSubtype(subtypeId);
    setModal({ location: item.location, text: item.text });
  }

  useEffect(() => cancelPress, [page, editable, tool, subtypeId]);

  function startPress(item: WordItem) {
    cancelPress();
    pressLong.current = false;
    pressTimer.current = setTimeout(() => {
      if (pickVoice) return;
      pressLong.current = true;
      if(tool==='erase') enqueue(()=>planWord(rowsRef.current,item.location,tool,subtypeId));
      else enqueue(()=>sessionMark(rowsRef.current,item.location,tool,subtypeId,null,tool===additionId?0:undefined));
      if (navigator.vibrate) navigator.vibrate(15);
    }, LONG_PRESS_MS);
  }

  function cancelPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  }

  const rowsByLoc = useMemo(() => {
    const m = new Map<string, MarkRow[]>();
    for (const r of history ? [...rows,...history] : rows) {
      if (personal && !matches(r, filter, owner)) continue;
      const list = m.get(r.location);
      if (list) list.push(r);
      else m.set(r.location, [r]);
    }
    return m;
  }, [rows, owner, filter, history, personal]);

  const colorOf = (typeId: number, subtype: number | null = null) => {
    const type = typeById.get(typeId);
    return type ? errorColor(type, subtype === null ? undefined : subtypeById.get(subtype)) : '';
  };

  function wordColors(loc: string) {
    const list = [...(rowsByLoc.get(loc) ?? [])].sort((a, b) => Number(a.readonly) - Number(b.readonly));
    let word: string | null = null;
    const letters = new Map<number, string>();
    const current = list.some(r=>!r.historical && r.gapIndex==null);
    for (const r of list) {
      if(r.gapIndex!=null || (current && r.historical)) continue;
      const color = r.historical && sessionId ? 'color-mix(in srgb, '+colorOf(r.typeId, r.subtypeId)+' 80%, white)' : colorOf(r.typeId, r.subtypeId);
      if (r.letterIndex === null) {
        if (word === null) word = color;
      } else if (!letters.has(r.letterIndex)) {
        letters.set(r.letterIndex, color);
      }
    }

    return { word, letters };
  }

  function renderItem(item: LineItem, key: number) {
    if (item.kind === 'badge') {
      const hasVerseAudio = listening || Boolean(liveStudentUrl && segmentByVerse.has(item.verseKey));
      const isPlayingVerse = (listening ? reference.playing : playingVerseKey) === item.verseKey;
      const verseLabel = listening ? ar.listening.ayah : ar.mushaf.playStudentVerse;
      const playVerse = () => listening ? playReference(item.verseKey, false) : void togglePlayVerse(item.verseKey);
      const verseGlyph = fontReady ? openingVerseGlyphs?.[item.verseNumber - 1] : undefined;
      return (
        <span
          key={`b${key}`}
          role={hasVerseAudio ? 'button' : undefined}
          tabIndex={hasVerseAudio ? 0 : undefined}
          aria-label={hasVerseAudio ? verseLabel+' '+toArabicDigits(item.verseNumber) : undefined}
          aria-pressed={hasVerseAudio ? isPlayingVerse : undefined}
          onKeyDown={hasVerseAudio ? event=>{
            if(event.key==='Enter'||event.key===' '){
              event.preventDefault();
              playVerse();
            }
          }:undefined}
          onClick={hasVerseAudio ? playVerse : undefined}
          className={`ayah${verseGlyph ? ' ayah-qcf' : ''}${hasVerseAudio ? ' has-audio' : ''}${isPlayingVerse ? ' playing' : ''}`}
          title={
            hasVerseAudio
              ? `${verseLabel} (${toArabicDigits(item.verseNumber)})`
              : toArabicDigits(item.verseNumber)
          }
        >
          {verseGlyph ? <span aria-hidden="true">{verseGlyph}</span> : isPlayingVerse ? '⏸' : toArabicDigits(item.verseNumber)}
        </span>
      );
    }
    const blocked = item.location.startsWith('1:1:');
    const { word, letters } = wordColors(item.location);
    const hasTeacherVoice = wordCorrections.has(item.location);
    const isPttTarget =
      sessionId && appearance.showPttButton && editable && lastHighlightedWord?.location === item.location;
    const isPlayingWord =
      reference.playing === item.location ||
      playingWordLoc === item.location ||
      playingVerseKey === item.location.split(':').slice(0, 2).join(':');
    const cls = `qw${letters.size ? ' lm' : ''}${blocked ? ' blocked' : ''}${hasTeacherVoice ? ' has-voice' : ''}${isPttTarget ? ' ptt-target' : ''}`;
    const marks=rowsByLoc.get(item.location)??[];
    const gaps=marks.filter(r=>r.gapIndex!=null);
    const common = {
      'data-before': gaps.some(r=>r.gapIndex===0)||undefined,
      'data-inner': gaps.some(r=>r.gapIndex!>0)||undefined,
      'data-multiple':new Set(marks.filter(r=>!r.historical && r.gapIndex==null).map(r=>r.id)).size>1||undefined,
      id: 'word-'+item.location,
      'data-loc': item.location,
      role: listening ? 'button' : undefined,
      tabIndex: listening ? 0 : undefined,
      'aria-label': listening ? ar.listening.word + ' ' + item.text : undefined,
      'aria-pressed': listening ? reference.playing === item.location : undefined,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (listening && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          playReference(item.location, true);
        }
      },
      title: hasTeacherVoice ? ar.mushaf.playTeacherWord : undefined,
      onPointerDown: (event: React.PointerEvent) => {
        if (!event.isPrimary) return cancelPress();
        if (!listening && !blocked && editable && event.button === 0) startPress(item);
      },
      onPointerUp: cancelPress,
      onPointerLeave: cancelPress,
      onPointerCancel: cancelPress,
      onClick: listening ? () => playReference(item.location, true) : blocked
        ? () => flashBanner(ar.mushaf.bismillahBlocked)
        : () => {
          // Mount the sheet after the click, so a touch cannot also click a newly mounted control.
          if (!editable || !pressLong.current) onWordTap(item);
          pressLong.current = false;
        },
      onContextMenu: (e: MouseEvent) => e.preventDefault(),
    };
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
        {!letters.size ? (fontReady ? item.codeV2 : item.text) : fontReady ? (
          <MarkedGlyph item={item} letters={letters} />
        ) : clusterize(item.text).map((cl, i) => (
          <span key={i} style={{ color: letters.get(i) }}>{cl}</span>
        ))}
      </span>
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
      if (r.letterIndex !== null && !modalLetterMarks.has(r.letterIndex))
        modalLetterMarks.set(r.letterIndex, r);
    }
  }

  function referenceButtons(location: string) {
    const verse = location.split(':').slice(0, 2).join(':');
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" aria-pressed={reference.playing === location}
          onClick={() => playReference(location, true)}>{ar.listening.word}</button>
        <button type="button" className="btn-secondary" aria-pressed={reference.playing === verse}
          onClick={() => playReference(verse, false)}>
          {reference.playing === verse && <span aria-hidden="true">⏹ </span>}{ar.listening.ayah}
        </button>
        <small className="w-full">{ar.listening.credit}</small>
        {reference.failed && <span role="status">{ar.flow.playFailed}</span>}
      </div>
    );
  }

  const activeTool = options.find(item => item.typeId === tool && item.subtypeId === subtypeId)
    ?? options.find(item => item.typeId === tool && item.subtypeId === null);

  return (
    <div className="mushaf-page">
      <ReaderTop
        listening={{active: listening, toggle: () => {
          cancelPress();
          setPickVoice(false);
          stopAllAudio();
          setListening(!listening);
        }}} playback={liveStudentUrl ? {playing:playingFull,toggle:toggleFull} : undefined} personal={personal} sessionSettings={props.sessionSettings} page={page} names={chapterNames} go={navigateToPage} scope={storageKey}/>
      {props.readingNotice}
      {(props.marksUnavailable || props.historyUnavailable) && (
        <p role="alert" className="bg-amber-50 px-2 py-1 text-center text-sm text-amber-900">
          {props.historyUnavailable ? ar.mushaf.historyUnavailable : ar.mushaf.marksUnavailable}{' '}
          <button className="underline" onClick={() => router.refresh()}>{ar.flow.retry}</button>
        </p>
      )}
      {listening && <p className="px-2 py-1 text-xs">{ar.listening.hint} {ar.listening.credit}</p>}
      {reference.failed && !detail && !modal && <p role="status" className="gh-toast">{ar.flow.playFailed}</p>}
      {banner && (
        <p role="status" className="gh-toast">
          {banner}
        </p>
      )}
      {liveStudentUrl && <audio key={liveStudentUrl} ref={fullAudioRef} src={liveStudentUrl} preload="none"
        onPlay={()=>setPlayingFull(true)} onPause={()=>setPlayingFull(false)}
        onEnded={()=>setPlayingFull(false)} onEmptied={()=>setPlayingFull(false)}/>}
      {owner &&
        (filter.people.length > 0 || filter.from || filter.to) &&
        rowsByLoc.size === 0 && <FormMessage success={ar.flow.noResults} />}
      {detail && (
        <Sheet title={wordTextByLoc.get(detail) ?? detail} onClose={() => {setDetail(null);setVoice(undefined)}}>
          {referenceButtons(detail)}
          {(rowsByLoc.get(detail)??[]).some(r=>r.gapIndex!=null) &&
            <GapPicker text={wordTextByLoc.get(detail)??''} marks={(rowsByLoc.get(detail)??[]).filter(r=>r.gapIndex!=null)}/>}
          <p>{ar.flow.repeatCount} · {toArabicDigits(new Set(rowsByLoc.get(detail)?.map(r=>r.id)).size)}</p>
          {[...new Map(rowsByLoc.get(detail)?.map((r) => [r.id, r])).values()].map((r) => (
            <div key={r.id} className="border-t border-sand py-2 text-sm">
              {typeById.get(r.typeId)?.name_ar} {subtypes.find((t) => t.id === r.subtypeId)?.name_ar}
              {r.note && <p>{r.note}</p>}
              {r.historical && ' · '+(r.author || ar.flow.reviewer)}
              {r.date && ' · ' + new Date(r.date).toLocaleDateString('ar-SA-u-ca-gregory')}
              {r.gapIndex!=null && <span> · {r.gapIndex===0?ar.flow.beforeWord:ar.flow.beforeLetter+' '+toArabicDigits(r.gapIndex+1)}</span>}
              {!r.historical && initialWordCorrections.filter(c=>c.location===detail && c.markerId===r.markerId &&
                (c.gapIndex??null)===(r.gapIndex??null)).map(c=>
                <audio key={c.audioUrl} controls onPlay={reference.stop} className="w-full" src={c.audioUrl}/>)}
              {r.voice && <button className="btn-secondary mx-2" onClick={async()=>{
                const path=r.voice!;
                const {data}=await createClient().storage.from('audio').createSignedUrl(path,120);
                setVoice({path,url:data?.signedUrl??''});
              }}>{ar.mushaf.playTeacherWord}</button>}
              {voice && voice.path===r.voice && (voice.url?<audio controls autoPlay onPlay={reference.stop} src={voice.url} className="w-full"/>:ar.flow.noAudio)}
            </div>
          ))}
        </Sheet>
      )}
      <div
        className="mushaf-frame"
        style={familyStyle}
        onPointerDownCapture={() => { pressLong.current = false; }}
        onClick={onFrameClick}
        onTouchStart={onFrameTouchStart}
        onTouchMove={(e) => {
          const start = touchStartRef.current;
          const touch = e.touches[0];
          if (start && touch && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 12)
            cancelPress();
        }}
        onTouchEnd={onFrameTouchEnd}
      >
        <div ref={containerRef} className={openingVerseGlyphs ? 'mushaf-lines mushaf-opening' : 'mushaf-lines'}>
          <div className="flex flex-col">
            {lines.map(([number, line]) => (
              <MushafLine key={number} number={number} line={line} chapterNames={chapterNames}
                page={page} basmalaFont={basmalaFont} renderItem={renderItem} />
            ))}
          </div>
        </div>
      </div>

      {editable && (
        <CorrectionToolbar tools={quickTools} active={activeTool} onSelect={pickTool}
          onMore={() => {setListening(false);reference.stop();setMoreToolsOpen(true)}}
          moreActive={typeof tool === 'number' && !quickTools.some(item => item === activeTool)}
          recording={(personal || (sessionId && appearance.showPttButton)) && (
            <>
              <WordRecorder
                sessionId={sessionId ?? ''}
                storageKey={sessionId ? storageKey : undefined}
                temporary={personal && lastHighlightedWord ? async clip=>{
                  const word=lastHighlightedWord;
                  await localWordClip(storageKey,audioKey(word.location,word.gapIndex),clip);
                  setClipVersion(v=>v+1);
                  flashBanner(ar.mushaf.deviceOnly);
                }:undefined}
                location={lastHighlightedWord?.location??''}
                gapIndex={lastHighlightedWord?.gapIndex}
                choose={()=>{setListening(false);reference.stop();setPickVoice(true);flashBanner(ar.flow.targetVoice)}}
                stopPlayback={stopAllAudio}
                notify={flashBanner}
                onSaved={(loc,url,gap) => setWordCorrections(prev=>new Map(prev).set(audioKey(loc,gap),url))}
              />
              {lastHighlightedWord && wordCorrections.has(audioKey(lastHighlightedWord.location,lastHighlightedWord.gapIndex)) && (
                <button
                  type="button"
                  onClick={() => void togglePlayWordCorrection(lastHighlightedWord.location,lastHighlightedWord.gapIndex)}
                  className="tool-play rounded-lg border border-emerald-600 bg-emerald-50 px-2 py-1.5 text-xs font-bold text-emerald-900"
                  title={ar.mushaf.playTeacherWord}
                >
                  {playingWordLoc === lastHighlightedWord.location ? '⏸' : '🔊'}
                </button>
              )}
            </>
          )} />
      )}

      {moreToolsOpen && (
        <CorrectionToolOptions tools={extraTools} onSelect={pickTool} close={() => setMoreToolsOpen(false)}
          toolbar={sessionId ? sessionToolbars : undefined} />
      )}
      {tajweedOpen && (
        <TajweedPicker
          owner={storageKey.split(':')[1] ?? storageKey}
          general={()=>{
            const type=types.find(t=>t.code==='tajweed');
            if (type) selectTool(type.id, null);
            setTajweedOpen(false);
          }}
          options={subtypes.filter(t=>typeById.get(t.error_type_id)?.code!=='harakat_errors')}
          close={() => setTajweedOpen(false)}
          select={(t) => {
            selectTool(t.error_type_id, t.id);
            setTajweedOpen(false);
            flashBanner(t.name_ar);
          }}
          advanced={() => {
            setTajweedOpen(false);
            setAdvancedOpen(true);
            setAdvancedTypeId(types.find((t) => t.code === 'tajweed')?.id ?? null);
          }}
        />
      )}
      {advancedOpen && (
        <Sheet title={ar.mushaf.advancedErrors} onClose={() => setAdvancedOpen(false)}>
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
                  <span className="block h-3 w-3 rounded-full" style={{ background: type.color_hex }} />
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
                      selectTool(subtype.error_type_id, subtype.id);
                      setAdvancedOpen(false);
                    }}
                    className="rounded-xl border border-sand bg-white px-3 py-3 text-start text-sm font-bold text-ink transition active:scale-[0.98] hover:border-amber-brand"
                  >
                    {subtype.name_ar}
                  </button>
                ))}
            </div>
          )}
        </Sheet>
      )}

      {gapWord && additionId && <Sheet title={ar.flow.addition+' · '+gapWord.text} onClose={()=>setGapWord(null)}>
        {sessionId && (rowsByLoc.get(gapWord.location)??[]).filter(r=>!r.readonly && r.gapIndex!=null).map(r=>
          <div key={r.id} className="flex items-center justify-between gap-2 text-sm">
            <button className="btn-secondary" onClick={()=>{
              setLastHighlightedWord({...gapWord,gapIndex:r.gapIndex!});setGapWord(null)
            }}>{ar.flow.chooseVoice} · {r.gapIndex===0?ar.flow.beforeWord:ar.flow.beforeLetter+' '+toArabicDigits(r.gapIndex!+1)}</button>
            {wordCorrections.has(audioKey(r.location,r.gapIndex)) &&
              <button className="text-danger" onClick={async()=>{
                if(!confirm(ar.flow.confirm))return;
                const result=await deleteWordCorrection(sessionId,r.location,r.gapIndex!);
                if(result.error)return flashBanner(result.error);
                setWordCorrections(prev=>{const next=new Map(prev);next.delete(audioKey(r.location,r.gapIndex));return next});
              }}>{ar.flow.removeClip}</button>}
          </div>)}
        <GapPicker text={gapWord.text} marks={(rowsByLoc.get(gapWord.location)??[]).filter(r=>r.gapIndex!=null)}
          save={(gap,note)=>{
            enqueue(()=>sessionMark(rowsRef.current,gapWord.location,additionId,null,null,gap,note));
            setGapWord(null);
          }}/>
      </Sheet>}
      {modal && modalWordColors && (
        <Sheet title={modal.text} onClose={() => setModal(null)}>
          {sessionId && <button className="btn-secondary" onClick={()=>{
            setLastHighlightedWord(modal);setModal(null);
          }}>{ar.flow.chooseVoice}</button>}
          {sessionId && wordCorrections.has(modal.location) && <button className="btn-secondary text-danger" onClick={async()=>{
            if(!confirm(ar.flow.confirm))return;
            const result=await deleteWordCorrection(sessionId,modal.location,null);
            if(result.error)return flashBanner(result.error);
            setWordCorrections(prev=>{const next=new Map(prev);next.delete(modal.location);return next});
          }}>{ar.flow.removeClip}</button>}
          {sessionId && [...new Map(rowsByLoc.get(modal.location)?.filter(r=>!r.readonly).map(r=>[r.id,r])).values()].map(r=>
            <button key={r.id} className="btn-secondary text-sm" onClick={()=>enqueue(()=>({location:r.location,removeIds:[r.id],insert:null}))}>
              {ar.flow.erase} · {typeById.get(r.typeId)?.name_ar} {subtypes.find(t=>t.id===r.subtypeId)?.name_ar}
              {r.note && ' · '+r.note}
            </button>)}
          {rowsByLoc.get(modal.location)?.some(r=>r.historical) &&
            <button className="btn-secondary w-full" onClick={()=>{setDetail(modal.location);setModal(null)}}>
              {ar.flow.prior}
            </button>}
          <div
            className="flex flex-wrap items-start justify-center gap-2 py-2 font-quran text-3xl"
            dir="rtl"
            style={{ fontFamily: 'var(--font-quran), serif' }}
          >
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
                      enqueue(() =>
                        (sessionId || personal) && modalTool!=='erase'
                          ? sessionMark(rowsRef.current,modal.location,modalTool,modalSubtype,i)
                          : planLetter(rowsRef.current, modal.location, i, modalTool, modalSubtype),
                      );
                    }}
                    className="rounded-xl border-2 border-sand bg-white px-2 py-1 leading-loose transition active:scale-95 disabled:opacity-60 aria-pressed:border-amber-brand"
                    style={{ color: modalWordColors.letters.get(i) ?? modalWordColors.word ?? undefined }}
                  >
                    {cl}
                  </button>
                  {letterMark && (
                    <span
                      className="text-[10px] font-bold leading-none"
                      style={{ color: colorOf(letterMark.typeId, letterMark.subtypeId) }}
                    >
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
              {additionId !== undefined && (
                <button type="button" className="btn-secondary text-xs" onClick={() => {
                  setGapWord(modal);
                  setModal(null);
                }}>
                  {ar.flow.addition}
                </button>
              )}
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
          {referenceButtons(modal.location)}
        </Sheet>
      )}
    </div>
  );
}
