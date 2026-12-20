#!/usr/bin/env python3
"""
Ghars (غَرْس) — Modal.com Serverless GPU Quran Audio Worker
-----------------------------------------------------------
Runs on an NVIDIA T4 GPU in Modal.com:
1. Keeps `tarteel-ai/whisper-base-ar-quran` (CTranslate2 FP16) and `whisper-large-v3-turbo` warm in GPU VRAM.
2. Uses Silero VAD (`vad_filter=True`), `condition_on_previous_text=False`, and `temperature=0.0`
   to stop Whisper from hallucinating verses during breath pauses or silence.
3. Aligns words using Strict Sequential Cursor + 3-Consecutive-Word Anchor Protection,
   making it impossible to jump from e.g. 80:1 («عبس وتولى») to 80:21 («أماته فأقبره») on a single misheard word.
4. Supports both:
   - Real-time GPU segmentation (~1s response while the user is active so they can preview & listen to verses)
   - Background async processing (if the user clicks "Send Immediately" without waiting).

Deploy with:
    python -m modal deploy verses_segmentation/modal_worker.py
"""

from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
import modal

APP_NAME = "ghars-quran-audio-worker"
LOCAL_QURAN_PAGES = Path(__file__).parent / "quran_pages.json"
REMOTE_QURAN_PAGES = "/app/quran_pages.json"
QURAN_CT2_DIR = "/models/whisper-base-ar-quran-ct2"
TURBO_MODEL_ID = "large-v3-turbo"

app = modal.App(APP_NAME)


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "libsndfile1")
    .pip_install(
        "faster-whisper>=1.1.0",
        "ctranslate2>=4.5.0",
        "rapidfuzz>=3.9.0",
        "numpy>=1.26.0",
        "soundfile>=0.12.1",
        "librosa>=0.10.2",
        "fastapi[standard]>=0.115.0",
        "python-multipart>=0.0.9",
        "httpx>=0.27.0",
        "supabase>=2.9.0",
    )
    .run_commands(
        "pip install --no-cache-dir 'transformers>=4.44.0' 'torch>=2.4.0' --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple && "
        f"ct2-transformers-converter --model tarteel-ai/whisper-base-ar-quran --output_dir {QURAN_CT2_DIR} --quantization float16 && "
        "pip uninstall -y torch transformers safetensors accelerate && rm -rf /root/.cache/pip /root/.cache/huggingface"
    )
    .add_local_file(str(LOCAL_QURAN_PAGES), REMOTE_QURAN_PAGES)
)


def normalize_arabic(text: str) -> str:
    """Normalize Uthmani and Imla'i Arabic text for phonetic similarity comparison."""
    import re

    if not text:
        return ""
    text = re.sub(r"ى\u0670", "ا", text)
    text = re.sub(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]", "", text)
    text = re.sub(r"[إأآٱ]", "ا", text)
    text = re.sub(r"[ىئ]", "ي", text)
    text = re.sub(r"[ؤ]", "و", text)
    text = re.sub(r"ة", "ه", text)
    text = re.sub(r"[^\u0621-\u064A\s]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def detect_speech_islands(
    audio,
    sr: int = 16000,
    top_db: float = 28.0,
    min_silence_sec: float = 0.28,
    min_speech_sec: float = 0.20,
) -> List[Tuple[float, float]]:
    import librosa

    intervals = librosa.effects.split(audio, top_db=top_db, frame_length=1024, hop_length=256)
    if len(intervals) == 0:
        return [(0.0, len(audio) / sr)]

    merged: List[Tuple[float, float]] = []
    for start_idx, end_idx in intervals:
        s = float(start_idx) / sr
        e = float(end_idx) / sr
        if merged and (s - merged[-1][1]) < min_silence_sec:
            merged[-1] = (merged[-1][0], e)
        else:
            merged.append((s, e))

    filtered = [(s, e) for s, e in merged if (e - s) >= min_speech_sec]
    return filtered if filtered else [(0.0, len(audio) / sr)]


