#!/usr/bin/env python3
"""
Quran Verses Audio Segmentation CLI (Proof of Concept)
------------------------------------------------------
- Selects a Mushaf page (1..604)
- Records your voice via microphone (or accepts an existing audio file with --audio)
- Uses Hugging Face models on CPU (or GPU with --device cuda):
    1. tarteel-ai/whisper-base-ar-quran (or openai/whisper-small) for Quranic ASR & word timestamps
    2. Optional CTC forced alignment fallback for exact word boundaries even without pauses
- Automatically detects which verse on the page you started from and which verse you stopped at
- Splits and saves each verse into its own .wav file so you can listen to each verse separately
"""

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import soundfile as sf
import torch
from rapidfuzz import fuzz


QURAN_PAGES_FILE = Path(__file__).parent / "quran_pages.json"


def normalize_arabic(text: str) -> str:
    """Normalize Arabic text for robust fuzzy matching between ASR output and Mushaf text."""
    if not text:
        return ""
    # Replace Uthmani Alef Maqsura + Superscript Alef (ىٰ) with standard Alef (ا)
    text = re.sub(r"ى\u0670", "ا", text)
    # Remove tashkeel / diacritics and Quranic pause marks
    text = re.sub(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]", "", text)
    # Normalize Alef variants
    text = re.sub(r"[إأآٱ]", "ا", text)
    # Normalize Ya / Alef Maqsura
    text = re.sub(r"[ىئ]", "ي", text)
    # Normalize Waw with Hamza
    text = re.sub(r"[ؤ]", "و", text)
    # Normalize Ta Marbuta to Ha (helps phonetic ASR mistakes like عشرين/عشر or رحمة/رحمه)
    text = re.sub(r"ة", "ه", text)
    # Keep only Arabic letters and spaces
    text = re.sub(r"[^\u0621-\u064A\s]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def load_page_ayahs(page_number: int) -> List[Dict]:
    """Load all verses on a given Mushaf page (1..604)."""
    return load_pages_ayahs([page_number])


def load_pages_ayahs(page_numbers: List[int]) -> List[Dict]:
    """Load all verses across one or more Mushaf pages (1..604) in order, deduplicating cross-page verses."""
    if not QURAN_PAGES_FILE.exists():
        raise FileNotFoundError(
            f"Missing {QURAN_PAGES_FILE}. Please make sure quran_pages.json is in the project directory."
        )
    with open(QURAN_PAGES_FILE, "r", encoding="utf-8") as f:
        pages = json.load(f)

    combined: List[Dict] = []
    seen_keys = set()
    for page_number in page_numbers:
        page_key = str(page_number)
        if page_key not in pages:
            raise ValueError(f"Page {page_number} is invalid. Please choose a page between 1 and 604.")
        for ayah in pages[page_key]:
            v_key = f"{ayah['surah_number']}:{ayah['ayah_number']}"
            if v_key not in seen_keys:
                seen_keys.add(v_key)
                combined.append({**ayah, "page_number": page_number})
    return combined


def find_candidate_pages_for_transcript(
    asr_words: List[Dict],
    hint_pages: Optional[List[int]] = None,
    top_k: int = 5,
) -> List[List[int]]:
    """
    Fast 2-stage N-gram page retrieval across all 604 Mushaf pages in quran_pages.json.
    Returns candidate page windows (e.g. [[582, 583], [593, 594], ...]) so the user can record
    from ANY page without needing the exact Mushaf page open beforehand.
    """
    if not QURAN_PAGES_FILE.exists():
        return [hint_pages] if hint_pages else [[582]]

    with open(QURAN_PAGES_FILE, "r", encoding="utf-8") as f:
        pages = json.load(f)

    recited_norm = [w["norm"] for w in asr_words if w.get("norm")]
    basmala_words = ["بسم", "الله", "الرحمن", "الرحيم"]
    istiadha_words = ["اعوذ", "بالله", "من", "الشيطان", "الرجيم"]
    offset = 0
    for prefix in (istiadha_words, basmala_words):
        if len(recited_norm) - offset > len(prefix):
            cand = " ".join(recited_norm[offset : offset + len(prefix)])
            if fuzz.ratio(cand, " ".join(prefix)) >= 75:
                offset += len(prefix)
    active_words = recited_norm[offset:] if len(recited_norm) > offset else recited_norm
    if not active_words:
        return [hint_pages] if hint_pages else [[582]]

    word_set = set(active_words)
    bigrams = {f"{active_words[i]} {active_words[i + 1]}" for i in range(len(active_words) - 1)}
    joined_active = " ".join(active_words)
    char_3grams = {joined_active[i : i + 3] for i in range(max(0, len(joined_active) - 2))}

    page_scores: List[Tuple[float, int]] = []
    for p_num in range(1, 605):
        ayahs = pages.get(str(p_num), [])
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
        # Small tie-breaker bonus if this page was in hint_pages
        hint_bonus = 0.03 if (hint_pages and p_num in hint_pages) else 0.0
        score = w_hits * 0.45 + b_hits * 0.35 + c_hits * 0.20 + hint_bonus
        page_scores.append((score, p_num))

    page_scores.sort(key=lambda x: x[0], reverse=True)
    windows: List[List[int]] = []
    if hint_pages:
        windows.append(hint_pages)
    for _, p_num in page_scores[:top_k]:
        win = [p_num, p_num + 1] if p_num < 604 else [p_num]
        if win not in windows:
            windows.append(win)
    return windows if windows else [[582]]


def record_microphone(output_path: Path, sample_rate: int = 16000) -> Path:
    """Record audio from the microphone until the user presses Enter."""
    import queue
    import sounddevice as sd

    q: "queue.Queue[np.ndarray]" = queue.Queue()

    def callback(indata, frames, time_info, status):
        if status:
            print(f"[Audio Status] {status}", file=sys.stderr)
        q.put(indata.copy())

    print("\n" + "=" * 65)
    input("Press [ENTER] when you are ready to START recording your recitation...")
    print("🎙️  RECORDING NOW... Recite your verses! Press [ENTER] to STOP.")
    print("=" * 65)

    recorded_chunks: List[np.ndarray] = []
    with sd.InputStream(samplerate=sample_rate, channels=1, dtype="float32", callback=callback):
        input()  # Wait for Enter to stop

    while not q.empty():
        recorded_chunks.append(q.get())

    if not recorded_chunks:
        raise RuntimeError("No audio was recorded.")

    audio = np.concatenate(recorded_chunks, axis=0).squeeze()
    duration = len(audio) / sample_rate
    sf.write(str(output_path), audio, sample_rate)
    print(f"Saved full recording ({duration:.2f}s) to: {output_path}")
    return output_path


def load_audio_16k(audio_path: Path, target_sr: int = 16000) -> np.ndarray:
    """Load any audio file as 16kHz mono float32 numpy array."""
    import librosa

    audio, _ = librosa.load(str(audio_path), sr=target_sr, mono=True)
    return audio.astype(np.float32)


def detect_speech_islands(
    audio: np.ndarray,
    sr: int = 16000,
    top_db: float = 28.0,
    min_silence_sec: float = 0.28,
    min_speech_sec: float = 0.20,
) -> List[Tuple[float, float]]:
    """
    Detect non-silent speech intervals (islands) in the audio.
    Useful both for trimming leading/trailing silence and snapping verse boundaries to natural breath pauses.
    """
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


def transcribe_with_word_timestamps(
    audio: np.ndarray,
    sr: int,
    model_id: str,
    device: str = "cpu",
) -> Tuple[str, List[Dict]]:
    """
    Run Hugging Face Whisper ASR model on each detected speech island (or full audio)
    and extract word-level timestamps.
    """
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

    print(f"\nLoading Hugging Face model '{model_id}' on {device.upper()}...")
    processor = AutoProcessor.from_pretrained(model_id)
    model = AutoModelForSpeechSeq2Seq.from_pretrained(model_id)
    model.to(device)
    model.eval()

    # Check if the model has alignment heads configured for native word-level timestamps
    has_alignment_heads = getattr(model.generation_config, "alignment_heads", None) is not None

    islands = detect_speech_islands(audio, sr=sr)
    print(f"Detected {len(islands)} speech segment(s) (breath groups) in audio.")

    all_words: List[Dict] = []
    full_texts: List[str] = []

    for idx, (island_start, island_end) in enumerate(islands):
        # Add small context padding around island for clean ASR
        pad_s = max(0.0, island_start - 0.15)
        pad_e = min(len(audio) / sr, island_end + 0.15)
        chunk = audio[int(pad_s * sr) : int(pad_e * sr)]
        if len(chunk) < int(0.15 * sr):
            continue

        inputs = processor(
            chunk,
            sampling_rate=sr,
            return_tensors="pt",
            return_attention_mask=True,
        )
        input_features = inputs.input_features.to(device)
        attention_mask = inputs.get("attention_mask")
        if attention_mask is not None:
            attention_mask = attention_mask.to(device)

        gen_kwargs = {
            "max_new_tokens": 220,
        }
        # Only pass language/task if supported by generation_config
        if getattr(model.generation_config, "is_multilingual", False):
            gen_kwargs["language"] = "ar"
            gen_kwargs["task"] = "transcribe"

        with torch.no_grad():
            if has_alignment_heads:
                outputs = model.generate(
                    input_features,
                    attention_mask=attention_mask,
                    return_timestamps="word",
                    return_dict_in_generate=True,
                    **gen_kwargs,
                )
            else:
                outputs = model.generate(
                    input_features,
                    attention_mask=attention_mask,
                    return_dict_in_generate=True,
                    **gen_kwargs,
                )

        seq = outputs.sequences[0]
        text = processor.tokenizer.decode(seq, skip_special_tokens=True)
        text = re.sub(r"<\|[^|>]+?\|>", " ", text)
        text = re.sub(r"\s+", " ", text).strip()
        if not text:
            continue

        full_texts.append(text)
        words_in_chunk = [w for w in text.split() if normalize_arabic(w)]
        if not words_in_chunk:
            continue

        # Estimate per-word timing inside this speech island using cross-attention weights
        # or proportional character duration within the active speech island [island_start, island_end]
        word_times = estimate_word_times_in_island(
            words=words_in_chunk,
            island_start=island_start,
            island_end=island_end,
            audio_chunk=audio[int(island_start * sr) : int(island_end * sr)],
            sr=sr,
            island_index=idx,
        )
        all_words.extend(word_times)

    full_transcript = " ".join(full_texts)
    return full_transcript, all_words


def estimate_word_times_in_island(
    words: List[str],
    island_start: float,
    island_end: float,
    audio_chunk: np.ndarray,
    sr: int,
    island_index: int,
) -> List[Dict]:
    """
    Compute word start/end timestamps within a single continuous speech island [island_start, island_end].
    Uses energy envelope valleys (micro-pauses between words) combined with phonetic length weighting
    so even continuous recitation ("وليال عشر والشفع والوتر") splits cleanly between words.
    """
    n_words = len(words)
    duration = max(0.05, island_end - island_start)

    if n_words == 1:
        return [
            {
                "word": words[0],
                "norm": normalize_arabic(words[0]),
                "start": island_start,
                "end": island_end,
                "island": island_index,
            }
        ]

    # Weight each word by its normalized character length (long vowels ا و ي add extra acoustic weight)
    weights = []
    for w in words:
        nw = normalize_arabic(w)
        base_len = max(1, len(nw))
        long_vowels = sum(1 for c in nw if c in "اوي")
        weights.append(base_len + 0.6 * long_vowels)

    total_weight = sum(weights)
    cum_weights = np.cumsum(weights) / total_weight

    # Compute short-time RMS energy envelope to snap word boundaries to local energy dips (consonant transitions / micro-pauses)
    hop = int(0.01 * sr)  # 10ms hop
    win = int(0.025 * sr)  # 25ms window
    if len(audio_chunk) > win:
        # Frame RMS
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
            # Penalize distance from expected time slightly so we pick the closest local energy minimum
            window_rms = rms[idx_min : idx_max + 1]
            norm_rms = (window_rms - window_rms.min()) / (np.ptp(window_rms) + 1e-8)
            positions = np.linspace(-1.0, 1.0, len(window_rms))
            cost = norm_rms + 0.35 * (positions**2)
            best_idx = idx_min + int(np.argmin(cost))
            snapped_t = island_start + best_idx * 0.01
        else:
            snapped_t = island_start + expected_rel_t

        # Ensure strictly increasing boundaries
        snapped_t = max(boundaries[-1] + 0.04, min(island_end - 0.04 * (n_words - 1 - i), snapped_t))
        boundaries.append(snapped_t)

    boundaries.append(island_end)

    result = []
    for i, w in enumerate(words):
        result.append(
            {
                "word": w,
                "norm": normalize_arabic(w),
                "start": round(float(boundaries[i]), 3),
                "end": round(float(boundaries[i + 1]), 3),
                "island": island_index,
            }
        )
    return result


def match_recited_verses_on_page(
    asr_words: List[Dict],
    page_ayahs: List[Dict],
) -> List[Dict]:
    """
    Automatically finds which verse on the Mushaf page the user started reciting from,
    which consecutive verses were recited, and maps the exact ASR word range (and timestamps)
    to each verse.
    """
    if not asr_words:
        return []

    # Prepare normalized word lists for each Ayah on the page
    ayah_entries = []
    for idx, ayah in enumerate(page_ayahs):
        norm_text = normalize_arabic(ayah["text"])
        words = [w for w in norm_text.split() if w]
        ayah_entries.append(
            {
                "page_index": idx,
                "page_number": ayah.get("page_number"),
                "surah_number": ayah["surah_number"],
                "surah_name": ayah["surah_name"],
                "surah_name_ar": ayah["surah_name_ar"],
                "ayah_number": ayah["ayah_number"],
                "text": ayah["text"],
                "norm_text": norm_text,
                "norm_words": words,
            }
        )

    recited_norm_words = [w["norm"] for w in asr_words]
    recited_full_norm = " ".join(recited_norm_words)

    # Optional: strip leading Isti'adha / Basmala if the user recited them before the verse
    # unless the verse itself is Al-Fatiha 1
    basmala_words = ["بسم", "الله", "الرحمن", "الرحيم"]
    istiadha_words = ["اعوذ", "بالله", "من", "الشيطان", "الرجيم"]

    start_word_offset = 0
    for prefix in (istiadha_words, basmala_words):
        if len(recited_norm_words) - start_word_offset > len(prefix):
            candidate = " ".join(recited_norm_words[start_word_offset : start_word_offset + len(prefix)])
            if fuzz.ratio(candidate, " ".join(prefix)) >= 75:
                start_word_offset += len(prefix)

    active_asr_words = asr_words[start_word_offset:]
    active_norm_words = [w["norm"] for w in active_asr_words]
    active_full_str = " ".join(active_norm_words)

    # Step 1: Find the best matching contiguous span of Ayahs [start_ayah_idx .. end_ayah_idx] on the page(s)
    # Also check if a single leading/trailing noise word (e.g., mic click hallucination) improves the first/last word match.
    n_ayahs = len(ayah_entries)
    best_score = -1.0
    best_span = (0, 0)
    best_word_slice = (0, len(active_asr_words))

    max_lead_trim = 1 if len(active_asr_words) >= 4 else 0
    for lead_trim in range(max_lead_trim + 1):
        sub_norm_words = active_norm_words[lead_trim:]
        sub_full_str = " ".join(sub_norm_words)
        if not sub_norm_words:
            continue

        for i in range(n_ayahs):
            concat_words: List[str] = []
            for j in range(i, n_ayahs):
                concat_words.extend(ayah_entries[j]["norm_words"])
                candidate_str = " ".join(concat_words)

                # Compare candidate span with the recited string
                sim = fuzz.ratio(sub_full_str, candidate_str)
                first_w_sim = fuzz.ratio(sub_norm_words[0], concat_words[0]) if concat_words else 0.0
                last_w_sim = fuzz.ratio(sub_norm_words[-1], concat_words[-1]) if concat_words else 0.0
                len_ratio = min(len(sub_norm_words), len(concat_words)) / max(
                    1, max(len(sub_norm_words), len(concat_words))
                )
                score = (
                    sim * 0.72
                    + first_w_sim * 0.10
                    + last_w_sim * 0.06
                    + (len_ratio * 100.0) * 0.12
                    - (lead_trim * 2.5)
                )

                if score > best_score:
                    best_score = score
                    best_span = (i, j)
                    best_word_slice = (lead_trim, len(active_asr_words))

                # Stop extending if candidate has grown much longer than the recited audio
                if len(concat_words) > len(sub_norm_words) * 2.2 + 6:
                    break

    active_asr_words = active_asr_words[best_word_slice[0] : best_word_slice[1]]
    active_norm_words = [w["norm"] for w in active_asr_words]
    start_ayah_idx, end_ayah_idx = best_span
    selected_ayahs = ayah_entries[start_ayah_idx : end_ayah_idx + 1]

    # Step 2: Use Dynamic Programming (sequence alignment) to partition `active_asr_words`
    # across `selected_ayahs` so every verse gets its exact start and end word timestamps.
    n_w = len(active_asr_words)
    n_v = len(selected_ayahs)

    if n_v == 1:
        ayah = selected_ayahs[0]
        return [
            {
                **ayah,
                "start_time": active_asr_words[0]["start"],
                "end_time": active_asr_words[-1]["end"],
                "asr_words": [w["word"] for w in active_asr_words],
                "match_score": round(best_score, 1),
            }
        ]

    # dp[v][w] = max score aligning first v+1 verses using active_asr_words[:w]
    dp = np.full((n_v, n_w + 1), -1e9, dtype=np.float64)
    backtrack = np.zeros((n_v, n_w + 1), dtype=np.int32)

    for w_end in range(1, n_w - (n_v - 1) + 1):
        seg_str = " ".join(active_norm_words[:w_end])
        dp[0][w_end] = verse_segment_score(
            seg_words=active_norm_words[:w_end],
            seg_str=seg_str,
            target_words=selected_ayahs[0]["norm_words"],
            target_str=selected_ayahs[0]["norm_text"],
            asr_words=active_asr_words,
            prev_word_idx=0,
            end_word_idx=w_end,
            is_last_verse=False,
        )

    for v in range(1, n_v):
        w_min = v + 1
        w_max = n_w - (n_v - 1 - v)
        for w_end in range(w_min, w_max + 1):
            if v == n_v - 1 and w_end != n_w:
                continue
            for w_prev in range(v, w_end):
                if dp[v - 1][w_prev] <= -1e8:
                    continue
                seg_words = active_norm_words[w_prev:w_end]
                seg_str = " ".join(seg_words)
                s = verse_segment_score(
                    seg_words=seg_words,
                    seg_str=seg_str,
                    target_words=selected_ayahs[v]["norm_words"],
                    target_str=selected_ayahs[v]["norm_text"],
                    asr_words=active_asr_words,
                    prev_word_idx=w_prev,
                    end_word_idx=w_end,
                    is_last_verse=(v == n_v - 1),
                )
                total = dp[v - 1][w_prev] + s
                if total > dp[v][w_end]:
                    dp[v][w_end] = total
                    backtrack[v][w_end] = w_prev

    # Reconstruct optimal word split points
    splits = [n_w]
    curr_w = n_w
    for v in range(n_v - 1, 0, -1):
        prev_w = int(backtrack[v][curr_w])
        splits.append(prev_w)
        curr_w = prev_w
    splits.append(0)
    splits.reverse()

    segmented_verses = []
    for v in range(n_v):
        w_start = splits[v]
        w_end = splits[v + 1]
        verse_asr = active_asr_words[w_start:w_end]
        if not verse_asr:
            continue
        ayah = selected_ayahs[v]
        seg_norm = " ".join(w["norm"] for w in verse_asr)
        v_score = fuzz.ratio(seg_norm, ayah["norm_text"])
        segmented_verses.append(
            {
                **ayah,
                "start_time": verse_asr[0]["start"],
                "end_time": verse_asr[-1]["end"],
                "asr_words": [w["word"] for w in verse_asr],
                "match_score": round(v_score, 1),
            }
        )

    return segmented_verses


def verse_segment_score(
    seg_words: List[str],
    seg_str: str,
    target_words: List[str],
    target_str: str,
    asr_words: List[Dict],
    prev_word_idx: int,
    end_word_idx: int,
    is_last_verse: bool,
) -> float:
    """
    Score how well a slice of ASR words matches a single target Ayah.
    Includes text similarity, first/last word anchor bonus, word count similarity,
    and a natural pause bonus if the boundary falls on a breath island change.
    """
    text_sim = fuzz.ratio(seg_str, target_str)

    # First word and last word anchor bonuses (helps when middle word has an ASR typo like "عشرين" vs "عشر")
    first_word_sim = fuzz.ratio(seg_words[0], target_words[0]) if seg_words and target_words else 0.0
    last_word_sim = fuzz.ratio(seg_words[-1], target_words[-1]) if seg_words and target_words else 0.0

    # Word count penalty
    word_diff = abs(len(seg_words) - len(target_words))
    len_penalty = word_diff * 12.0

    # Breath pause bonus if this verse ends right before a new speech island
    pause_bonus = 0.0
    if not is_last_verse and end_word_idx < len(asr_words):
        if asr_words[end_word_idx - 1]["island"] != asr_words[end_word_idx]["island"]:
            pause_bonus = 18.0

    return (
        0.65 * text_sim
        + 0.20 * first_word_sim
        + 0.15 * last_word_sim
        - len_penalty
        + pause_bonus
    )


def export_verse_audio_files(
    audio: np.ndarray,
    sr: int,
    segmented_verses: List[Dict],
    output_dir: Path,
    page_number: int,
    pad_before_sec: float = 0.08,
    pad_after_sec: float = 0.12,
    write_files: bool = True,
) -> List[Path]:
    """Slice the full recording into separate WAV files for each detected verse."""
    if write_files:
        output_dir.mkdir(parents=True, exist_ok=True)
    total_len_sec = len(audio) / sr
    saved_files: List[Path] = []

    for i, verse in enumerate(segmented_verses):
        raw_start = verse["start_time"]
        raw_end = verse["end_time"]

        # Avoid overlapping into adjacent verses while adding a gentle cushion at pause boundaries
        prev_end = segmented_verses[i - 1]["end_time"] if i > 0 else 0.0
        next_start = segmented_verses[i + 1]["start_time"] if i + 1 < len(segmented_verses) else total_len_sec

        start_sec = max(prev_end, raw_start - pad_before_sec)
        # If there is a breath gap between this verse and the next, allow up to pad_after_sec
        gap_to_next = max(0.0, next_start - raw_end)
        end_sec = min(total_len_sec, raw_end + min(pad_after_sec, gap_to_next * 0.5 + 0.02))

        start_sample = max(0, int(start_sec * sr))
        end_sample = min(len(audio), int(end_sec * sr))
        verse_audio = audio[start_sample:end_sample]

        filename = (
            f"verse_{i+1:02d}_page{page_number}_"
            f"surah{verse['surah_number']:03d}_{verse['surah_name'].replace(' ', '-')}_"
            f"ayah{verse['ayah_number']:03d}.wav"
        )
        out_path = output_dir / filename
        if write_files:
            sf.write(str(out_path), verse_audio, sr)
        verse["output_file"] = str(out_path)
        verse["clip_start"] = round(start_sec, 3)
        verse["clip_end"] = round(end_sec, 3)
        saved_files.append(out_path)

    return saved_files


def play_verses_interactively(segmented_verses: List[Dict], sr: int = 16000) -> None:
    """Allow the user to listen to each segmented verse from the CLI."""
    import sounddevice as sd

    while True:
        print("\nOptions:")
        print("  [1..N] Enter verse number (1.." + str(len(segmented_verses)) + ") to play that verse")
        print("  [a]    Play all segmented verses one by one")
        print("  [q]    Quit")
        choice = input("Select an option: ").strip().lower()

        if choice in ("q", "quit", "exit", ""):
            break
        elif choice == "a":
            for idx, v in enumerate(segmented_verses, 1):
                print(
                    f"▶️  Playing Verse #{idx} [Surah {v['surah_name']} ({v['surah_number']}:{v['ayah_number']})]: {v['text']}"
                )
                data, file_sr = sf.read(v["output_file"], dtype="float32")
                sd.play(data, file_sr)
                sd.wait()
                time.sleep(0.4)
        elif choice.isdigit():
            idx = int(choice)
            if 1 <= idx <= len(segmented_verses):
                v = segmented_verses[idx - 1]
                print(
                    f"▶️  Playing Verse #{idx} [Surah {v['surah_name']} ({v['surah_number']}:{v['ayah_number']})]: {v['text']}"
                )
                data, file_sr = sf.read(v["output_file"], dtype="float32")
                sd.play(data, file_sr)
                sd.wait()
            else:
                print(f"Please enter a number between 1 and {len(segmented_verses)}.")


def main():
    parser = argparse.ArgumentParser(
        description="CLI Quran Verses Audio Segmentation by Mushaf Page (CPU/GPU)"
    )
    parser.add_argument(
        "--page",
        type=int,
        default=None,
        help="Quran Mushaf page number (1..604), e.g., 350 (Surah An-Noor) or 593 (Surah Al-Fajr)",
    )
    parser.add_argument(
        "--pages",
        type=str,
        default=None,
        help="Comma-separated list of Mushaf page numbers visited during recording (e.g. '593,594')",
    )
    parser.add_argument(
        "--audio",
        type=str,
        default=None,
        help="Optional path to an existing audio file (.wav/.mp3). If omitted, records from your microphone.",
    )
    parser.add_argument(
        "--model",
        type=str,
        default="tarteel-ai/whisper-base-ar-quran",
        help="Hugging Face ASR model ID (default: tarteel-ai/whisper-base-ar-quran)",
    )
    parser.add_argument(
        "--device",
        type=str,
        default="cpu",
        choices=["cpu", "cuda"],
        help="Execution device: 'cpu' (default) or 'cuda'",
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default="output_verses",
        help="Directory to save the segmented verse .wav files (default: output_verses)",
    )
    parser.add_argument(
        "--no-play",
        action="store_true",
        help="Skip the interactive audio playback prompt at the end",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Output segmentation results as JSON to stdout and suppress interactive output",
    )

    args = parser.parse_args()

    # 1. Get Mushaf Page Number(s)
    page_numbers: List[int] = []
    if args.pages:
        for part in args.pages.split(","):
            part = part.strip()
            if part.isdigit():
                p = int(part)
                if 1 <= p <= 604 and p not in page_numbers:
                    page_numbers.append(p)

    page_number = args.page
    if page_number is not None and 1 <= page_number <= 604 and page_number not in page_numbers:
        page_numbers.append(page_number)

    if not page_numbers:
        if args.json:
            print(json.dumps({"error": "Missing --page or --pages parameter"}))
            sys.exit(1)
        raw_page = input("Enter Mushaf Page Number (1-604) [e.g. 593 for Al-Fajr, 350 for An-Noor]: ").strip()
        p = int(raw_page) if raw_page else 593
        page_numbers = [p]

    page_number = page_numbers[0]
    page_ayahs = load_pages_ayahs(page_numbers)
    if not args.json:
        surahs_on_page = sorted(
            list({f"{a['surah_name']} (#{a['surah_number']})" for a in page_ayahs})
        )
        print(f"\n📖 Loaded Mushaf Page {page_number} | {len(page_ayahs)} Verses | Surah(s): {', '.join(surahs_on_page)}")
        print("-" * 65)
        for a in page_ayahs[:6]:
            preview = a["text"] if len(a["text"]) <= 70 else a["text"][:67] + "..."
            print(f"  [{a['surah_number']}:{a['ayah_number']}] {preview}")
        if len(page_ayahs) > 6:
            print(f"  ... (+{len(page_ayahs) - 6} more verses on page {page_number})")
        print("-" * 65)

    # 2. Record from microphone or load existing audio file
    output_dir = Path(args.output_dir) / f"page_{page_number}"
    if not args.json:
        output_dir.mkdir(parents=True, exist_ok=True)

    if args.audio:
        audio_path = Path(args.audio)
        if not audio_path.exists():
            if args.json:
                print(json.dumps({"error": f"Audio file not found: {audio_path}"}))
            else:
                print(f"Error: Audio file not found: {audio_path}", file=sys.stderr)
            sys.exit(1)
        if not args.json:
            print(f"\nUsing audio file: {audio_path}")
    else:
        audio_path = output_dir / "full_recording.wav"
        record_microphone(audio_path, sample_rate=16000)

    # 3. Load 16kHz mono audio & run Hugging Face Quran ASR
    sr = 16000
    audio = load_audio_16k(audio_path, target_sr=sr)
    if args.json:
        # Redirect informational prints from transcribe_with_word_timestamps to stderr
        orig_stdout = sys.stdout
        sys.stdout = sys.stderr
        try:
            transcript, asr_words = transcribe_with_word_timestamps(
                audio=audio,
                sr=sr,
                model_id=args.model,
                device=args.device,
            )
        finally:
            sys.stdout = orig_stdout
    else:
        transcript, asr_words = transcribe_with_word_timestamps(
            audio=audio,
            sr=sr,
            model_id=args.model,
            device=args.device,
        )
        print(f"\n📝 AI Transcription: {transcript}")

    if not asr_words:
        if args.json:
            print(json.dumps({"transcript": transcript, "segments": []}, ensure_ascii=False))
            sys.exit(0)
        print("No words were detected in the audio. Please try recording again.", file=sys.stderr)
        sys.exit(1)

    # 4. Match against verses (across hint pages AND top global Quran pages via 2-stage N-gram index)
    candidate_windows = find_candidate_pages_for_transcript(
        asr_words,
        hint_pages=page_numbers,
        top_k=5,
    )
    best_segmented: List[Dict] = []
    best_avg_score = -1.0
    for win in candidate_windows:
        try:
            cand_ayahs = load_pages_ayahs(win)
        except Exception:
            continue
        seg = match_recited_verses_on_page(asr_words, cand_ayahs)
        if not seg:
            continue
        avg_score = sum(v.get("match_score", 0.0) for v in seg) / len(seg)
        if avg_score > best_avg_score:
            best_avg_score = avg_score
            best_segmented = seg

    segmented_verses = best_segmented if best_segmented else match_recited_verses_on_page(asr_words, page_ayahs)
    detected_start_page = (
        segmented_verses[0].get("page_number")
        if segmented_verses and segmented_verses[0].get("page_number")
        else page_number
    )
    export_verse_audio_files(
        audio=audio,
        sr=sr,
        segmented_verses=segmented_verses,
        output_dir=output_dir,
        page_number=detected_start_page,
        write_files=not args.json,
    )

    if args.json:
        payload = {
            "page": detected_start_page,
            "detectedStartPage": detected_start_page,
            "transcript": transcript,
            "segments": [
                {
                    "verseKey": f"{v['surah_number']}:{v['ayah_number']}",
                    "surahNumber": v["surah_number"],
                    "surahNameAr": v.get("surah_name_ar", ""),
                    "ayahNumber": v["ayah_number"],
                    "pageNumber": v.get("page_number") or detected_start_page,
                    "startMs": max(0, int(round(v["clip_start"] * 1000))),
                    "endMs": max(1, int(round(v["clip_end"] * 1000))),
                    "text": v["text"],
                    "asrWords": v["asr_words"],
                    "matchScore": v["match_score"],
                }
                for v in segmented_verses
                if int(round(v["clip_end"] * 1000)) > int(round(v["clip_start"] * 1000))
            ],
        }
        sys.stdout.buffer.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        sys.stdout.buffer.write(b"\n")
        return

    # 5. Display results
    print("\n" + "=" * 65)
    print(f"✅ DETECTED {len(segmented_verses)} VERSE(S) ON PAGE {page_number}:")
    print("=" * 65)
    for idx, v in enumerate(segmented_verses, 1):
        print(
            f"Verse #{idx}: Surah {v['surah_name']} ({v['surah_number']}:{v['ayah_number']}) "
            f"[{v['clip_start']:.2f}s -> {v['clip_end']:.2f}s]"
        )
        print(f"   Quran Text : {v['text']}")
        print(f"   ASR Heard  : {' '.join(v['asr_words'])}")
        print(f"   Saved File : {v['output_file']}\n")

    if not args.no_play and sys.stdin.isatty():
        play_verses_interactively(segmented_verses, sr=sr)


if __name__ == "__main__":
    main()
