import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAndroidLayoutSettingsStore } from '../../../../stores/useAndroidLayoutSettingsStore';
import { IS_ANDROID_WEBVIEW } from '../../../../utils/platform';
import type { AppLanguagePreference } from '../../../../i18n/config';
import { useAudioSettingsStore } from '../../../../stores/useAudioSettingsStore';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { useSettingsModalStore } from '../../../../stores/useSettingsModalStore';
import { Button, Group, Row, Segmented, Select, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { FoundUpdateRow } from './FoundUpdateRow';
import { ChinaDrivesRow } from './ChinaDrivesRow';
import AnalysisModelsGroup from './AnalysisModelsGroup';
import { useSettingsPage } from './settingsPageContext';
import { useAppUpdateStore } from '../../../../stores/useAppUpdateStore';

// src/components/modal/settings/pages/GeneralPage.tsx
// The 通用 page: the interface language, what the app does when it starts, and the desktop
// app's update check (with the new version, once one is found).

const LANGUAGE: SettingsGroupDef = { id: 'languageSettings', titleKey: 'options.languageSettings' };
const LAUNCH: SettingsGroupDef = { id: 'labWindowAndTools', titleKey: 'options.settingsHeadingLaunch' };
const UPDATE: SettingsGroupDef = { id: 'updateCheck', titleKey: 'options.updateCheck' };
// Android 外壳：只有 Capacitor WebView 里这些开关才有意义（桌面上整组不渲染）。
const ANDROID_SHELL: SettingsGroupDef = { id: 'androidShell', titleKey: 'options.settingsHeadingAndroid' };

const O = {
    language: option(LANGUAGE, 'appLanguage', 'options.appLanguage'),
    autoPlay: option(LAUNCH, 'autoPlayOnLaunch', 'options.autoPlayOnLaunch'),
    androidUpdatePrompt: option(UPDATE, 'appUpdatePromptEnabled', 'appUpdate.promptEnabled'),
    androidAdaptiveDisplay: option(ANDROID_SHELL, 'adaptiveDisplay', 'options.adaptiveDisplay'),
    androidKeepScreenOn: option(ANDROID_SHELL, 'keepScreenOn', 'options.keepScreenOn'),
    androidPhoneFit: option(ANDROID_SHELL, 'phoneFit', 'options.phoneFit'),
    androidOrientation: option(ANDROID_SHELL, 'orientationFit', 'options.orientationFit'),
    androidNativeStage: option(ANDROID_SHELL, 'nativeStage', 'options.nativeStage'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const GeneralPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const { isElectron, viewProps } = useSettingsPage();
    const update = viewProps.desktop.model;
    const { updateStatus } = update;
    // Android 移植：这几个设置只有原生壳里有效，桌面上组件自己返回 null。
    // Android 外壳的设置：store 里的三个开关 + 原生「自适应分辨率」（插件状态）。

    const keepScreenOnEnabled = useAndroidLayoutSettingsStore(state => state.keepScreenOnEnabled);
    const setKeepScreenOnEnabled = useAndroidLayoutSettingsStore(state => state.setKeepScreenOnEnabled);
    const phoneFitEnabled = useAndroidLayoutSettingsStore(state => state.phoneFitEnabled);
    const setPhoneFitEnabled = useAndroidLayoutSettingsStore(state => state.setPhoneFitEnabled);
    const phoneFitOrientation = useAndroidLayoutSettingsStore(state => state.phoneFitOrientation);
    const setPhoneFitOrientation = useAndroidLayoutSettingsStore(state => state.setPhoneFitOrientation);
    const nativeStageEnabled = useDesktopSettingsStore(state => state.nativeStageEnabled);
    const setNativeStageEnabled = useDesktopSettingsStore(state => state.handleToggleNativeStage);
    const appUpdateStatus = useAppUpdateStore(state => state.status);
    const appUpdateManualResult = useAppUpdateStore(state => state.manualResult);
    const appUpdatePromptEnabled = useAppUpdateStore(state => state.promptEnabled);
    const setAppUpdatePromptEnabled = useAppUpdateStore(state => state.setPromptEnabled);
    const checkAppUpdate = useAppUpdateStore(state => state.check);
    const appUpdateLabel = appUpdateStatus === 'checking'
        ? t('appUpdate.checking')
        : appUpdateManualResult === 'up-to-date'
            ? t('appUpdate.upToDate')
            : appUpdateManualResult === 'failed'
                ? t('appUpdate.checkFailed')
                : t('appUpdate.checkNow');
    const [adaptiveDisplayEnabled, setAdaptiveDisplayEnabled] = React.useState(false);
    React.useEffect(() => {
        if (!IS_ANDROID_WEBVIEW) return;
        const plugin = (window as unknown as { Capacitor?: { Plugins?: { FoliaNative?: {
            getAdaptiveLayout?: () => Promise<{ enabled?: boolean }>;
        } } } }).Capacitor?.Plugins?.FoliaNative;
        void plugin?.getAdaptiveLayout?.().then(result => setAdaptiveDisplayEnabled(Boolean(result?.enabled))).catch(() => undefined);
    }, []);
    const toggleAdaptiveDisplay = async (next: boolean) => {
        setAdaptiveDisplayEnabled(next);
        const plugin = (window as unknown as { Capacitor?: { Plugins?: { FoliaNative?: {
            setAdaptiveLayout?: (options: { enabled: boolean }) => Promise<unknown>;
        } } } }).Capacitor?.Plugins?.FoliaNative;
        try { await plugin?.setAdaptiveLayout?.({ enabled: next }); } catch (error) {
            console.warn('[Settings] adaptive-display:set-failed', error);
            setAdaptiveDisplayEnabled(!next);
        }
    };
    const languagePreference = useSettingsModalStore(state => state.appLanguagePreference);
    const setLanguagePreference = useSettingsModalStore(state => state.handleSetAppLanguagePreference);
    const autoPlay = useAudioSettingsStore(state => state.autoPlayOnLaunch);
    const setAutoPlay = useAudioSettingsStore(state => state.handleToggleAutoPlayOnLaunch);

    const resolvedLanguage = i18n.resolvedLanguage;
    const resolvedLanguageLabel = resolvedLanguage === 'zh-TW'
        ? t('options.appLanguageZhTW')
        : resolvedLanguage?.startsWith('zh')
            ? t('options.appLanguageZhCN')
            : resolvedLanguage === 'in' || resolvedLanguage?.startsWith('id')
                ? t('options.appLanguageInID')
                : resolvedLanguage === 'vi'
                    ? t('options.appLanguageViVN')
                    : t('options.appLanguageEnUS');

    return (
        <>
            <Group def={LANGUAGE} bare>
                <Row
                    option={O.language}
                    hint={languagePreference === 'system' ? t('options.appLanguageSystemHint', { language: resolvedLanguageLabel }) : undefined}
                >
                    <Select<AppLanguagePreference>
                        value={languagePreference}
                        options={[
                            { value: 'system', label: t('options.appLanguageSystem') },
                            { value: 'zh-CN', label: t('options.appLanguageZhCN') },
                            { value: 'zh-TW', label: t('options.appLanguageZhTW') },
                            { value: 'en', label: t('options.appLanguageEnUS') },
                            { value: 'in', label: t('options.appLanguageInID') },
                            { value: 'vi', label: t('options.appLanguageViVN') },
                        ]}
                        onChange={preference => void setLanguagePreference(preference)}
                    />
                </Row>
            </Group>

            <Group def={LAUNCH}>
                <Row option={O.autoPlay} hint={t('options.autoPlayOnLaunchDesc')} note={t('options.autoPlayOnLaunchDescSub')}>
                    <Toggle checked={autoPlay} onChange={setAutoPlay} />
                </Row>
            </Group>

            {/* Android 外壳：与上游设置页同一套 Group/Row 控件，桌面上整组不渲染。 */}
            {IS_ANDROID_WEBVIEW && (
                <Group def={ANDROID_SHELL}>
                    <Row option={O.androidAdaptiveDisplay} hint={t('options.adaptiveDisplayDesc')}>
                        <Toggle checked={adaptiveDisplayEnabled} onChange={next => void toggleAdaptiveDisplay(next)} />
                    </Row>

                    <Row option={O.androidKeepScreenOn} hint={t('options.keepScreenOnDesc')}>
                        <Toggle checked={keepScreenOnEnabled} onChange={setKeepScreenOnEnabled} />
                    </Row>
                    <Row option={O.androidPhoneFit} hint={t('options.phoneFitDesc')}>
                        <Toggle checked={phoneFitEnabled} onChange={setPhoneFitEnabled} />
                    </Row>
                    <Row option={O.androidNativeStage} hint={t('options.nativeStageDesc')} note={t('options.nativeStageDescSub')}>
                        <Toggle checked={nativeStageEnabled} onChange={setNativeStageEnabled} />
                    </Row>
                    <AnalysisModelsGroup />
                    {phoneFitEnabled && (
                        <Row option={O.androidOrientation} hint={t('options.orientationFitDesc')}>
                            <Segmented
                                value={phoneFitOrientation}
                                options={[
                                    { value: 'portrait', label: t('options.orientationPortrait') },
                                    { value: 'landscape', label: t('options.orientationLandscape') },
                                ]}
                                onChange={setPhoneFitOrientation}
                            />
                        </Row>
                    )}
                </Group>
            )}
            {(isElectron || IS_ANDROID_WEBVIEW) && (
                <Group
                    def={UPDATE}
                    action={(
                        <Button
                            variant="quiet"
                            icon={RefreshCw}
                            onClick={() => void (isElectron ? update.onCheckForUpdates() : checkAppUpdate(true))}
                            disabled={isElectron
                                ? (!updateStatus?.updateCheckSupported || updateStatus?.status === 'checking')
                                : appUpdateStatus === 'checking'}
                        >
                            {isElectron ? update.updateBadgeLabel : appUpdateLabel}
                        </Button>
                    )}
                    foot={isElectron ? t('options.updateCheckGithubNotice') : t('appUpdate.checkNowHint')}
                >
                    {isElectron ? <>
                        <FoundUpdateRow />
                        <ChinaDrivesRow />
                    </> : <Row option={O.androidUpdatePrompt} hint={t('appUpdate.promptEnabledDesc')}>
                        <Toggle checked={appUpdatePromptEnabled} onChange={setAppUpdatePromptEnabled} />
                    </Row>}
                </Group>
            )}
        </>
    );
};

export default GeneralPage;
