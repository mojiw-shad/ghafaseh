import { describe, expect, it } from 'vitest';
import {
  lookupText,
  normalizePersianMeaning,
  saveUserMeaningOverride,
  seedMemoryDictionary,
} from '../src/engines/dictionaryEngine';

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
});
