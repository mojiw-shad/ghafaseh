import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/dexie';
import {
  fetchOnlineLookup,
  lookupText,
  normalizePersianMeaning,
  saveUserMeaningOverride,
  seedMemoryDictionary,
} from '../src/engines/dictionaryEngine';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dictionaryEngine (Section 7.4 - 7.9)', () => {
  it('normalizes Arabic Yeh and Kaf into standard Persian', () => {
    expect(normalizePersianMeaning('كتابي')).toBe('کتابی');
  });

  it('finds lemmatized words, respects contextual POS, and prioritizes user overrides', async () => {
    await seedMemoryDictionary([
      {
        w: 'tired',
        forms: ['tireder', 'tiredest'],
        pos: { adj: ['خسته', 'فرسوده'], verb: ['خسته کردن'] },
        ipa: '/ˈtaɪərd/',
        rank: 120,
        phr: [{ t: 'tired of', fa: 'بیزار از' }],
      },
      {
        w: 'run',
        forms: ['runs', 'ran', 'running'],
        pos: { verb: ['دویدن'], noun: ['دویدن'] },
        ipa: '/rʌn/',
        rank: 200,
        phr: [],
      },
    ]);

    const res1 = await lookupText('tired', 'Alice was very tired', {
      onlineFallbackEnabled: false,
    });
    expect(res1.found).toBe(true);
    expect(res1.matchedPos).toBe('adj');
    expect(res1.primaryMeaning).toBe('خسته');

    const res2 = await lookupText('running', 'she was running fast', {
      onlineFallbackEnabled: false,
    });
    expect(res2.found).toBe(true);
    expect(res2.lemma).toBe('run');

    // User override takes highest priority
    await saveUserMeaningOverride('tired', 'adj', 'کوفته');
    const res3 = await lookupText('tired', 'Alice was very tired', {
      onlineFallbackEnabled: false,
    });
    expect(res3.source).toBe('override');
    expect(res3.primaryMeaning).toBe('کوفته');
  });

  it('fetches normalized non-AI online meanings without overwriting existing offline entries', async () => {
    await db.dict.put({
      w: 'book',
      forms: ['books'],
      pos: { noun: ['کتاب'] },
      ipa: '/bʊk/',
      rank: 10,
      phr: [],
      shard: 'bo',
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('mymemory.translated.net')) {
        return new Response(
          JSON.stringify({
            responseData: { translatedText: 'كتاب' }, // Arabic Kaf to normalize
            matches: [
              { translation: 'كتاب', quality: 80 },
              { translation: 'رزرو کردن', quality: 75 },
              { translation: 'دفتر', match: 0.8 },
              { translation: 'book', quality: 90 }, // English echoed back -> ignored
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('dictionaryapi.dev')) {
        return new Response(
          JSON.stringify([
            {
              phonetic: '/bʊk/',
              meanings: [
                {
                  partOfSpeech: 'noun',
                  definitions: [{ definition: 'a written or printed work' }],
                },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const online = await fetchOnlineLookup('book');
    expect(fetchMock).toHaveBeenCalled();
    expect(online.found).toBe(true);
    expect(online.source).toBe('mymemory');
    expect(online.primaryMeaning).toBe('کتاب');
    expect(online.meanings).toEqual(['کتاب', 'رزرو کردن', 'دفتر']);
    expect(online.ipa).toBe('/bʊk/');
    expect(online.englishDefinitions).toEqual([
      { pos: 'noun', definition: 'a written or printed work' },
    ]);

    // Existing rich offline DB entry must stay untouched
    const cached = await db.dict.get('book');
    expect(cached?.rank).toBe(10);
    expect(cached?.forms).toEqual(['books']);
  });

  it('supports multi-word phrases and reports offline state gracefully', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/api/translate/online')) {
        return new Response('{}', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          responseData: { translatedText: 'چشم به راه' },
          matches: [{ translation: 'منتظر', quality: 70 }],
        }),
        { status: 200 }
      );
    });

    const phraseRes = await fetchOnlineLookup('looking forward');
    expect(phraseRes.found).toBe(true);
    expect(phraseRes.meanings).toEqual(['چشم به راه', 'منتظر']);

    const origOnline = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    try {
      const offRes = await fetchOnlineLookup('serendipity');
      expect(offRes.found).toBe(false);
      expect(offRes.offline).toBe(true);
    } finally {
      if (origOnline) {
        Object.defineProperty(navigator, 'onLine', origOnline);
      } else {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
      }
    }
  });

  it('prefers same-origin /api/translate/online and skips non-available browser Translator without hanging', async () => {
    const winAny = window as unknown as {
      Translator?: {
        availability?: () => Promise<string>;
        create?: () => Promise<never>;
      };
    };
    const prevTranslator = winAny.Translator;
    const createSpy = vi.fn(() => new Promise<never>(() => {})); // never resolves if called
    winAny.Translator = {
      availability: async () => 'downloadable',
      create: createSpy,
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input)).toContain('/api/translate/online?q=sister');
      return new Response(
        JSON.stringify({
          found: true,
          word: 'sister',
          primaryMeaning: 'خواهر',
          meanings: ['خواهر', 'همشیره'],
          ipa: '/ˈsɪstər/',
          englishDefinitions: [{ pos: 'noun', definition: 'a female sibling' }],
          source: 'mymemory',
        }),
        { status: 200 }
      );
    });

    try {
      const res = await fetchOnlineLookup('sister');
      expect(createSpy).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.found).toBe(true);
      expect(res.meanings).toEqual(['خواهر', 'همشیره']);
      expect(res.ipa).toBe('/ˈsɪstər/');
      expect(res.source).toBe('mymemory');
    } finally {
      if (prevTranslator === undefined) {
        delete winAny.Translator;
      } else {
        winAny.Translator = prevTranslator;
      }
    }
  });
});