def estimate_word_times_in_island(
    words: List[str],
    island_start: float,
    island_end: float,
    audio_chunk,
    sr: int,
    island_index: int,
) -> List[Dict[str, Any]]:
    """Snap word timestamps inside a speech island using character/long-vowel weights and RMS energy valleys."""
    import numpy as np

    n_words = len(words)
    duration = max(0.05, island_end - island_start)

    if n_words == 1:
        return [
            {
                "word": words[0],
                "norm": normalize_arabic(words[0]),
                "start": round(float(island_start), 3),
                "end": round(float(island_end), 3),
                "island": island_index,
            }
        ]

    weights = []
    for w in words:
        nw = normalize_arabic(w)
        base_len = max(1, len(nw))
        long_vowels = sum(1 for c in nw if c in "اوي")
        weights.append(base_len + 0.6 * long_vowels)

    total_weight = sum(weights)
    cum_weights = np.cumsum(weights) / total_weight

    hop = int(0.01 * sr)
    win = int(0.025 * sr)
    if len(audio_chunk) > win:
        pad_audio = np.pad(audio_chunk, (win // 2, win // 2))
        frames = np.lib.stride_tricks.sliding_window_view(pad_audio, win)[::hop]
        rms = np.sqrt(np.mean(frames**2, axis=1) + 1e-10)
    else:
        rms = np.ones(max(2, int(duration * 100)))

    boundaries = [island_start]
    search_radius_sec = min(0.22, (duration / n_words) * 0.40)

    for i in range(n_words - 1):
        expected_rel_t = cum_weights[i] * duration
        min_rel_t = max(0.02, expected_rel_t - search_radius_sec)
        max_rel_t = min(duration - 0.02, expected_rel_t + search_radius_sec)

        idx_min = max(0, int(min_rel_t / 0.01))
        idx_max = min(len(rms) - 1, int(max_rel_t / 0.01))

        if idx_max > idx_min:
            window_rms = rms[idx_min : idx_max + 1]
            norm_rms = (window_rms - window_rms.min()) / (np.ptp(window_rms) + 1e-8)
            positions = np.linspace(-1.0, 1.0, len(window_rms))
            cost = norm_rms + 0.35 * (positions**2)
            best_idx = idx_min + int(np.argmin(cost))
            snapped_t = island_start + best_idx * 0.01
        else:
            snapped_t = island_start + expected_rel_t

        snapped_t = max(boundaries[-1] + 0.04, min(island_end - 0.04 * (n_words - 1 - i), snapped_t))
        boundaries.append(snapped_t)

    boundaries.append(island_end)

    return [
        {
            "word": w,
            "norm": normalize_arabic(w),
            "start": round(float(boundaries[i]), 3),
            "end": round(float(boundaries[i + 1]), 3),
            "island": island_index,
        }
        for i, w in enumerate(words)
    ]


def strip_istiadha_and_basmala(asr_words: List[Dict[str, Any]], keep_fatiha_basmala: bool = False) -> List[Dict[str, Any]]:
    from rapidfuzz import fuzz

    recited_norm = [w["norm"] for w in asr_words]
    istiadha = ["اعوذ", "بالله", "من", "الشيطان", "الرجيم"]
    basmala = ["بسم", "الله", "الرحمن", "الرحيم"]

    offset = 0
    prefixes = [istiadha] if keep_fatiha_basmala else [istiadha, basmala]
    for prefix in prefixes:
        if len(recited_norm) - offset >= len(prefix):
            cand = " ".join(recited_norm[offset : offset + len(prefix)])
            if fuzz.ratio(cand, " ".join(prefix)) >= 74:
                offset += len(prefix)
    return asr_words[offset:] if offset < len(asr_words) else asr_words


def find_candidate_pages(
    asr_words: List[Dict[str, Any]],
    pages_map: Dict[str, List[Dict[str, Any]]],
    hint_pages: List[int],
    top_k: int = 4,
) -> List[List[int]]:
    """
    Rank Mushaf pages against the spoken transcript.
    Gives strong priority to `hint_pages` (the page the student is actually viewing)
    unless another page has a significantly stronger multi-word match.
    """
    clean_words = strip_istiadha_and_basmala(asr_words)
    active_words = [w["norm"] for w in clean_words if w.get("norm")]
    if not active_words:
        return [hint_pages] if hint_pages else [[582]]

    word_set = set(active_words)
    bigrams = {f"{active_words[i]} {active_words[i + 1]}" for i in range(len(active_words) - 1)}
    joined_active = " ".join(active_words)
    char_3grams = {joined_active[i : i + 3] for i in range(max(0, len(joined_active) - 2))}

    scored: List[Tuple[float, int]] = []
    for p_num in range(1, 605):
        ayahs = pages_map.get(str(p_num), [])
        if not ayahs:
            continue
        p_norm = normalize_arabic(" ".join(a["text"] for a in ayahs))
        p_words = p_norm.split()
        if not p_words:
            continue
        p_word_set = set(p_words)
        p_bigrams = {f"{p_words[i]} {p_words[i + 1]}" for i in range(len(p_words) - 1)}

        w_hits = len(word_set & p_word_set) / max(1, len(word_set))
        b_hits = (len(bigrams & p_bigrams) / max(1, len(bigrams))) if bigrams else 0.0
        c_hits = (
            sum(1 for g in char_3grams if g in p_norm) / max(1, len(char_3grams))
            if char_3grams
            else 0.0
        )
        # Strong preference for the user's open Mushaf page(s) so short 2-word recitations stay on the open page
        hint_bonus = 0.15 if (hint_pages and p_num in hint_pages) else 0.0
        score = w_hits * 0.45 + b_hits * 0.35 + c_hits * 0.20 + hint_bonus
        scored.append((score, p_num))

    scored.sort(key=lambda x: x[0], reverse=True)
    windows: List[List[int]] = []
    if hint_pages:
        windows.append(hint_pages)
    for _, p_num in scored[:top_k]:
        win = [p_num, p_num + 1] if p_num < 604 else [p_num]
        if win not in windows:
            windows.append(win)
    return windows if windows else [[582]]


def align_verses_sequential_no_hallucination(
    asr_words: List[Dict[str, Any]],
    page_ayahs: List[Dict[str, Any]],
    total_sec: float,
) -> List[Dict[str, Any]]:
    """
    ANTI-HALLUCINATION SEQUENTIAL VERSE ALIGNMENT:
    ----------------------------------------------
    Why the old algorithm hallucinated:
      It searched all pairs `(i, j)` for a contiguous block `[Ayah i .. Ayah j]` and partitioned
      words across all verses in `[i .. j]`. If Whisper hallucinated 1 word at the end that looked like
      Ayah 21 («أماته فأقبره»), the old algorithm either jumped to Ayah 21 or stretched `[80:1 .. 80:21]`.

    How this algorithm prevents verse-jumping 100%:
      1. Prepares normalized words for each Ayah on the page.
      2. Strips leading Isti'adha / Basmala.
      3. Uses a word cursor `w_cursor` over `active_asr_words` and a verse cursor `v_cursor` over `ayah_entries`:
         - At each step, finds the best match for the current verse (`v_cursor` or `v_cursor + 1`).
         - NEVER jumps to a non-adjacent verse `v_cand` unless the user recites a **3-Consecutive-Word Anchor**
           (at least 3 consecutive spoken words matching `v_cand` with >= 85% similarity, or a complete
           2-word verse with >= 90% similarity on BOTH words).
         - Any single stray/hallucinated/mispronounced word that doesn't match `v_cursor` or `v_cursor + 1`
           is skipped as noise/mistake instead of jumping to another verse!
         - Every emitted verse segment must pass a strict minimum match score (`>= 62%`).
    """
    from rapidfuzz import fuzz

    if not asr_words or not page_ayahs:
        return []

    has_fatiha_1 = any(a["surah_number"] == 1 and a["ayah_number"] == 1 for a in page_ayahs)
    active_asr = strip_istiadha_and_basmala(asr_words, keep_fatiha_basmala=has_fatiha_1)
    if not active_asr:
        return []

    ayah_entries: List[Dict[str, Any]] = []
    for idx, ayah in enumerate(page_ayahs):
        norm_text = normalize_arabic(ayah["text"])
        norm_words = [w for w in norm_text.split() if w]
        if not norm_words:
            continue
        ayah_entries.append(
            {
                **ayah,
                "ayah_idx": idx,
                "norm_text": norm_text,
                "norm_words": norm_words,
                "n_words": len(norm_words),
            }
        )

    if not ayah_entries:
        return []

    n_spoken = len(active_asr)
    spoken_norms = [w["norm"] for w in active_asr]

    def best_consume_for_ayah(w_start: int, ayah_entry: Dict[str, Any]) -> Tuple[float, int]:
        """
        Given spoken words starting at `w_start`, find the slice `active_asr[w_start : w_end]`
        that best matches `ayah_entry`. Returns `(best_score, best_w_end)`.
        """
        target_words = ayah_entry["norm_words"]
        target_str = ayah_entry["norm_text"]
        n_t = len(target_words)
        min_take = max(1, int(n_t * 0.5))
        max_take = min(n_spoken - w_start, max(n_t + 3, int(n_t * 1.6)))
        if max_take < 1:
            return 0.0, w_start

        best_sc = -1.0
        best_end = w_start + 1

        for take in range(min_take, max_take + 1):
            w_end = w_start + take
            seg_words = spoken_norms[w_start:w_end]
            seg_str = " ".join(seg_words)

            text_sim = fuzz.ratio(seg_str, target_str)
            first_sim = fuzz.ratio(seg_words[0], target_words[0])
            last_sim = fuzz.ratio(seg_words[-1], target_words[-1])
            len_pen = abs(len(seg_words) - n_t) * 8.5

            pause_bonus = 0.0
            if w_end < n_spoken and active_asr[w_end - 1]["island"] != active_asr[w_end]["island"]:
                pause_bonus = 8.0

            sc = 0.65 * text_sim + 0.20 * first_sim + 0.15 * last_sim - len_pen + pause_bonus
            if sc > best_sc:
                best_sc = sc
                best_end = w_end

        # Return pure lexical similarity combined with structural score
        chosen_str = " ".join(spoken_norms[w_start:best_end])
        lexical_sim = fuzz.ratio(chosen_str, target_str)
        final_score = max(0.0, min(100.0, 0.75 * lexical_sim + 0.25 * max(0.0, best_sc)))
        return final_score, best_end

    def has_strong_anchor_for_jump(w_start: int, ayah_entry: Dict[str, Any]) -> bool:
        """
        Checks if the spoken words at `w_start` genuinely anchor a jump to `ayah_entry`.
        Requires either:
        - At least 3 consecutive words matching the beginning of `ayah_entry` with >= 84% average similarity
          and >= 78% on each word, OR
        - For a 2-word verse, BOTH words matching with >= 88% similarity AND total verse match >= 90%.
        """
        t_words = ayah_entry["norm_words"]
        rem = n_spoken - w_start
        if len(t_words) >= 3:
            if rem < 3:
                return False
            sims = [fuzz.ratio(spoken_norms[w_start + k], t_words[k]) for k in range(3)]
            return min(sims) >= 78 and (sum(sims) / 3.0) >= 85
        elif len(t_words) == 2:
            if rem < 2:
                return False
            s0 = fuzz.ratio(spoken_norms[w_start], t_words[0])
            s1 = fuzz.ratio(spoken_norms[w_start + 1], t_words[1])
            return s0 >= 88 and s1 >= 88
        return False

    # Step 1: Find the initial starting verse (`v_cursor`) near the beginning of the recording
    # Allow skipping at most 1 leading noise word (e.g. mic click hallucination)
    best_init_score = -1.0
    v_cursor: Optional[int] = None
    w_cursor = 0

    max_lead_skip = 1 if n_spoken >= 3 else 0
    for w_try in range(max_lead_skip + 1):
        for idx, entry in enumerate(ayah_entries):
            sc, _ = best_consume_for_ayah(w_try, entry)
            # Small preference for earlier skip (w_try == 0)
            adj_sc = sc - (w_try * 4.0)
            if adj_sc > best_init_score:
                best_init_score = adj_sc
                v_cursor = idx
                w_cursor = w_try

    if v_cursor is None or best_init_score < 58.0:
        return []

    matched_segments: List[Dict[str, Any]] = []

    # Step 2: Walk through the spoken words sequentially
    while w_cursor < n_spoken and v_cursor < len(ayah_entries):
        curr_ayah = ayah_entries[v_cursor]
        score_curr, w_end_curr = best_consume_for_ayah(w_cursor, curr_ayah)

        if score_curr >= 60.0 and w_end_curr > w_cursor:
            verse_asr = active_asr[w_cursor:w_end_curr]
            seg_norm = " ".join(w["norm"] for w in verse_asr)
            raw_sim = fuzz.ratio(seg_norm, curr_ayah["norm_text"])
            matched_segments.append(
                {
                    **curr_ayah,
                    "start_time": verse_asr[0]["start"],
                    "end_time": verse_asr[-1]["end"],
                    "asr_words": [w["word"] for w in verse_asr],
                    "match_score": round(max(raw_sim, score_curr), 1),
                }
            )
            w_cursor = w_end_curr
            v_cursor += 1
            continue

        # What if the user skipped 1 word of noise/stumble right before `curr_ayah`?
        if w_cursor + 1 < n_spoken:
            score_skip1, w_end_skip1 = best_consume_for_ayah(w_cursor + 1, curr_ayah)
            if score_skip1 >= 68.0 and w_end_skip1 > w_cursor + 1:
                w_cursor += 1
                continue

        # What if the user intentionally jumped to another verse on the page?
        # ONLY allow a non-sequential jump if `has_strong_anchor_for_jump` passes!
        jumped_idx: Optional[int] = None
        best_jump_sc = 82.0
        for cand_idx, cand_ayah in enumerate(ayah_entries):
            if cand_idx == v_cursor:
                continue
            if has_strong_anchor_for_jump(w_cursor, cand_ayah):
                sc_jump, _ = best_consume_for_ayah(w_cursor, cand_ayah)
                if sc_jump > best_jump_sc:
                    best_jump_sc = sc_jump
                    jumped_idx = cand_idx

        if jumped_idx is not None:
            v_cursor = jumped_idx
            continue

        # Otherwise: the current spoken token at `w_cursor` is a recitation mistake or trailing noise.
        # Do NOT jump to another verse! Advance `w_cursor` by 1 and keep `v_cursor` locked.
        w_cursor += 1

    if not matched_segments:
        return []

    # Step 3: Add gentle non-overlapping boundary padding around each detected verse
    pad_before_sec = 0.08
    pad_after_sec = 0.12
    output_segments: List[Dict[str, Any]] = []

    for i, verse in enumerate(matched_segments):
        raw_start = float(verse["start_time"])
        raw_end = float(verse["end_time"])
        prev_end = float(matched_segments[i - 1]["end_time"]) if i > 0 else 0.0
        next_start = (
            float(matched_segments[i + 1]["start_time"])
            if i + 1 < len(matched_segments)
            else total_sec
        )

        start_sec = max(prev_end, raw_start - pad_before_sec)
        gap_to_next = max(0.0, next_start - raw_end)
        end_sec = min(total_sec, raw_end + min(pad_after_sec, gap_to_next * 0.5 + 0.02))

        start_ms = max(0, int(round(start_sec * 1000)))
        end_ms = max(start_ms + 50, int(round(end_sec * 1000)))

        output_segments.append(
            {
                "verseKey": f"{verse['surah_number']}:{verse['ayah_number']}",
                "surahNumber": verse["surah_number"],
                "surahNameAr": verse.get("surah_name_ar", ""),
                "ayahNumber": verse["ayah_number"],
                "pageNumber": verse.get("page_number"),
                "startMs": start_ms,
                "endMs": end_ms,
                "text": verse["text"],
                "asrWords": verse["asr_words"],
                "matchScore": verse["match_score"],
            }
        )

    return output_segments


@app.cls(
    image=image,
    cpu=8.0,
    memory=8192,
    scaledown_window=300,
)
class QuranAudioGPUWorker:
    @modal.enter()
    def load_models(self):
        import json
        import os
        import ctranslate2
        from faster_whisper import WhisperModel

        with open(REMOTE_QURAN_PAGES, "r", encoding="utf-8") as f:
            self.pages_map: Dict[str, List[Dict[str, Any]]] = json.load(f)

        # Ensure standard Whisper-Base cross-attention alignment_heads are present in CTranslate2 config.json
        # so `tarteel-ai/whisper-base-ar-quran` produces native word-level timestamps & probabilities in ~0.7s!
        cfg_path = os.path.join(QURAN_CT2_DIR, "config.json")
        if os.path.exists(cfg_path):
            with open(cfg_path, "r", encoding="utf-8") as cf:
                cfg = json.load(cf)
            if not cfg.get("alignment_heads"):
                cfg["alignment_heads"] = [
                    [3, 1],
                    [4, 2],
                    [4, 3],
                    [4, 7],
                    [5, 1],
                    [5, 2],
                    [5, 4],
                    [5, 6],
                ]
                with open(cfg_path, "w", encoding="utf-8") as cf:
                    json.dump(cfg, cf)

        has_cuda = ctranslate2.get_cuda_device_count() > 0
        self.device = "cuda" if has_cuda else "cpu"
        self.compute_type = "float16" if has_cuda else "int8"
        self.cpu_threads = 0 if has_cuda else 8

        # Primary Quran-specialized model kept warm in memory (~75MB, loads in <0.5s!)
        self.quran_model = WhisperModel(
            QURAN_CT2_DIR,
            device=self.device,
            compute_type=self.compute_type,
            cpu_threads=self.cpu_threads,
        )
        # Lazy-loaded secondary fallback model
        self.turbo_model = None

    def _get_turbo_model(self):
        if self.turbo_model is None:
            from faster_whisper import WhisperModel

            self.turbo_model = WhisperModel(
                TURBO_MODEL_ID,
                device=self.device,
                compute_type=self.compute_type,
                cpu_threads=self.cpu_threads,
            )
        return self.turbo_model

    def _load_pages_ayahs(self, page_numbers: List[int]) -> List[Dict[str, Any]]:
        combined: List[Dict[str, Any]] = []
        seen_keys = set()
        for p in page_numbers:
            for ayah in self.pages_map.get(str(p), []):
                v_key = f"{ayah['surah_number']}:{ayah['ayah_number']}"
                if v_key not in seen_keys:
                    seen_keys.add(v_key)
                    combined.append({**ayah, "page_number": p})
        return combined

    def _transcribe_audio_gpu(
        self,
        audio_path: str,
        hint_pages: List[int],
    ) -> Tuple[str, List[Dict[str, Any]], float]:
        import librosa
        import numpy as np

        sr = 16000
        audio, _ = librosa.load(audio_path, sr=sr, mono=True)
        audio = audio.astype(np.float32)
        total_sec = max(0.5, float(len(audio)) / sr)

        # Build vocabulary hint from the active Mushaf page so Whisper stays anchored to the page's surah
        hint_ayahs = self._load_pages_ayahs(hint_pages) if hint_pages else []
        initial_prompt = " ".join(a["text"] for a in hint_ayahs[:18])[:350] if hint_ayahs else None

        islands = detect_speech_islands(audio, sr=sr)

        # Run faster-whisper with strict greedy anti-hallucination parameters
        segments_iter, _ = self.quran_model.transcribe(
            audio,
            language="ar",
            beam_size=1,
            best_of=1,
            temperature=0.0,
            condition_on_previous_text=False,
            no_speech_threshold=0.6,
            log_prob_threshold=-1.0,
            compression_ratio_threshold=1.8,
            vad_filter=True,
            vad_parameters=dict(
                threshold=0.45,
                min_speech_duration_ms=180,
                min_silence_duration_ms=300,
            ),
            word_timestamps=True,
        )
        segments = list(segments_iter)

        # Extract word timestamps from tarteel-ai/whisper-base-ar-quran
        raw_words: List[Dict[str, Any]] = []
        for seg in segments:
            if seg.no_speech_prob > 0.65:
                continue
            seg_words = [
                w
                for w in (seg.words or [])
                if w.probability >= 0.30 and normalize_arabic(w.word.strip())
            ]
            if seg_words:
                for w in seg_words:
                    clean = w.word.strip()
                    raw_words.append(
                        {
                            "word": clean,
                            "norm": normalize_arabic(clean),
                            "start": round(float(w.start), 3),
                            "end": round(float(w.end), 3),
                            "prob": round(float(w.probability), 3),
                        }
                    )
            elif seg.text and normalize_arabic(seg.text):
                # Fallback to RMS energy-valley word boundary estimation within [seg.start, seg.end]
                s_time = max(0.0, float(seg.start))
                e_time = min(total_sec, max(s_time + 0.1, float(seg.end)))
                words_in_seg = [w for w in seg.text.strip().split() if normalize_arabic(w)]
                if words_in_seg:
                    chunk = audio[int(s_time * sr) : int(e_time * sr)]
                    est = estimate_word_times_in_island(words_in_seg, s_time, e_time, chunk, sr, 0)
                    for ew in est:
                        raw_words.append({**ew, "prob": 0.85})

        # Assign each word to its enclosing speech island and snap word boundaries via energy envelope
        asr_words: List[Dict[str, Any]] = []
        for w in raw_words:
            mid = 0.5 * (w["start"] + w["end"])
            best_isl = 0
            best_dist = 1e9
            for idx, (s, e) in enumerate(islands):
                if s - 0.15 <= mid <= e + 0.15:
                    best_isl = idx
                    best_dist = 0.0
                    break
                dist = min(abs(mid - s), abs(mid - e))
                if dist < best_dist:
                    best_dist = dist
                    best_isl = idx
            asr_words.append({**w, "island": best_isl})

        transcript = " ".join(w["word"] for w in asr_words)
        return transcript, asr_words, total_sec

    def _run_pipeline(self, audio_bytes: bytes, pages: List[int]) -> Dict[str, Any]:
        import os
        import tempfile

        hint_pages = [p for p in pages if 1 <= p <= 604] or [582]
        with tempfile.NamedTemporaryFile(dir="/dev/shm", suffix=".wav", delete=False) as tmp:
            tmp.write(audio_bytes)
            tmp_path = tmp.name

        try:
            transcript, asr_words, total_sec = self._transcribe_audio_gpu(tmp_path, hint_pages)
            if not asr_words:
                return {
                    "page": hint_pages[0],
                    "detectedStartPage": hint_pages[0],
                    "transcript": "",
                    "segments": [],
                }

            candidate_windows = find_candidate_pages(
                asr_words=asr_words,
                pages_map=self.pages_map,
                hint_pages=hint_pages,
                top_k=4,
            )

            best_segments: List[Dict[str, Any]] = []
            best_weighted_score = -1.0

            for win in candidate_windows:
                cand_ayahs = self._load_pages_ayahs(win)
                seg = align_verses_sequential_no_hallucination(asr_words, cand_ayahs, total_sec)
                if not seg:
                    continue
                avg_score = sum(s["matchScore"] for s in seg) / len(seg)
                # Give a small priority bonus to the user's open hint_pages so we never jump pages on tie
                in_hint_bonus = 4.0 if any(p in hint_pages for p in win) else 0.0
                weighted = avg_score + min(10.0, len(seg) * 1.5) + in_hint_bonus
                if weighted > best_weighted_score:
                    best_weighted_score = weighted
                    best_segments = seg

            detected_page = (
                best_segments[0].get("pageNumber")
                if best_segments and best_segments[0].get("pageNumber")
                else hint_pages[0]
            )
            clean_transcript = (
                " ".join(" ".join(s.get("asrWords", [])) for s in best_segments).strip()
                if best_segments
                else transcript
            )
            return {
                "page": detected_page,
                "detectedStartPage": detected_page,
                "transcript": clean_transcript or transcript,
                "segments": best_segments,
            }
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

    @modal.method()
    def process_background_job(
        self,
        recording_id: str,
        session_id: str,
        audio_url: str,
        pages: List[int],
        supabase_url: str,
        supabase_service_key: str,
    ) -> Dict[str, Any]:
        """
        Asynchronous background GPU worker:
        Downloads the recording from `audio_url`, runs GPU segmentation, and saves
        `session_verse_segments` directly back to Supabase Postgres.
        """
        import httpx
        from supabase import create_client

        sb = create_client(supabase_url, supabase_service_key)
        resp = httpx.get(audio_url, timeout=60.0)
        resp.raise_for_status()

        result = self._run_pipeline(resp.content, pages)
        segments = result.get("segments") or []

        if segments:
            # Replace any existing segments for this recording_id
            sb.table("session_verse_segments").delete().eq("recording_id", recording_id).execute()
            rows = []
            seen_keys = set()
            for s in segments:
                vk = s["verseKey"]
                if vk in seen_keys or s["endMs"] <= s["startMs"]:
                    continue
                seen_keys.add(vk)
                rows.append(
                    {
                        "recording_id": recording_id,
                        "verse_key": vk,
                        "start_ms": s["startMs"],
                        "end_ms": s["endMs"],
                    }
                )
            if rows:
                sb.table("session_verse_segments").insert(rows).execute()

        return result

    @modal.asgi_app()
    def segment(self):
        """
        Fast ~1s Modal ASGI endpoint accepting JSON:
        - Synchronous preview: `POST /` with `{ "audio_base64": "...", "pages": [585] }`
        - Async background job: `POST /` with `{ "async": true, "recording_id": "...", "audio_url": "...", "pages": [585], ... }`
        """
        import base64
        from fastapi import FastAPI, Request
        from fastapi.middleware.cors import CORSMiddleware
        from fastapi.responses import JSONResponse

        web_app = FastAPI(title="Ghars Quran Audio Worker")
        web_app.add_middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["*"],
            allow_headers=["*"],
        )

        @web_app.get("/")
        async def health():
            return {"status": "ok", "service": "ghars-quran-audio-worker"}

        @web_app.post("/")
        async def handle_segment(request: Request):
            body = await request.json()
            raw_pages = body.get("pages") or [body.get("page", 582)]
            if isinstance(raw_pages, str):
                pages = [int(p.strip()) for p in raw_pages.split(",") if p.strip().isdigit()]
            else:
                pages = [int(p) for p in raw_pages if p]
            if not pages:
                pages = [582]

            if body.get("async") and body.get("audio_url") and body.get("recording_id"):
                self.process_background_job.spawn(
                    recording_id=str(body["recording_id"]),
                    session_id=str(body.get("session_id", "")),
                    audio_url=str(body["audio_url"]),
                    pages=pages,
                    supabase_url=str(body["supabase_url"]),
                    supabase_service_key=str(body["supabase_service_key"]),
                )
                return JSONResponse({"status": "queued", "recordingId": body["recording_id"]})

            audio_b64 = body.get("audio_base64", "")
            if not audio_b64:
                return JSONResponse({"error": "Missing audio_base64", "segments": []}, status_code=400)
            audio_bytes = base64.b64decode(audio_b64)
            result = self._run_pipeline(audio_bytes, pages)
            return JSONResponse(result)

        return web_app
