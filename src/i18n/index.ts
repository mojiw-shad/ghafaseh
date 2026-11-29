import { fa } from './fa';
import { en } from './en';
import { formatDigits, type Translations } from './types';
import type { DigitStyle, Language } from '../types/models';

export { formatDigits, type Translations };

export function getTranslations(lang: Language): Translations {
  return lang === 'en' ? en : fa;
}

export function interpolate(
  template: string,
  vars: Record<string, string | number>,
  lang: Language = 'fa',
  digitStyle: DigitStyle = 'auto'
): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    const val = vars[key];
    if (val === undefined) return '';
    return typeof val === 'number' ? formatDigits(val, lang, digitStyle) : String(val);
  });
}
