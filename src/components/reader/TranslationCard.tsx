import React, { useState } from 'react';
import {
  BookmarkCheck,
  Edit3,
  ExternalLink,
  Flag,
  Globe,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { reportWrongMeaning } from '../../db/sync';
import {
  saveUserMeaningOverride,
  type LookupResult,
  type SentenceLookupResult,
} from '../../engines/dictionaryEngine';
import { hasEnglishTtsVoice, speakEnglishWord } from '../../services/ttsService';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Annotation } from '../../types/models';

interface TranslationCardProps {
  annotation: Annotation;
  lookup: LookupResult | null;
  sentenceResult: SentenceLookupResult | null;
  isSavedInVocab: boolean;
  onClose: () => void;
  onSelectMeaning: (newMeaning: string) => Promise<void>;
  onSaveToVocab: (meaning: string) => Promise<void>;
  onRetryOnline: () => Promise<void>;
  onDeleteTranslation: (alsoDeleteVocab: boolean) => Promise<void>;
}

const POS_LABELS: Record<string, { fa: string; en: string }> = {
  noun: { fa: 'اسم', en: 'Noun' },
  verb: { fa: 'فعل', en: 'Verb' },
  adj: { fa: 'صفت', en: 'Adj' },
  adv: { fa: 'قید', en: 'Adv' },
  prep: { fa: 'حرف اضافه', en: 'Prep' },
  conj: { fa: 'حرف ربط', en: 'Conj' },
  pron: { fa: 'ضمیر', en: 'Pron' },
  phrase: { fa: 'عبارت', en: 'Phrase' },
  other: { fa: 'معنی', en: 'Meaning' },
};

