import type { AppSettings } from '../types';

export const DEFAULT_APP_SETTINGS = {
  companyName: 'FinUchet',
  theme: 'BLUE',
  showCents: false,
  markupFromNetBuyPrice: false,
} as const satisfies AppSettings;

// В старых профилях цвет и формат сумм могут быть сохранены по отдельности.
export function withAppSettingsDefaults(settings?: Partial<AppSettings> | null): AppSettings {
  return {
    ...DEFAULT_APP_SETTINGS,
    ...settings,
    theme: settings?.theme ?? DEFAULT_APP_SETTINGS.theme,
    showCents: settings?.showCents ?? DEFAULT_APP_SETTINGS.showCents,
  };
}
