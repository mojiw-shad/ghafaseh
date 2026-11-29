import { db } from '../db/dexie';
import type { DictRecord } from '../types/models';
import {
  inferWordPosInSentence,
  isLikelyProperNoun,
  lemmatizeCandidates,
  normalizeEnglishToken,
  type SimplePos,
} from './lemmatizer';

export interface DictIndexMeta {
  version: string;
  generatedAt: string;
  totalWords: number;
  totalPhrases: number;
  coreCount: number;
  sources: Array<{ name: string; url?: string; license: string }>;
  shards: Record<string, { count: number; bytes: number; sha256: string }>;
}

export interface LookupResult {
  found: boolean;
  word: string;
  lemma: string;
  matchedPos: SimplePos;
  primaryMeaning: string;
  posMeanings: Record<string, string[]>;
  ipa: string;
  phrases: Array<{ t: string; fa: string }>;
  source: 'override' | 'offline' | 'online-cached' | 'phrase' | 'not-found';
  isProperNoun: boolean;
  needsFullDictOffline: boolean;
  dictVersion: string;
  wordBreakdown?: Array<{ word: string; meaning: string }>;
}

export interface SentenceLookupResult {
  sentence: string;
  translatedFa: string | null;
  source: 'browser-translator' | 'mymemory' | 'word-by-word';
  keywords: Array<{ word: string; meaning: string }>;
}

const memoryEntries = new Map<string, DictRecord>();
const loadedShards = new Set<string>();
let phraseCache: Record<string, string[]> | null = null;
let indexMetaCache: DictIndexMeta | null = null;
let coreLoaded = false;

const ARABIC_TO_PERSIAN_REGEX_MAP: Record<string, string> = {
  '\u064a': '\u06cc',
  '\u0649': '\u06cc',
  '\u0643': '\u06a9',
  '\u0629': '\u0647',
};