export const TranslationCard: React.FC<TranslationCardProps> = ({
  annotation,
  lookup,
  sentenceResult,
  isSavedInVocab,
  onClose,
  onSelectMeaning,
  onSaveToVocab,
  onRetryOnline,
  onDeleteTranslation,
}) => {
  const settings = useAppStore((s) => s.settings);
  const userId = useAppStore((s) => s.userId);
  const showToast = useAppStore((s) => s.showToast);
  const { t, lang } = useT();

  const [editing, setEditing] = useState(false);
  const [customMeaning, setCustomMeaning] = useState(annotation.label_fa || '');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [reporting, setReporting] = useState(false);
  const [reportText, setReportText] = useState('');
  const [alsoDeleteVocab, setAlsoDeleteVocab] = useState(false);

  const wordText = annotation.text || lookup?.word || '';
  const isSentence = wordText.trim().split(/\s+/).length > 6;
  const voiceAvailable = hasEnglishTtsVoice();

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = customMeaning.trim();
    if (!val) return;
    if (lookup?.lemma) {
      await saveUserMeaningOverride(lookup.lemma, lookup.matchedPos, val);
    }
    await onSelectMeaning(val);
    setEditing(false);
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportText.trim()) return;
    if (userId !== 'local' && navigator.onLine) {
      await reportWrongMeaning({
        word: wordText,
        currentMeaning: annotation.label_fa || '',
        suggestedMeaning: reportText.trim(),
      }).catch(() => {});
    }
    showToast({ message: t.translate.reportedThanks });
    setReporting(false);
    setReportText('');
  };

  const posEntries = lookup ? Object.entries(lookup.posMeanings) : [];

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed bottom-0 inset-x-0 md:inset-x-auto md:bottom-6 md:end-6 md:w-[420px] z-40 bg-card border-t md:border border-line rounded-t-sheet md:rounded-card shadow-float p-5 pb-safe max-h-[65dvh] overflow-y-auto"
      role="region"
      aria-label={t.translate.translate}
    >
      <div className="w-9 h-1 rounded-full bg-line mx-auto mb-3 md:hidden" />

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3
              className="font-serif text-xl font-bold text-ink ltr-isolate"
              dir="ltr"
            >
              {wordText}
            </h3>
            {lookup?.ipa && (
              <span className="text-xs text-ink-3 font-mono ltr-isolate" dir="ltr">
                {lookup.ipa}
              </span>
            )}
            <button
              type="button"
              disabled={!voiceAvailable}
              onClick={() => speakEnglishWord(wordText, settings.ttsAccent, settings.ttsRate)}
              title={voiceAvailable ? t.translate.pronounce : t.translate.noTtsVoice}
              className="p-1.5 rounded-full bg-paper-2 text-ink-2 hover:text-primary disabled:opacity-40"
              aria-label={t.translate.pronounce}
            >
              <Volume2 className="w-4 h-4" />
            </button>
          </div>

          {lookup && lookup.lemma && lookup.lemma.toLowerCase() !== wordText.toLowerCase() && (
            <p className="text-xs text-ink-2 mt-0.5">
              {t.translate.rootLabel}{' '}
              <span className="font-serif font-semibold ltr-isolate">{lookup.lemma}</span>
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 text-ink-3 hover:text-ink rounded-full shrink-0"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Sentence Translation Mode (Section 7.6 Non-AI 3 layers) */}
      {isSentence && (
        <div className="mt-3 space-y-3">
          {sentenceResult?.translatedFa ? (
            <div className="bg-paper-2 rounded-card p-3 text-sm text-ink leading-relaxed">
              {sentenceResult.translatedFa}
            </div>
          ) : (
            <div className="bg-paper-2 rounded-card p-3 space-y-2">
              <p className="text-xs font-semibold text-ink-2">{t.translate.sentenceGuide}</p>
              <div className="flex flex-wrap gap-1.5">
                {sentenceResult?.keywords.map((kw, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-chip bg-card border border-line text-xs"
                  >
                    <span className="font-serif text-ink ltr-isolate">{kw.word}</span>
                    <span className="text-primary-text">{kw.meaning}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <a
            href={`https://translate.google.com/?sl=en&tl=fa&text=${encodeURIComponent(
              wordText
            )}&op=translate`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-sky hover:underline"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{t.translate.openInGoogleTranslate}</span>
          </a>
        </div>
      )}

      {/* Word / Phrase Meanings */}
      {!isSentence && (
        <div className="mt-3 space-y-3">
          {lookup?.source === 'online-cached' && (
            <span className="inline-flex items-center gap-1 text-[11px] text-sage bg-sage/10 px-2 py-0.5 rounded-full">
              <Globe className="w-3 h-3" />
              {t.translate.onlineCachedBadge}
            </span>
          )}

          {posEntries.length > 0 ? (
            <div className="space-y-2">
              {posEntries.map(([posKey, meanings]) => {
                if (!meanings.length) return null;
                const expanded = expandedGroups[posKey];
                const visible = expanded ? meanings : meanings.slice(0, 3);
                const posTitle = POS_LABELS[posKey]?.[lang] || posKey;

                return (
                  <div key={posKey} className="text-sm">
                    <span className="text-xs font-bold text-ink-2 me-2">{posTitle}:</span>
                    <div className="inline-flex flex-wrap gap-1.5 mt-1">
                      {visible.map((m) => {
                        const selected = annotation.label_fa === m;
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={async () => {
                              if (lookup?.lemma) {
                                await saveUserMeaningOverride(lookup.lemma, posKey, m);
                              }
                              await onSelectMeaning(m);
                            }}
                            className={`px-2.5 py-1 rounded-chip text-xs transition-colors border ${
                              selected
                                ? 'bg-primary text-white border-primary font-semibold'
                                : 'bg-paper-2 text-ink border-line hover:border-primary'
                            }`}
                          >
                            {m}
                          </button>
                        );
                      })}
                      {meanings.length > 3 && !expanded && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroups((p) => ({ ...p, [posKey]: true }))
                          }
                          className="text-xs text-primary-text px-1.5 py-1 hover:underline"
                        >
                          {t.translate.moreMeanings}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-paper-2 border border-line rounded-card p-3 space-y-2">
              <p className="text-xs text-ink-2">
                {lookup?.isProperNoun
                  ? t.translate.properNounHint
                  : lookup?.needsFullDictOffline
                    ? t.translate.needFullDictOffline
                    : t.translate.notFound}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="text-xs text-primary-text font-semibold hover:underline"
                >
                  {lookup?.isProperNoun ? t.translate.addMeaningAnyway : t.translate.editMeaning}
                </button>
                {settings.onlineFallbackEnabled && navigator.onLine && (
                  <button
                    type="button"
                    onClick={onRetryOnline}
                    className="text-xs text-sky font-semibold hover:underline"
                  >
                    {t.translate.tryOnlineLookup}
                  </button>
                )}
              </div>
              <div className="flex gap-3 pt-1 text-xs">
                <a
                  href={`https://en.wiktionary.org/wiki/${encodeURIComponent(wordText.toLowerCase())}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>{t.translate.openInWiktionary}</span>
                </a>
                <a
                  href={`https://translate.google.com/?sl=en&tl=fa&text=${encodeURIComponent(wordText)}&op=translate`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>{t.translate.openInGoogleTranslate}</span>
                </a>
              </div>
            </div>
          )}

          {/* Phrasal Verbs / Idioms */}
          {lookup?.phrases && lookup.phrases.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {lookup.phrases.slice(0, 3).map((p, idx) => (
                <div
                  key={idx}
                  className="text-xs bg-paper-2 border border-line rounded-chip px-2.5 py-1"
                >
                  <span className="font-serif font-semibold ltr-isolate me-1.5">{p.t}:</span>
                  <span className="text-ink-2">{p.fa}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Manual Meaning Editor */}
      {editing && (
        <form onSubmit={handleSaveCustom} className="mt-3 flex gap-2">
          <input
            type="text"
            autoFocus
            value={customMeaning}
            onChange={(e) => setCustomMeaning(e.target.value)}
            placeholder={t.translate.writeMeaningPlaceholder}
            className="flex-1 h-10 px-3 rounded-chip bg-paper-2 border border-primary text-sm text-ink"
          />
          <button
            type="submit"
            className="px-4 h-10 rounded-full bg-primary text-white text-xs font-semibold"
          >
            {t.shelf.save}
          </button>
        </form>
      )}

      {/* Context Sentence */}
      {annotation.note && !isSentence && (
        <p className="mt-3 text-xs text-ink-2 italic font-serif bg-paper-2/60 rounded-chip p-2.5 ltr-isolate" dir="ltr">
          {annotation.note}
        </p>
      )}

      {/* Report Wrong Meaning Inline Form */}
      {reporting && (
        <form onSubmit={handleReportSubmit} className="mt-3 flex gap-2">
          <input
            type="text"
            autoFocus
            value={reportText}
            onChange={(e) => setReportText(e.target.value)}
            placeholder={t.translate.writeMeaningPlaceholder}
            className="flex-1 h-9 px-3 rounded-chip bg-paper-2 border border-line text-xs"
          />
          <button
            type="submit"
            className="px-3 h-9 rounded-full bg-sky text-white text-xs font-semibold"
          >
            {t.shelf.save}
          </button>
        </form>
      )}

      {/* Bottom Actions */}
      <div className="mt-4 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3">
          {isSavedInVocab ? (
            <span className="inline-flex items-center gap-1 text-sage font-semibold">
              <BookmarkCheck className="w-4 h-4" />
              <span>{t.translate.savedToVocab}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onSaveToVocab(annotation.label_fa || lookup?.primaryMeaning || '')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-sage text-white font-semibold"
            >
              {t.translate.addToVocab}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-ink-2">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="p-1.5 hover:text-ink"
            title={t.translate.editMeaning}
          >
            <Edit3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setReporting((v) => !v)}
            className="p-1.5 hover:text-ink"
            title={t.translate.reportWrongMeaning}
          >
            <Flag className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-1.5">
            {isSavedInVocab && (
              <label className="inline-flex items-center gap-1 text-[11px] text-ink-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoDeleteVocab}
                  onChange={(e) => setAlsoDeleteVocab(e.target.checked)}
                  className="accent-danger"
                />
                <span>{t.translate.removeFromVocabToo}</span>
              </label>
            )}
            <button
              type="button"
              onClick={() => onDeleteTranslation(alsoDeleteVocab)}
              className="p-1.5 text-danger hover:bg-danger/10 rounded-full"
              title={t.translate.removeTranslation}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
