/**
 * Pure English text normalizer, morphological lemmatizer + irregular table,
 * and lightweight rule-based POS tagger (no AI; Section 7.3 - 7.5).
 */

export type SimplePos = 'noun' | 'verb' | 'adj' | 'adv' | 'other';

const IRREGULAR_FORMS: Record<string, string> = {
  // Verbs
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  has: 'have', had: 'have', having: 'have',
  does: 'do', did: 'do', done: 'do', doing: 'do',
  goes: 'go', went: 'go', gone: 'go', going: 'go',
  says: 'say', said: 'say', saying: 'say',
  makes: 'make', made: 'make', making: 'make',
  gets: 'get', got: 'get', gotten: 'get', getting: 'get',
  knows: 'know', knew: 'know', known: 'know',
  takes: 'take', took: 'take', taken: 'take', taking: 'take',
  sees: 'see', saw: 'see', seen: 'see',
  comes: 'come', came: 'come', coming: 'come',
  thinks: 'think', thought: 'think',
  gives: 'give', gave: 'give', given: 'give',
  finds: 'find', found: 'find',
  tells: 'tell', told: 'tell',
  becomes: 'become', became: 'become',
  leaves: 'leave', left: 'leave',
  feels: 'feel', felt: 'feel',
  puts: 'put', putting: 'put',
  brings: 'bring', brought: 'bring',
  begins: 'begin', began: 'begin', begun: 'begin', beginning: 'begin',
  keeps: 'keep', kept: 'keep',
  holds: 'hold', held: 'hold',
  writes: 'write', wrote: 'write', written: 'write', writing: 'write',
  stands: 'stand', stood: 'stand',
  hears: 'hear', heard: 'hear',
  lets: 'let', letting: 'let',
  means: 'mean', meant: 'mean',
  sets: 'set', setting: 'set',
  meets: 'meet', met: 'meet',
  runs: 'run', ran: 'run', running: 'run',
  pays: 'pay', paid: 'pay',
  sits: 'sit', sat: 'sit', sitting: 'sit',
  speaks: 'speak', spoke: 'speak', spoken: 'speak',
  lies: 'lie', lay: 'lie', lain: 'lie', lying: 'lie',
  leads: 'lead', led: 'lead',
  reads: 'read',
  grows: 'grow', grew: 'grow', grown: 'grow',
  loses: 'lose', lost: 'lose',
  falls: 'fall', fell: 'fall', fallen: 'fall',
  sends: 'send', sent: 'send',
  builds: 'build', built: 'build',
  understands: 'understand', understood: 'understand',
  draws: 'draw', drew: 'draw', drawn: 'draw',
  breaks: 'break', broke: 'break', broken: 'break',
  spends: 'spend', spent: 'spend',
  cuts: 'cut', cutting: 'cut',
  rises: 'rise', rose: 'rise', risen: 'rise',
  drives: 'drive', drove: 'drive', driven: 'drive',
  buys: 'buy', bought: 'buy',
  wears: 'wear', wore: 'wear', worn: 'wear',
  chooses: 'choose', chose: 'choose', chosen: 'choose',
  seeks: 'seek', sought: 'seek',
  throws: 'throw', threw: 'throw', thrown: 'throw',
  catches: 'catch', caught: 'catch',
  teaches: 'teach', taught: 'teach',
  forgets: 'forget', forgot: 'forget', forgotten: 'forget',
  sleeps: 'sleep', slept: 'sleep',
  wakes: 'wake', woke: 'wake', woken: 'wake',
  sells: 'sell', sold: 'sell',
  fights: 'fight', fought: 'fight',
  flies: 'fly', flew: 'fly', flown: 'fly',
  sings: 'sing', sang: 'sing', sung: 'sing',
  swims: 'swim', swam: 'swim', swum: 'swim',
  drinks: 'drink', drank: 'drink', drunk: 'drink',
  eats: 'eat', ate: 'eat', eaten: 'eat',
  strikes: 'strike', struck: 'strike',
  steals: 'steal', stole: 'steal', stolen: 'steal',
  hides: 'hide', hid: 'hide', hidden: 'hide',
  shakes: 'shake', shook: 'shake', shaken: 'shake',
  rides: 'ride', rode: 'ride', ridden: 'ride',
  tears: 'tear', tore: 'tear', torn: 'tear',
  bears: 'bear', bore: 'bear', borne: 'bear',
  burns: 'burn', burnt: 'burn',
  dreams: 'dream', dreamt: 'dream',
  learns: 'learn', learnt: 'learn',
  lights: 'light', lit: 'light',
  springs: 'spring', sprang: 'spring', sprung: 'spring',
  // Irregular nouns & adjectives
  children: 'child',
  men: 'man',
  women: 'woman',
  people: 'person',
  teeth: 'tooth',
  feet: 'foot',
  mice: 'mouse',
  geese: 'goose',
  knives: 'knife',
  wives: 'wife',
  lives: 'life',
  leaves_n: 'leaf',
  shelves: 'shelf',
  daisies: 'daisy',
  better: 'good',
  best: 'good',
  worse: 'bad',
  worst: 'bad',
  further: 'far',
  furthest: 'far',
  tireder: 'tired',
  tiredest: 'tired',
};