export function normalizePersianMeaning(text: string): string {
  return text
    .replace(/[\u064a\u0649\u0643\u0629]/g, (ch) => ARABIC_TO_PERSIAN_REGEX_MAP[ch] || ch)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getShardKey(word: string): string {
  const letters = word.toLowerCase().replace(/[^a-z]/g, '');
  if (letters.length >= 2) return letters.slice(0, 2);
  if (letters.length === 1) return `${letters}_`;
  return 'other';
}

export async function getDictIndex(): Promise<DictIndexMeta | null> {
  if (indexMetaCache) return indexMetaCache;
  try {
    const stored = await db.dictMeta.get('index');
    if (stored) {
      indexMetaCache = JSON.parse(stored.value) as DictIndexMeta;
    }
    if (typeof fetch !== 'undefined' && navigator.onLine) {
      const res = await fetch('/dict/index.json');
      if (res.ok) {
        const fresh = (await res.json()) as DictIndexMeta;
        indexMetaCache = fresh;
        await db.dictMeta.put({ key: 'index', value: JSON.stringify(fresh) });
      }
    }
  } catch {
    // offline fallback
  }
  return indexMetaCache;
}

export async function ensureCoreDictionaryLoaded(): Promise<void> {
  if (coreLoaded) return;
  try {
    const existingCount = await db.dict.count();
    if (existingCount > 0) {
      const top = await db.dict.orderBy('rank').limit(5000).toArray();
      for (const r of top) memoryEntries.set(r.w, r);
      coreLoaded = true;
      return;
    }
  } catch {
    // continue to fetch
  }

  try {
    if (typeof fetch !== 'undefined') {
      const res = await fetch('/dict/core.json');
      if (res.ok) {
        const records = (await res.json()) as DictRecord[];
        for (const r of records) {
          memoryEntries.set(r.w, r);
        }
        coreLoaded = true;
        db.dict.bulkPut(records).catch(() => {});
      }
    }
  } catch {
    // ignore in tests without server
  }
}

async function ensurePhrasesLoaded(): Promise<Record<string, string[]>> {
  if (phraseCache) return phraseCache;
  try {
    const stored = await db.dictMeta.get('phrases');
    if (stored) {
      phraseCache = JSON.parse(stored.value) as Record<string, string[]>;
      return phraseCache;
    }
    if (typeof fetch !== 'undefined') {
      const res = await fetch('/dict/phrases.json');
      if (res.ok) {
        phraseCache = (await res.json()) as Record<string, string[]>;
        db.dictMeta.put({ key: 'phrases', value: JSON.stringify(phraseCache) }).catch(() => {});
        return phraseCache;
      }
    }
  } catch {
    // ignore
  }
  return {};
}

async function loadShard(shardKey: string): Promise<boolean> {
  if (loadedShards.has(shardKey)) return true;
  // Check if shard already cached in IndexedDB
  const shardMeta = await db.dictMeta.get(`shard:${shardKey}`);
  if (shardMeta) {
    const rows = await db.dict.where('shard').equals(shardKey).toArray();
    for (const r of rows) memoryEntries.set(r.w, r);
    loadedShards.add(shardKey);
    return true;
  }

  if (typeof fetch === 'undefined' || !navigator.onLine) return false;
  try {
    const res = await fetch(`/dict/shards/${shardKey}.json`);
    if (!res.ok) return false;
    const rows = (await res.json()) as DictRecord[];
    const tagged = rows.map((r) => ({ ...r, shard: shardKey }));
    for (const r of tagged) memoryEntries.set(r.w, r);
    loadedShards.add(shardKey);
    await db.dict.bulkPut(tagged);
    await db.dictMeta.put({ key: `shard:${shardKey}`, value: '1' });
    return true;
  } catch {
    return false;
  }
}

async function findRecordForWord(word: string): Promise<DictRecord | null> {
  const norm = normalizeEnglishToken(word);
  if (!norm) return null;

  if (memoryEntries.has(norm)) return memoryEntries.get(norm)!;

  const fromDb = await db.dict.get(norm);
  if (fromDb) {
    memoryEntries.set(norm, fromDb);
    return fromDb;
  }

  const sk = getShardKey(norm);
  const fetched = await loadShard(sk);
  if (fetched && memoryEntries.has(norm)) {
    return memoryEntries.get(norm)!;
  }
  return null;
}

/**
 * Free non-AI online lookup (MyMemory En->Fa + Free Dictionary API for IPA/POS),
 * immediately persisted into IndexedDB for future offline use.
 */
async function fetchOnlineNonAiEntry(word: string): Promise<DictRecord | null> {
  if (typeof fetch === 'undefined' || !navigator.onLine) return null;
  const clean = normalizeEnglishToken(word);
  if (!clean) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    const [myMemRes, dictApiRes] = await Promise.allSettled([
      fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=en|fa`,
        { signal: controller.signal }
      ),
      fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`, {
        signal: controller.signal,
      }),
    ]);
    clearTimeout(timer);

    let meaningFa = '';
    if (myMemRes.status === 'fulfilled' && myMemRes.value.ok) {
      const mmJson = (await myMemRes.value.json()) as {
        responseData?: { translatedText?: string };
      };
      const rawT = mmJson.responseData?.translatedText || '';
      const normT = normalizePersianMeaning(rawT);
      if (normT && normT.toLowerCase() !== clean && /[\u0600-\u06FF]/.test(normT)) {
        meaningFa = normT;
      }
    }

    let ipa = '';
    const posMap: Record<string, string[]> = {};
    if (dictApiRes.status === 'fulfilled' && dictApiRes.value.ok) {
      const dJson = (await dictApiRes.value.json()) as Array<{
        phonetic?: string;
        phonetics?: Array<{ text?: string }>;
        meanings?: Array<{ partOfSpeech?: string }>;
      }>;
      const first = dJson[0];
      if (first) {
        ipa = first.phonetic || first.phonetics?.find((p) => p.text)?.text || '';
        const pos = first.meanings?.[0]?.partOfSpeech || 'other';
        const mappedPos =
          pos === 'adjective'
            ? 'adj'
            : pos === 'adverb'
              ? 'adv'
              : pos === 'noun' || pos === 'verb'
                ? pos
                : 'other';
        if (meaningFa) posMap[mappedPos] = [meaningFa];
      }
    }

    if (!meaningFa) return null;
    if (Object.keys(posMap).length === 0) posMap.other = [meaningFa];

    const record: DictRecord = {
      w: clean,
      forms: [],
      pos: posMap,
      ipa,
      rank: 99999,
      phr: [],
      shard: getShardKey(clean),
    };
    memoryEntries.set(clean, record);
    await db.dict.put(record);
    return record;
  } catch {
    return null;
  }
}

export async function saveUserMeaningOverride(
  lemma: string,
  pos: string,
  meaningFa: string
): Promise<void> {
  const clean = normalizeEnglishToken(lemma);
  const normFa = normalizePersianMeaning(meaningFa);
  if (!clean || !normFa) return;
  await db.dictOverrides.put({
    key: `${clean}:${pos || 'any'}`,
    meaning_fa: normFa,
    updated_at: Date.now(),
  });
  await db.dictOverrides.put({
    key: clean,
    meaning_fa: normFa,
    updated_at: Date.now(),
  });
}

