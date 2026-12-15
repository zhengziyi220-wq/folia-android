import type { TFunction } from 'i18next';
import type { PerfCheckSettings } from './perfCheckTypes';

// src/components/perfCheck/perfCheckText.ts
// How the check names a set of settings, the same in its progress card and its results.

/** The setting as a short label: canvas resolution as a percentage. */
export const settingLabels = (t: TFunction, settings: PerfCheckSettings): string[] => [
    t('perfCheck.scale', { percent: Math.round(settings.scale * 100) }),
];

/** The label in one line. */
export const settingsLine = (t: TFunction, settings: PerfCheckSettings): string => settingLabels(t, settings).join(t('perfCheck.listSeparator'));
