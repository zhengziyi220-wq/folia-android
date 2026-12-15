import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { playerBottomBarLiveOffset } from '../../../../stores/motionSignals';
import { usePlaybackEntryViewStore } from '../../../../stores/usePlaybackEntryViewStore';
import { usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { usePlayerBottomBarLayoutStore } from '../../../../stores/usePlayerBottomBarLayoutStore';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { useTypographySettingsStore } from '../../../../stores/useTypographySettingsStore';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, resolvePlayerBottomBarMaxOffset } from '../../../../utils/playerBottomBarLayout';
import { Button, FoldedGroup, Group, PictureChoice, Row, Slider, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { EntryViewPicture } from './pictures';
import PlayerControlLayoutEditor from './player/PlayerControlLayoutEditor';

// src/components/modal/settings/pages/PlayerPage.tsx
// The 播放页 page: what the playing screen looks like. Which view play opens, the control bar,
// and a folded group of switches that hide or pin parts of the player.

const VIEW: SettingsGroupDef = { id: 'playbackEntryView', titleKey: 'options.settingsHeadingView' };
const BAR: SettingsGroupDef = { id: 'bottomUiSettings', titleKey: 'options.settingsHeadingControlBar' };
const PLAYER_UI: SettingsGroupDef = { id: 'labPlayerUi', titleKey: 'options.labPlayerUiSection' };

const O = {
    entryView: option(VIEW, 'playbackEntryViewChoice', 'options.playbackEntryView'),
    autoHide: option(BAR, 'autoHidePlayerChrome', 'options.autoHidePlayerChrome'),
    barOffset: option(BAR, 'playerBottomBarOffset', 'options.playerBottomBarOffset'),
    barReposition: option(BAR, 'playerBottomBarReposition', 'options.playerBottomBarReposition'),
    controlSlots: option(BAR, 'playerControlSlots', 'options.playerControlSlots'),
    chorusMarker: option(BAR, 'progressBarChorusMarker', 'options.progressBarChorusMarker'),
    cardCloseButton: option(BAR, 'showOpenPanelCloseButton', 'options.showOpenPanelCloseButton'),
    hideProgressBar: option(PLAYER_UI, 'hidePlayerProgressBar', 'options.hidePlayerProgressBar'),
    hideSubtitle: option(PLAYER_UI, 'hidePlayerTranslationSubtitle', 'options.hidePlayerTranslationSubtitle'),
    hidePanelButton: option(PLAYER_UI, 'hidePlayerRightPanelButton', 'options.hidePlayerRightPanelButton'),
    alwaysBackButton: option(PLAYER_UI, 'alwaysShowPlayerBackButton', 'options.alwaysShowPlayerBackButton'),
    alwaysTrackSwitch: option(PLAYER_UI, 'alwaysShowTrackSwitchButtons', 'options.alwaysShowTrackSwitchButtons'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const PlayerPage: React.FC = () => {
    const { t } = useTranslation();
    const { playbackEntryView, setPlaybackEntryView } = usePlaybackEntryViewStore(useShallow(state => ({
        playbackEntryView: state.playbackEntryView,
        setPlaybackEntryView: state.setPlaybackEntryView,
    })));
    const chrome = usePlayerChromeSettingsStore(useShallow(state => ({
        autoHide: state.autoHidePlayerChrome,
        barOffset: state.playerBottomBarOffset,
        hideProgressBar: state.hidePlayerProgressBar,
        chorusMarker: state.progressBarChorusMarker,
        hidePanelButton: state.hidePlayerRightPanelButton,
        alwaysBackButton: state.alwaysShowPlayerBackButton,
        alwaysTrackSwitch: state.alwaysShowTrackSwitchButtons,
        cardCloseButton: state.showOpenPanelCloseButton,
        setAutoHide: state.handleToggleAutoHidePlayerChrome,
        setBarOffset: state.handleSetPlayerBottomBarOffset,
        resetControlLayout: state.handleResetPlayerControlLayout,
        setHideProgressBar: state.handleToggleHidePlayerProgressBar,
        setChorusMarker: state.handleToggleProgressBarChorusMarker,
        setHidePanelButton: state.handleToggleHidePlayerRightPanelButton,
        setAlwaysBackButton: state.handleToggleAlwaysShowPlayerBackButton,
        setAlwaysTrackSwitch: state.handleToggleAlwaysShowTrackSwitchButtons,
        setCardCloseButton: state.handleToggleOpenPanelCloseButton,
    })));
    const hideSubtitle = useTypographySettingsStore(state => state.hidePlayerTranslationSubtitle);
    const setHideSubtitle = useTypographySettingsStore(state => state.handleToggleHidePlayerTranslationSubtitle);
    const hasCurrentSong = usePlaybackStore(state => Boolean(state.currentSong));
    const requestPositioning = usePlayerBottomBarLayoutStore(state => state.requestPositioning);

    // The slider's upper end follows the viewport height, also while the settings are open.
    const [viewportHeight, setViewportHeight] = useState(() => (typeof window === 'undefined' ? 0 : window.innerHeight));
    useEffect(() => {
        const syncHeight = () => setViewportHeight(window.innerHeight);
        window.addEventListener('resize', syncHeight);
        return () => window.removeEventListener('resize', syncHeight);
    }, []);
    const maxBarOffset = resolvePlayerBottomBarMaxOffset(viewportHeight);
    // The slider and dragging on the player change the same value, so the live MotionValue gets it
    // too; otherwise the player would not move while the slider does.
    const applyBarOffset = (next: number) => {
        chrome.setBarOffset(next);
        playerBottomBarLiveOffset.set(next);
    };
    const canReposition = hasCurrentSong && !chrome.hideProgressBar;

    return (
        <>
            <Group def={VIEW}>
                <Row option={O.entryView} hint={t('options.playbackEntryViewDesc')}>
                    <PictureChoice
                        value={playbackEntryView}
                        options={[
                            { value: 'player', label: t('playbackEntryView.player.title'), picture: <EntryViewPicture view="player" /> },
                            { value: 'lattice', label: t('playbackEntryView.lattice.title'), picture: <EntryViewPicture view="lattice" /> },
                            { value: 'stay', label: t('playbackEntryView.stay.title'), picture: <EntryViewPicture view="stay" /> },
                        ]}
                        onChange={setPlaybackEntryView}
                    />
                </Row>
            </Group>

            <Group def={BAR}>
                <Row option={O.autoHide} note={t('options.autoHidePlayerChromeDesc')}>
                    <Toggle checked={chrome.autoHide} onChange={chrome.setAutoHide} />
                </Row>
                <Row option={O.chorusMarker} note={t('options.progressBarChorusMarkerDesc')}>
                    <Toggle checked={chrome.chorusMarker} onChange={chrome.setChorusMarker} />
                </Row>
                <Row option={O.barOffset} note={t('options.playerBottomBarOffsetDesc')}>
                    <Button
                        icon={RotateCcw}
                        tip={t('options.playerBottomBarReset')}
                        onClick={() => applyBarOffset(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX)}
                        disabled={chrome.barOffset === PLAYER_BOTTOM_BAR_BASE_OFFSET_PX}
                    />
                    <Slider
                        value={chrome.barOffset}
                        min={PLAYER_BOTTOM_BAR_BASE_OFFSET_PX}
                        max={maxBarOffset}
                        onChange={applyBarOffset}
                        format={value => `${value}px`}
                    />
                </Row>
                <Row
                    option={O.barReposition}
                    hint={canReposition ? undefined : t('options.playerBottomBarRepositionUnavailable')}
                    onClick={requestPositioning}
                    disabled={!canReposition}
                />
                {/* 右侧两个按钮和胶囊上方浮出的那一排合在一起摆（像 iOS 控制中心那样拖）。 */}
                <Row
                    option={O.controlSlots}
                    hint={t('options.playerControlSlotsHint')}
                    note={t('options.playerControlSlotsDesc')}
                    below={<PlayerControlLayoutEditor />}
                >
                    <Button variant="quiet" icon={RotateCcw} onClick={chrome.resetControlLayout}>{t('options.playerControlLayoutReset')}</Button>
                </Row>
                <Row option={O.cardCloseButton} hint={t('options.showOpenPanelCloseButtonDesc')}>
                    <Toggle checked={chrome.cardCloseButton} onChange={chrome.setCardCloseButton} />
                </Row>
            </Group>

            <FoldedGroup def={PLAYER_UI}>
                <Row option={O.hideProgressBar} note={t('options.labHidePlayerUiDesc')}>
                    <Toggle checked={chrome.hideProgressBar} onChange={chrome.setHideProgressBar} />
                </Row>
                <Row option={O.hideSubtitle} hint={t('options.hidePlayerTranslationSubtitleDesc')}>
                    <Toggle checked={hideSubtitle} onChange={setHideSubtitle} />
                </Row>
                <Row option={O.hidePanelButton}>
                    <Toggle checked={chrome.hidePanelButton} onChange={chrome.setHidePanelButton} />
                </Row>
                <Row option={O.alwaysBackButton} hint={t('options.alwaysShowPlayerBackButtonDesc')}>
                    <Toggle checked={chrome.alwaysBackButton} onChange={chrome.setAlwaysBackButton} />
                </Row>
                <Row option={O.alwaysTrackSwitch} note={t('options.alwaysShowTrackSwitchButtonsDesc')}>
                    <Toggle checked={chrome.alwaysTrackSwitch} onChange={chrome.setAlwaysTrackSwitch} />
                </Row>
            </FoldedGroup>
        </>
    );
};

export default PlayerPage;