export async function seedMemoryDictionary(records: DictRecord[]): Promise<void> {
  for (const r of records) {
    memoryEntries.set(r.w.toLowerCase(), r);
  }
}

export async function lookupText(
  rawText: string,
  contextSentence = '',
  options: { onlineFallbackEnabled?: boolean } = {}
): Promise<LookupResult> {
  await ensureCoreDictionaryLoaded();
  const dictVersion = indexMetaCache?.version || 'dict-en-fa@20261129';

  const trimmed = rawText.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);

  // Multi-word phrase (2..6 words)
  if (words.length >= 2 && words.length <= 6) {
    const normPhrase = words.map(normalizeEnglishToken).filter(Boolean).join(' ');
    const phrases = await ensurePhrasesLoaded();
    if (phrases[normPhrase]?.length) {
      return {
        found: true,
        word: trimmed,
        lemma: normPhrase,
        matchedPos: 'other',
        primaryMeaning: phrases[normPhrase][0],
        posMeanings: { phrase: phrases[normPhrase] },
        ipa: '',
        phrases: [],
        source: 'phrase',
        isProperNoun: false,
        needsFullDictOffline: false,
        dictVersion,
      };
    }

    // Word-by-word breakdown
    const breakdown: Array<{ word: string; meaning: string }> = [];
    for (const w of words) {
      const sub = await lookupText(w, contextSentence, { onlineFallbackEnabled: false });
      breakdown.push({
        word: w,
        meaning: sub.found ? sub.primaryMeaning : '—',
      });
    }
    const joined = breakdown
      .filter((b) => b.meaning !== '—')
      .map((b) => b.meaning)
      .join(' ');
    return {
      found: joined.length > 0,
      word: trimmed,
      lemma: normPhrase,
      matchedPos: 'other',
      primaryMeaning: joined || '',
      posMeanings: joined ? { phrase: [joined] } : {},
      ipa: '',
      phrases: [],
      source: joined ? 'offline' : 'not-found',
      isProperNoun: false,
      needsFullDictOffline: false,
      dictVersion,
      wordBreakdown: breakdown,
    };
  }

  // Single word lookup
  const candidates = lemmatizeCandidates(trimmed);
  const cleanWord = candidates[0] || normalizeEnglishToken(trimmed);

  // Check manual user override first
  const exactOverride = cleanWord ? await db.dictOverrides.get(cleanWord) : undefined;
  let matchedRecord: DictRecord | null = null;
  let matchedLemma = cleanWord;

  for (const cand of candidates) {
    const rec = await findRecordForWord(cand);
    if (rec) {
      matchedRecord = rec;
      matchedLemma = rec.w;
      break;
    }
  }

  let source: LookupResult['source'] = 'offline';
  let needsFullDictOffline = false;

  if (!matchedRecord && cleanWord) {
    const sk = getShardKey(cleanWord);
    const shardCached = loadedShards.has(sk) || Boolean(await db.dictMeta.get(`shard:${sk}`));
    if (!shardCached && !navigator.onLine) {
      needsFullDictOffline = true;
    }

    if (options.onlineFallbackEnabled !== false && navigator.onLine) {
      const onlineRec = await fetchOnlineNonAiEntry(cleanWord);
      if (onlineRec) {
        matchedRecord = onlineRec;
        matchedLemma = onlineRec.w;
        source = 'online-cached';
      }
    }
  }

  if (!matchedRecord && !exactOverride) {
    return {
      found: false,
      word: trimmed,
      lemma: cleanWord,
      matchedPos: 'other',
      primaryMeaning: '',
      posMeanings: {},
      ipa: '',
      phrases: [],
      source: 'not-found',
      isProperNoun: isLikelyProperNoun(trimmed, contextSentence),
      needsFullDictOffline,
      dictVersion,
    };
  }

  const posMeanings: Record<string, string[]> = matchedRecord
    ? structuredClone(matchedRecord.pos)
    : {};
  const availablePos = Object.keys(posMeanings);
  const matchedPos = inferWordPosInSentence(trimmed, contextSentence, availablePos);

  // Preferred meaning for (lemma + pos) or exact override
  const posOverride = await db.dictOverrides.get(`${matchedLemma}:${matchedPos}`);
  const activeOverride = posOverride || exactOverride;

  let primaryMeaning = '';
  if (activeOverride) {
    primaryMeaning = activeOverride.meaning_fa;
    source = 'override';
    posMeanings[matchedPos] = [
      primaryMeaning,
      ...(posMeanings[matchedPos] || []).filter((m) => m !== primaryMeaning),
    ];
  } else {
    const orderedKeys = [
      matchedPos,
      ...availablePos.filter((k) => k !== matchedPos),
    ];
    for (const k of orderedKeys) {
      if (posMeanings[k]?.length) {
        primaryMeaning = posMeanings[k][0];
        break;
      }
    }
  }

  return {
    found: Boolean(primaryMeaning),
    word: trimmed,
    lemma: matchedLemma,
    matchedPos,
    primaryMeaning,
    posMeanings,
    ipa: matchedRecord?.ipa || '',
    phrases: matchedRecord?.phr || [],
    source,
    isProperNoun: false,
    needsFullDictOffline: false,
    dictVersion,
  };
}

