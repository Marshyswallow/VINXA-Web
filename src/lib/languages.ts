export interface LanguageOption {
  code: string;
  label: string;
  streamingSupported: boolean;
}

/** Idiomes principals compatibles amb AssemblyAI Streaming v3 i notes. */
export const LIVE_LANGUAGES: readonly LanguageOption[] = [
  { code: "ca", label: "Català (ca)", streamingSupported: true },
  { code: "es", label: "Español (es)", streamingSupported: true },
  { code: "en", label: "English (en)", streamingSupported: true },
  { code: "fr", label: "Français (fr)", streamingSupported: true },
  { code: "de", label: "Deutsch (de)", streamingSupported: true },
  { code: "it", label: "Italiano (it)", streamingSupported: true },
  { code: "pt", label: "Português (pt)", streamingSupported: true },
  { code: "nl", label: "Nederlands (nl)", streamingSupported: true },
  { code: "ja", label: "日本語 (ja)", streamingSupported: true },
  { code: "ko", label: "한국어 (ko)", streamingSupported: true },
  { code: "zh", label: "中文 (zh)", streamingSupported: true },
  { code: "eu", label: "Euskara (eu · només batch)", streamingSupported: false },
  { code: "gl", label: "Galego (gl · només batch)", streamingSupported: false },
];

export function isStreamingLanguage(code: string): boolean {
  return LIVE_LANGUAGES.some(
    (l) => l.code === code && l.streamingSupported
  );
}