export function normalizeEnglishToken(raw: string): string {
  return raw
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\uFB00/g, 'ff')
    .replace(/[\u2018\u2019\u201B`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/^\W+|\W+$/g, '')
    .replace(/'s$/i, '')
    .replace(/s'$/i, 's')
    .toLowerCase();
}

/**
 * Generates candidate lemmas in priority order for dictionary matching.
 */
export function lemmatizeCandidates(rawWord: string): string[] {
  const clean = normalizeEnglishToken(rawWord);
  if (!clean) return [];

  const candidates: string[] = [clean];
  const push = (w: string) => {
    if (w && w.length >= 2 && !candidates.includes(w)) candidates.push(w);
  };

  if (IRREGULAR_FORMS[clean]) {
    push(IRREGULAR_FORMS[clean]);
  }

  // -ies -> -y (studies -> study, stories -> story)
  if (clean.endsWith('ies') && clean.length > 4) {
    push(clean.slice(0, -3) + 'y');
  }
  // -ves -> -f / -fe (shelves -> shelf)
  if (clean.endsWith('ves') && clean.length > 4) {
    push(clean.slice(0, -3) + 'f');
    push(clean.slice(0, -3) + 'fe');
  }
  // -es -> '' or -e
  if (clean.endsWith('es') && clean.length > 3) {
    if (/(s|x|z|ch|sh)es$/.test(clean)) {
      push(clean.slice(0, -2));
    }
    push(clean.slice(0, -1));
  }
  // -s -> ''
  if (clean.endsWith('s') && !clean.endsWith('ss') && clean.length > 3) {
    push(clean.slice(0, -1));
  }
  // -ing
  if (clean.endsWith('ing') && clean.length > 5) {
    const stem = clean.slice(0, -3);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  // -ed
  if (clean.endsWith('ed') && clean.length > 4) {
    const stem = clean.slice(0, -2);
    push(stem);
    push(stem + 'e');
    if (clean.endsWith('ied')) push(clean.slice(0, -3) + 'y');
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  // -er / -est
  if (clean.endsWith('er') && clean.length > 4) {
    const stem = clean.slice(0, -2);
    push(stem);
    push(stem + 'e');
    if (clean.endsWith('ier')) push(clean.slice(0, -3) + 'y');
  }
  if (clean.endsWith('est') && clean.length > 5) {
    const stem = clean.slice(0, -3);
    push(stem);
    push(stem + 'e');
    if (clean.endsWith('iest')) push(clean.slice(0, -4) + 'y');
  }
  // -ly
  if (clean.endsWith('ly') && clean.length > 4) {
    push(clean.slice(0, -2));
    if (clean.endsWith('ily')) push(clean.slice(0, -3) + 'y');
    if (clean.endsWith('ally')) push(clean.slice(0, -4));
  }
  // -ity (e.g. confidentiality -> confidential, curiosity -> curious)
  if (clean.endsWith('ity') && clean.length > 5) {
    push(clean.slice(0, -3));
    push(clean.slice(0, -3) + 'e');
    if (clean.endsWith('ability')) push(clean.slice(0, -7) + 'able');
    if (clean.endsWith('ibility')) push(clean.slice(0, -7) + 'ible');
    if (clean.endsWith('iosity')) push(clean.slice(0, -6) + 'ious');
  }
  // -ness / -ment
  if (clean.endsWith('ness') && clean.length > 6) {
    push(clean.slice(0, -4));
    if (clean.endsWith('iness')) push(clean.slice(0, -5) + 'y');
  }
  if (clean.endsWith('ment') && clean.length > 6) {
    push(clean.slice(0, -4));
  }

  return candidates;
}

const DETERMINERS = new Set(['a', 'an', 'the', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'this', 'that', 'these', 'those', 'some', 'any', 'no', 'every', 'each']);
const AUX_VERBS = new Set(['is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must', 'to']);
const ADVERB_MODIFIERS = new Set(['very', 'quite', 'so', 'too', 'really', 'extremely', 'rather', 'almost', 'nearly']);
const PREPOSITIONS = new Set(['in', 'on', 'at', 'by', 'for', 'from', 'with', 'to', 'of', 'into', 'onto', 'upon', 'under', 'over', 'through', 'between', 'among']);

/**
 * Rule-based contextual POS tagger (no AI; Section 7.5).
 */
export function inferWordPosInSentence(
  word: string,
  sentence: string,
  availablePosKeys: string[] = []
): SimplePos {
  const clean = normalizeEnglishToken(word);
  if (!clean) return 'other';

  const tokens = sentence
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const idx = tokens.findIndex((t) => normalizeEnglishToken(t) === clean);
  const prev = idx > 0 ? tokens[idx - 1] : '';
  const next = idx >= 0 && idx < tokens.length - 1 ? tokens[idx + 1] : '';

  let guessed: SimplePos = 'other';

  if (clean.endsWith('ly')) {
    guessed = 'adv';
  } else if (prev === 'to' || AUX_VERBS.has(prev)) {
    // e.g. "getting very tired" -> after 'very' is adj; after 'to' is verb
    if (prev === 'to' || !ADVERB_MODIFIERS.has(prev)) {
      guessed = (prev === 'is' || prev === 'was' || prev === 'get' || prev === 'got' || prev === 'become' || prev === 'feel') && availablePosKeys.includes('adj')
        ? 'adj'
        : 'verb';
    }
  } else if (ADVERB_MODIFIERS.has(prev)) {
    guessed = 'adj';
  } else if (DETERMINERS.has(prev)) {
    // "the bank of..." -> noun; "the red book" -> adj if followed by noun
    guessed = PREPOSITIONS.has(next) || !next ? 'noun' : availablePosKeys.includes('adj') && !availablePosKeys.includes('noun') ? 'adj' : 'noun';
  } else if (PREPOSITIONS.has(prev)) {
    guessed = 'noun';
  } else if (clean.endsWith('ing') || clean.endsWith('ed')) {
    guessed = availablePosKeys.includes('adj') && DETERMINERS.has(prev) ? 'adj' : 'verb';
  } else if (clean.endsWith('tion') || clean.endsWith('ment') || clean.endsWith('ness') || clean.endsWith('ity')) {
    guessed = 'noun';
  } else if (clean.endsWith('ous') || clean.endsWith('ful') || clean.endsWith('less') || clean.endsWith('able') || clean.endsWith('ible')) {
    guessed = 'adj';
  }

  if (guessed !== 'other' && availablePosKeys.length > 0 && !availablePosKeys.includes(guessed)) {
    // Fall back to first available structured POS
    const priority: SimplePos[] = ['noun', 'verb', 'adj', 'adv', 'other'];
    for (const p of priority) {
      if (availablePosKeys.includes(p)) return p;
    }
  }
  return guessed;
}

export function isLikelyProperNoun(rawWord: string, sentence: string): boolean {
  const trimmed = rawWord.replace(/^[^\w]+|[^\w]+$/g, '');
  if (!trimmed || !/^[A-Z][a-zA-Z'-]+$/.test(trimmed)) return false;
  // Check if it's at the very start of the sentence
  const sTrimmed = sentence.trim().replace(/^["'(\[\u201C\u2018]+/, '');
  if (sTrimmed.startsWith(trimmed)) return false;
  return true;
}