/**
 * Non-AI 3-layer sentence translation (Section 7.6):
 * Layer A: Browser on-device Translator API (feature detected)
 * Layer B: Free non-AI MyMemory translation memory (when online)
 * Layer C: Offline word-by-word glosses + guaranteed Google Translate link
 */
export async function translateSentenceFree(
  sentence: string,
  options: { onlineFallbackEnabled?: boolean } = {}
): Promise<SentenceLookupResult> {
  const cleanSentence = sentence.replace(/\s+/g, ' ').trim();
  const tokens = cleanSentence.split(/\s+/).slice(0, 18);
  const keywords: Array<{ word: string; meaning: string }> = [];

  for (const tok of tokens) {
    const clean = normalizeEnglishToken(tok);
    if (clean.length < 3) continue;
    const res = await lookupText(clean, cleanSentence, { onlineFallbackEnabled: false });
    if (res.found) {
      keywords.push({ word: tok.replace(/[^\w'-]/g, ''), meaning: res.primaryMeaning });
    }
  }

  // Layer A: Browser Translator API (Chrome/Edge experimental on-device)
  try {
    const winAny = window as unknown as {
      Translator?: {
        availability?: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
        create?: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<{
          translate: (text: string) => Promise<string>;
        }>;
      };
    };
    if (winAny.Translator?.create) {
      const avail = winAny.Translator.availability
        ? await winAny.Translator.availability({ sourceLanguage: 'en', targetLanguage: 'fa' })
        : 'available';
      if (avail !== 'unavailable') {
        const translator = await winAny.Translator.create({
          sourceLanguage: 'en',
          targetLanguage: 'fa',
        });
        const out = await translator.translate(cleanSentence);
        if (out) {
          return {
            sentence: cleanSentence,
            translatedFa: normalizePersianMeaning(out),
            source: 'browser-translator',
            keywords,
          };
        }
      }
    }
  } catch {
    // fall through
  }

  // Layer B (non-AI free online): MyMemory translation memory API
  if (options.onlineFallbackEnabled !== false && navigator.onLine) {
    try {
      const res = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
          cleanSentence.slice(0, 450)
        )}&langpair=en|fa`
      );
      if (res.ok) {
        const json = (await res.json()) as {
          responseData?: { translatedText?: string };
        };
        const out = json.responseData?.translatedText;
        if (out && /[\u0600-\u06FF]/.test(out)) {
          return {
            sentence: cleanSentence,
            translatedFa: normalizePersianMeaning(out),
            source: 'mymemory',
            keywords,
          };
        }
      }
    } catch {
      // fall through
    }
  }

  return {
    sentence: cleanSentence,
    translatedFa: null,
    source: 'word-by-word',
    keywords,
  };
}

/**
 * Downloads all dictionary shards into IndexedDB for 100% offline readiness (Section 7.8).
 */
export async function downloadAllShards(
  onProgress: (done: number, total: number) => void,
  shouldStop: () => boolean
): Promise<{ completed: boolean; downloaded: number; total: number }> {
  const index = await getDictIndex();
  if (!index) return { completed: false, downloaded: 0, total: 0 };

  const keys = Object.keys(index.shards);
  let done = 0;
  for (const sk of keys) {
    if (shouldStop()) {
      return { completed: false, downloaded: done, total: keys.length };
    }
    await loadShard(sk);
    done += 1;
    onProgress(done, keys.length);
  }
  await db.dictMeta.put({ key: 'full_downloaded', value: index.version });
  return { completed: true, downloaded: done, total: keys.length };
}

export async function isFullDictionaryDownloaded(): Promise<boolean> {
  const meta = await db.dictMeta.get('full_downloaded');
  return Boolean(meta);
}
