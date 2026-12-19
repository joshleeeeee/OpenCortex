import { useAppStore } from '../stores/useAppStore';
import { en } from './en';
import { type Messages, zh } from './zh';

export type LanguageMode = 'system' | 'zh-CN' | 'en';
export type ResolvedLanguage = 'zh-CN' | 'en';

export type { Messages };

const DICTIONARIES: Record<ResolvedLanguage, Messages> = {
  'zh-CN': zh,
  en,
};

export function resolveLanguage(mode: LanguageMode): ResolvedLanguage {
  if (mode === 'zh-CN' || mode === 'en') {
    return mode;
  }
  if (typeof navigator !== 'undefined') {
    const navLang = (navigator.language || '').toLowerCase();
    return navLang.startsWith('zh') ? 'zh-CN' : 'en';
  }
  return 'zh-CN';
}

export function applyLanguageToDocument(lang: ResolvedLanguage): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
}

export function getMessages(lang: ResolvedLanguage): Messages {
  return DICTIONARIES[lang] ?? zh;
}

export function formatMessage(
  template: string,
  vars: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
  );
}

export function useI18n() {
  const language = useAppStore((s) => s.language);
  const resolvedLanguage = useAppStore((s) => s.resolvedLanguage);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const toggleLanguage = useAppStore((s) => s.toggleLanguage);
  const messages = DICTIONARIES[resolvedLanguage];

  return {
    language,
    resolvedLanguage,
    messages,
    t: formatMessage,
    setLanguage,
    toggleLanguage,
  };
}
