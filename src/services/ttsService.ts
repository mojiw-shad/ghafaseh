import type { TtsAccent } from '../types/models';

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function hasEnglishTtsVoice(): boolean {
  if (!isTtsSupported()) return false;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return true; // Voices may load asynchronously
  return voices.some((v) => v.lang.toLowerCase().startsWith('en'));
}

export function speakEnglishWord(
  text: string,
  accent: TtsAccent = 'en-US',
  rate = 0.85
): boolean {
  if (!isTtsSupported() || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.trim());
    utter.lang = accent;
    utter.rate = Math.min(1.3, Math.max(0.5, rate));

    const voices = window.speechSynthesis.getVoices();
    const exactVoice = voices.find((v) => v.lang.toLowerCase() === accent.toLowerCase());
    const fallbackVoice = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    if (exactVoice || fallbackVoice) {
      utter.voice = exactVoice || fallbackVoice || null;
    }

    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}
