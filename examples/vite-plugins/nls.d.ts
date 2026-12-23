import type { Plugin, UserConfig } from 'vite';

type EsbuildPlugin = NonNullable<
  NonNullable<
    NonNullable<UserConfig['optimizeDeps']>['esbuildOptions']
  >['plugins']
>[number];

export interface MonacoNlsOptions {
  locale?: string;
  localeData?: Record<string, unknown>;
}

export declare const Languages: {
  bg: string;
  cs: string;
  de: string;
  en_gb: string;
  es: string;
  fr: string;
  hu: string;
  id: string;
  it: string;
  ja: string;
  ko: string;
  nl: string;
  pl: string;
  ps: string;
  pt_br: string;
  ru: string;
  tr: string;
  uk: string;
  zh_hans: string;
  zh_hant: string;
};

export declare function esbuildPluginMonacoEditorNls(
  options?: MonacoNlsOptions,
): EsbuildPlugin;

export default function monacoEditorNlsPlugin(
  options?: MonacoNlsOptions,
): Plugin;
