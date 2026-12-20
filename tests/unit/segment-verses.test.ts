import { describe, expect, it } from 'vitest';
import {
  estimateWordTimesInIsland,
  findCandidatePagesFromTranscript,
  matchRecitedVersesFromAsr,
  normalizeArabic,
  similarityRatio,
  type QuranPagesMap,
} from '@/lib/mushaf/segment-verses';

describe('verse segmentation middle-of-page & multi-page alignment', () => {
  const page595Ayahs = [
    { verseKey: '91:1', surahNumber: 91, ayahNumber: 1, text: 'وَٱلشَّمْسِ وَضُحَىٰهَا' },
    { verseKey: '91:2', surahNumber: 91, ayahNumber: 2, text: 'وَٱلْقَمَرِ إِذَا تَلَىٰهَا' },
    { verseKey: '91:3', surahNumber: 91, ayahNumber: 3, text: 'وَٱلنَّهَارِ إِذَا جَلَّىٰهَا' },
    { verseKey: '91:4', surahNumber: 91, ayahNumber: 4, text: 'وَٱلَّيْلِ إِذَا يَغْشَىٰهَا' },
    { verseKey: '91:5', surahNumber: 91, ayahNumber: 5, text: 'وَٱلسَّمَآءِ وَمَا بَنَىٰهَا' },
    { verseKey: '91:6', surahNumber: 91, ayahNumber: 6, text: 'وَٱلْأَرْضِ وَمَا طَحَىٰهَا' },
    { verseKey: '91:7', surahNumber: 91, ayahNumber: 7, text: 'وَنَفْسٍ وَمَا سَوَّىٰهَا' },
    { verseKey: '91:8', surahNumber: 91, ayahNumber: 8, text: 'فَأَلْهَمَهَا فُجُورَهَا وَتَقْوَىٰهَا' },
    { verseKey: '91:9', surahNumber: 91, ayahNumber: 9, text: 'قَدْ أَفْلَحَ مَن زَكَّىٰهَا' },
    { verseKey: '91:10', surahNumber: 91, ayahNumber: 10, text: 'وَقَدْ خَابَ مَن دَسَّىٰهَا' },
    { verseKey: '91:11', surahNumber: 91, ayahNumber: 11, text: 'كَذَّبَتْ ثَمُودُ بِطَغْوَىٰهَآ' },
    { verseKey: '91:12', surahNumber: 91, ayahNumber: 12, text: 'إِذِ ٱنۢبَعَثَ أَشْقَىٰهَا' },
  ].map((a) => {
    const normText = normalizeArabic(a.text);
    return {
      ...a,
      normText,
      normWords: normText.split(' ').filter(Boolean),
    };
  });

  it('normalizes Uthmani and standard Arabic text identically', () => {
    expect(normalizeArabic('وَنَفْسٍ وَمَا سَوَّىٰهَا')).toBe('ونفس وما سواها');
    expect(similarityRatio('ونفس وما سواها', 'ونفس وما سواها')).toBe(100);
  });

  it('automatically detects recitation starting from a verse in the middle of the page (not the first verse)', () => {
    // User recites from verse 91:7 ("ونفس وما سواها") to 91:10 ("وقد خاب من دساها") in the middle of page 595
    const spokenIslands = [
      { words: ['وَنَفْسٍ', 'وَمَا', 'سَوَّاهَا'], start: 0.4, end: 2.6 },
      { words: ['فَأَلْهَمَهَا', 'فُجُورَهَا', 'وَتَقْوَاهَا'], start: 3.0, end: 6.2 },
      { words: ['قَدْ', 'أَفْلَحَ', 'مَنْ', 'زَكَّاهَا'], start: 6.6, end: 9.4 },
      { words: ['وَقَدْ', 'خَابَ', 'مَنْ', 'دَسَّاهَا'], start: 9.8, end: 12.8 },
    ];

    const asrWords = spokenIslands.flatMap((isl, idx) =>
      estimateWordTimesInIsland(isl.words, isl.start, isl.end, [], idx),
    );

    const segments = matchRecitedVersesFromAsr(asrWords, page595Ayahs, 13.5);
    expect(segments.map((s) => s.verseKey)).toEqual(['91:7', '91:8', '91:9', '91:10']);
    expect(segments[0].startMs).toBeLessThan(500);
    expect(segments[3].endMs).toBeGreaterThan(12500);
  });

  it('ignores a leading microphone hallucination word and still locks onto the exact middle verse', () => {
    const spoken = [
      ...estimateWordTimesInIsland(['وَالْمُؤْمِنِينَ'], 0.0, 1.2, [], 0),
      ...estimateWordTimesInIsland(['وَنَفْسٍ', 'وَمَا', 'سَوَّاهَا'], 2.2, 5.0, [], 1),
      ...estimateWordTimesInIsland(['فَأَلْهَمَهَا', 'فُجُورَهَا', 'وَتَقْوَاهَا'], 5.1, 9.1, [], 1),
    ];

    const segments = matchRecitedVersesFromAsr(spoken, page595Ayahs, 10.0);
    expect(segments.map((s) => s.verseKey)).toEqual(['91:7', '91:8']);
    expect(segments[0].startMs).toBeGreaterThanOrEqual(2000);
    expect(segments[0].matchScore).toBe(100);
  });

  it('finds the exact Mushaf page globally across the Quran from a transcript without knowing the page', () => {
    const mockPagesMap: QuranPagesMap = {
      '1': [
        {
          surah_number: 1,
          surah_name: 'Al-Faatiha',
          surah_name_ar: 'الفاتحة',
          ayah_number: 2,
          text: 'الحمد لله رب العالمين',
        },
      ],
      '582': [
        {
          surah_number: 78,
          surah_name: 'An-Naba',
          surah_name_ar: 'النبأ',
          ayah_number: 1,
          text: 'عم يتساءلون عن النبإ العظيم الذي هم فيه مختلفون',
        },
      ],
      '595': page595Ayahs.map((a) => ({
        surah_number: a.surahNumber,
        surah_name: 'Ash-Shams',
        surah_name_ar: 'الشمس',
        ayah_number: a.ayahNumber,
        text: a.text,
      })),
    };

    const windows = findCandidatePagesFromTranscript(
      'ونفس وما سواها فألهمها فجورها وتقواها',
      mockPagesMap,
      [582],
      2,
    );
    // Even though hint page was 582, page 595 must be ranked as the top candidate window
    const flatPages = windows.flat();
    expect(flatPages).toContain(595);
  });

  it('never jumps from Surah Abasa 80:1 ("عبس وتولى") to 80:21 ("أماته فأقبره") on trailing noise or a misheard word', () => {
    const page585Abasa = [
      { verseKey: '80:1', surahNumber: 80, ayahNumber: 1, text: 'عَبَسَ وَتَوَلَّىٰ' },
      { verseKey: '80:2', surahNumber: 80, ayahNumber: 2, text: 'أَن جَآءَهُ ٱلْأَعْمَىٰ' },
      { verseKey: '80:3', surahNumber: 80, ayahNumber: 3, text: 'وَمَا يُدْرِيكَ لَعَلَّهُۥ يَزَّكَّىٰٓ' },
      { verseKey: '80:20', surahNumber: 80, ayahNumber: 20, text: 'ثُمَّ ٱلسَّبِيلَ يَسَّرَهُۥ' },
      { verseKey: '80:21', surahNumber: 80, ayahNumber: 21, text: 'ثُمَّ أَمَاتَهُۥ فَأَقْبَرَهُۥ' },
    ].map((a) => {
      const normText = normalizeArabic(a.text);
      return {
        ...a,
        normText,
        normWords: normText.split(' ').filter(Boolean),
      };
    });

    // User recites 80:1 ("عبس وتولى") and 80:2 ("أن جاءه الأعمى"), followed by a stray misheard/hallucinated word ("فأقبره")
    const spoken = [
      ...estimateWordTimesInIsland(['عَبَسَ', 'وَتَوَلَّىٰ'], 0.2, 2.0, [], 0),
      ...estimateWordTimesInIsland(['أَن', 'جَاءَهُ', 'الْأَعْمَىٰ'], 2.3, 4.8, [], 1),
      ...estimateWordTimesInIsland(['فَأَقْبَرَهُ'], 5.2, 6.0, [], 2),
    ];

    const segments = matchRecitedVersesFromAsr(spoken, page585Abasa, 6.5);
    expect(segments.map((s) => s.verseKey)).toEqual(['80:1', '80:2']);
    expect(segments.map((s) => s.verseKey)).not.toContain('80:21');
  });
});
