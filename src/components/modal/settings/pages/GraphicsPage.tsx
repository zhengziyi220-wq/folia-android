import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import ConfirmDialog from '../../../shared/ConfirmDialog';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { useThemeSettingsStore } from '../../../../stores/useThemeSettingsStore';
import { useVisualizerSettingsStore } from '../../../../stores/useVisualizerSettingsStore';
import { LYRIC_RENDER_SCALES } from '../../../../utils/lyricRenderQuality';
import { lyricRenderScaleChoices } from '../../../visualizer/renderQuality/LyricRenderQualityRows';
import { NATIVE_BLUR_SUPPORTED } from '../../../../utils/nativeBlurSupport';
import { openPerfCheck } from '../../../perfCheck/openPerfCheck';
import { IS_ANDROID_WEBVIEW } from '../../../../utils/platform';
import { Button, Group, Row, Segmented, Toggle, option, useSettingsKitTheme, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { useSettingsPage } from './settingsPageContext';

// src/components/modal/settings/pages/GraphicsPage.tsx
// The 动画与性能 page: what trades picture for smoothness or works around a renderer problem
// (static mode, the home background, native blur, and the lyric canvas resolution every
// canvas / WebGL lyric style follows by default).

/** Native blur is not offered on Linux. */
const IS_LINUX = typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('linux');

const PERFORMANCE: SettingsGroupDef = { id: 'graphicsPerformance', titleKey: 'options.labPerformanceSection' };

const O = {
    perfCheck: option(PERFORMANCE, 'perfCheck', 'options.perfCheck'),
    staticMode: option(PERFORMANCE, 'enableStaticMode', 'options.enableStaticMode'),
    homeBackground: option(PERFORMANCE, 'disableHomeDynamicBackground', 'options.disableHomeDynamicBackground'),
    nativeBlur: option(PERFORMANCE, 'enablePlayerPageNativeBlur', 'options.enablePlayerPageNativeBlur'),
    lyricRenderScale: option(PERFORMANCE, 'lyricRenderScale', 'options.lyricRenderScale'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O).filter(row => row !== O.nativeBlur || !IS_LINUX);

const GraphicsPage: React.FC = () => {
    const { t } = useTranslation();
    const { isDaylight } = useSettingsKitTheme();
    const { isElectron } = useSettingsPage();
    const theme = useThemeSettingsStore(useShallow(state => ({
        staticMode: state.staticMode,
        homeBackgroundOff: state.disableHomeDynamicBackground,
        setStaticMode: state.handleToggleStaticMode,
        setHomeBackgroundOff: state.handleToggleDisableHomeDynamicBackground,
    })));
    const nativeBlur = usePlayerChromeSettingsStore(state => state.enablePlayerPageNativeBlur);
    const setNativeBlur = usePlayerChromeSettingsStore(state => state.handleTogglePlayerPageNativeBlur);
    const visualizer = useVisualizerSettingsStore(useShallow(state => ({
        renderQuality: state.lyricRenderQuality,
        setRenderQuality: state.handleSetLyricRenderQuality,
    })));
    // Native blur can drop frames on some GPUs, so switching it on asks first.
    const [nativeBlurAsking, setNativeBlurAsking] = useState(false);

    return (
        <>
            <Group def={PERFORMANCE}>
                {(isElectron || IS_ANDROID_WEBVIEW) && (
                    <Row option={O.perfCheck} hint={t('options.perfCheckDesc')}>
                        <Button onClick={() => openPerfCheck()}>{t('options.perfCheckRun')}</Button>
                    </Row>
                )}
                <Row option={O.staticMode} hint={t('options.enableStaticModeDesc')}>
                    <Toggle checked={theme.staticMode} onChange={theme.setStaticMode} />
                </Row>
                <Row option={O.homeBackground} hint={t('options.disableHomeDynamicBackgroundDesc')}>
                    <Toggle checked={theme.homeBackgroundOff} onChange={theme.setHomeBackgroundOff} />
                </Row>
                {!IS_LINUX && (
                    <Row
                        option={O.nativeBlur}
                        hint={t(NATIVE_BLUR_SUPPORTED ? 'options.enablePlayerPageNativeBlurHint' : 'options.enablePlayerPageNativeBlurUnsupported')}
                        note={t('options.enablePlayerPageNativeBlurDesc')}
                        disabled={!NATIVE_BLUR_SUPPORTED}
                    >
                        <Toggle checked={nativeBlur} disabled={!NATIVE_BLUR_SUPPORTED} onChange={enabled => (enabled ? setNativeBlurAsking(true) : setNativeBlur(false))} />
                    </Row>
                )}
                <Row option={O.lyricRenderScale} note={t('options.lyricRenderScaleDesc')}>
                    <Segmented
                        value={String(visualizer.renderQuality.scale)}
                        options={lyricRenderScaleChoices()}
                        onChange={(value) => {
                            const scale = LYRIC_RENDER_SCALES.find(candidate => String(candidate) === value);
                            if (scale) visualizer.setRenderQuality({ scale });
                        }}
                    />
                </Row>
            </Group>

            <ConfirmDialog
                isOpen={nativeBlurAsking}
                isDaylight={isDaylight}
                title={t('options.nativeBlurConfirmTitle')}
                description={t('options.nativeBlurConfirmDesc')}
                confirmText={t('options.nativeBlurConfirmAction')}
                onConfirm={() => {
                    setNativeBlur(true);
                    setNativeBlurAsking(false);
                }}
                onClose={() => setNativeBlurAsking(false)}
            />
        </>
    );
};

export default GraphicsPage;
