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
import { getSecondaryDisplayDiagnostics, requestSecondaryOverlayPermission, type SecondaryDisplayDiagnostics } from '../../../../services/androidSecondaryDisplay';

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
    androidSecondaryDisplay: option(ANDROID_SHELL, 'secondaryDisplay', 'options.secondaryDisplay'),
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
    const secondaryDisplayEnabled = useAndroidLayoutSettingsStore(state => state.secondaryDisplayEnabled);
    const setSecondaryDisplayEnabled = useAndroidLayoutSettingsStore(state => state.setSecondaryDisplayEnabled);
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
    const [secondaryDiag, setSecondaryDiag] = React.useState<SecondaryDisplayDiagnostics | null>(null);
    React.useEffect(() => {
        if (!IS_ANDROID_WEBVIEW) return;
        let alive = true;
        const read = () => { void getSecondaryDisplayDiagnostics().then(d => { if (alive) setSecondaryDiag(d); }); };
        read();
        const timer = window.setInterval(read, 2000);
        return () => { alive = false; window.clearInterval(timer); };
    }, [secondaryDisplayEnabled]);
    const secondaryDiagText = (() => {
        if (!secondaryDiag) return '副屏诊断：读取中…';
        const displays = secondaryDiag.displays ?? [];
        const secondary = displays.filter(d => d.id !== 0 && d.isValid);
        if (secondaryDiag.lastError) return `副屏诊断：失败 ${secondaryDiag.lastError}`;
        if (secondary.length === 0) return `副屏诊断：未检测到副屏（共 ${displays.length} 块屏）`;
        const names = secondary.map(d => `${d.name || '副屏'}#${d.id}`).join('、');
        if (!secondaryDiag.showing) return `副屏诊断：检测到 ${names}，未显示`;
        const detail = [
            secondaryDiag.windowSize ? `窗口 ${secondaryDiag.windowSize}` : '',
            secondaryDiag.jsReady ? '页面已就绪' : secondaryDiag.pageReady ? '页面已加载、JS 未就绪' : '页面加载中',
            secondaryDiag.placeholderVisible ? '占位层可见' : '',
            secondaryDiag.overlayActive ? '悬浮窗最上层' : secondaryDiag.overlayPermission ? '已授权悬浮窗' : '未授权悬浮窗，可能被盖住',
            secondaryDiag.jsError ? `JS错误 ${secondaryDiag.jsError}` : '',
            secondaryDiag.consoleError ? `控制台错误 ${secondaryDiag.consoleError}` : '',
        ].filter(Boolean).join('；');
        return `副屏诊断：已显示 ${names}（${detail}）`;
    })();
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
                    <Row option={O.androidSecondaryDisplay} hint={t('options.secondaryDisplayDesc')} note={secondaryDiagText}>
                        <Toggle checked={secondaryDisplayEnabled} onChange={setSecondaryDisplayEnabled} />
                    </Row>
                    <Row
                        sub
                        label="副屏强制最上层"
                        hint={secondaryDiag?.overlayPermission
                            ? '已授权悬浮窗权限，副屏显示在最上层，不被其他应用盖住。'
                            : '未授权悬浮窗权限，副屏可能被其他应用盖住。'}
                    >
                        {secondaryDiag?.overlayPermission ? (
                            <span className="text-xs text-[color:var(--st-t2)]">已授权</span>
                        ) : (
                            <Button variant="quiet" onClick={() => void requestSecondaryOverlayPermission()}>
                                点此授权
                            </Button>
                        )}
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
