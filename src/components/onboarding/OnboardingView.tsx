import React, { useState } from 'react';
import { BookOpen, Globe, Sparkles, Trophy } from 'lucide-react';
import { useAppStore, useT } from '../../store/useAppStore';

export const OnboardingView: React.FC = () => {
  const [step, setStep] = useState(0);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const settings = useAppStore((s) => s.settings);
  const { t } = useT();

  const slides = [
    {
      title: t.onboarding.slide1Title,
      body: t.onboarding.slide1Body,
      icon: BookOpen,
      illustration: (
        <svg viewBox="0 0 220 140" className="w-52 h-36 mx-auto">
          <rect x="20" y="20" width="180" height="92" rx="12" fill="#4A3022" />
          <rect x="38" y="36" width="22" height="68" rx="4" fill="#C0502F" />
          <rect x="64" y="28" width="26" height="76" rx="4" fill="#6E8B6F" />
          <rect x="94" y="40" width="20" height="64" rx="4" fill="#E0A33A" />
          <rect x="118" y="32" width="24" height="72" rx="4" fill="#5B7C99" />
          <rect x="148" y="35" width="22" height="69" rx="4" fill="#A9714B" />
          <rect x="14" y="104" width="192" height="14" rx="5" fill="#8B5A3C" />
        </svg>
      ),
    },
    {
      title: t.onboarding.slide2Title,
      body: t.onboarding.slide2Body,
      icon: Sparkles,
      illustration: (
        <svg viewBox="0 0 220 140" className="w-52 h-36 mx-auto">
          <rect x="25" y="18" width="170" height="104" rx="12" fill="#FFFBF3" stroke="#E6D8BF" strokeWidth="2" />
          <rect x="44" y="44" width="60" height="8" rx="4" fill="#E6D8BF" />
          <rect x="112" y="34" width="46" height="18" rx="5" fill="#FFFBF3" stroke="#C0502F" strokeWidth="1.5" />
          <text x="135" y="46" textAnchor="middle" fill="#A84327" fontSize="10" fontWeight="600">خسته</text>
          <rect x="112" y="56" width="46" height="6" rx="3" fill="#3B2A20" opacity="0.65" />
          <line x1="112" y1="66" x2="158" y2="66" stroke="#E5484D" strokeOpacity="0.55" strokeWidth="2" strokeLinecap="round" />
          <rect x="44" y="80" width="132" height="7" rx="3.5" fill="#E6D8BF" />
          <rect x="44" y="96" width="98" height="7" rx="3.5" fill="#E6D8BF" />
        </svg>
      ),
    },
    {
      title: t.onboarding.slide3Title,
      body: t.onboarding.slide3Body,
      icon: Trophy,
      illustration: (
        <svg viewBox="0 0 220 140" className="w-52 h-36 mx-auto">
          <circle cx="110" cy="60" r="36" fill="#E0A33A" />
          <circle cx="110" cy="60" r="29" fill="none" stroke="#FFFBF3" strokeWidth="2" />
          <path d="M110 42l5 10 11 2-8 8 2 11-10-5-10 5 2-11-8-8 11-2z" fill="none" stroke="#FFFBF3" strokeWidth="2.2" />
          <rect x="50" y="110" width="120" height="10" rx="5" fill="#E6D8BF" />
          <rect x="50" y="110" width="84" height="10" rx="5" fill="#6E8B6F" />
        </svg>
      ),
    },
  ];

  const finishLocal = async () => {
    await updateSettings({ onboardingCompleted: true });
  };

  return (
    <div className="min-h-dvh bg-paper flex flex-col items-center justify-between p-6 max-w-lg mx-auto">
      <div className="w-full flex items-center justify-between">
        <button
          type="button"
          onClick={() =>
            updateSettings({ language: settings.language === 'fa' ? 'en' : 'fa' })
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-chip border border-line text-sm text-ink-2 hover:bg-paper-2 min-h-[44px]"
        >
          <Globe className="w-4 h-4" />
          <span>{settings.language === 'fa' ? 'English' : 'فارسی'}</span>
        </button>

        <button
          type="button"
          onClick={finishLocal}
          className="text-sm text-ink-2 hover:text-ink px-3 py-2 min-h-[44px]"
        >
          {t.onboarding.skip}
        </button>
      </div>

      <div className="w-full text-center space-y-6 my-auto py-6">
        <div className="bg-card border border-line rounded-card p-6 shadow-card">
          {slides[step].illustration}
          <h1 className="text-xl font-bold text-ink mt-4">{slides[step].title}</h1>
          <p className="text-sm text-ink-2 mt-3 leading-relaxed">{slides[step].body}</p>
        </div>

        <div className="flex items-center justify-center gap-2">
          {slides.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setStep(idx)}
              className={`h-2.5 rounded-full transition-all ${
                idx === step ? 'w-7 bg-primary' : 'w-2.5 bg-line'
              }`}
              aria-label={`Slide ${idx + 1}`}
            />
          ))}
        </div>
      </div>

      <div className="w-full space-y-3 pb-safe">
        {step < slides.length - 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => s + 1)}
            className="w-full h-12 rounded-full bg-primary text-white font-semibold shadow-subtle active:scale-[0.98] transition-transform"
          >
            {t.onboarding.next}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={finishLocal}
              className="w-full h-12 rounded-full bg-primary text-white font-semibold shadow-subtle active:scale-[0.98] transition-transform"
            >
              {t.onboarding.startLocal}
            </button>
            <button
              type="button"
              onClick={async () => {
                await updateSettings({ onboardingCompleted: true });
                setAuthModalOpen(true);
              }}
              className="w-full h-12 rounded-full border-[1.5px] border-primary text-primary-text font-semibold hover:bg-primary/5"
            >
              {t.onboarding.signInAccount}
            </button>
            <p className="text-xs text-ink-3 text-center leading-relaxed">
              {t.onboarding.localHint}
            </p>
          </>
        )}
      </div>
    </div>
  );
};
