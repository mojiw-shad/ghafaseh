import { describe, expect, it } from 'vitest';
import {
  inferWordPosInSentence,
  isLikelyProperNoun,
  lemmatizeCandidates,
  normalizeEnglishToken,
} from '../src/engines/lemmatizer';

describe('lemmatizer & POS tagger (Section 7.3-7.5)', () => {
  it('normalizes ligatures, smart apostrophes, and possessive s', () => {
    expect(normalizeEnglishToken('\uFB01nding')).toBe('finding');
    expect(normalizeEnglishToken('Alice\u2019s')).toBe('alice');
  });

  it('lemmatizes irregular and inflected English words', () => {
    expect(lemmatizeCandidates('went')).toContain('go');
    expect(lemmatizeCandidates('children')).toContain('child');
    expect(lemmatizeCandidates('running')).toContain('run');
    expect(lemmatizeCandidates('stories')).toContain('story');
    expect(lemmatizeCandidates('shelves')).toContain('shelf');
    expect(lemmatizeCandidates('confidentiality')).toContain('confidential');
    expect(lemmatizeCandidates('darkness')).toContain('dark');
  });

  it('disambiguates POS based on sentence context without AI', () => {
    expect(
      inferWordPosInSentence('bank', 'sitting by her sister on the bank', ['noun', 'verb'])
    ).toBe('noun');
    expect(
      inferWordPosInSentence('tired', 'Alice was beginning to get very tired', ['adj', 'verb'])
    ).toBe('adj');
    expect(
      inferWordPosInSentence('run', 'she decided to run away', ['noun', 'verb'])
    ).toBe('verb');
  });

  it('detects mid-sentence capitalized proper nouns', () => {
    expect(isLikelyProperNoun('London', 'She travelled to London last spring.')).toBe(true);
    expect(isLikelyProperNoun('Alice', 'Alice was beginning to get tired.')).toBe(false);
  });
});
