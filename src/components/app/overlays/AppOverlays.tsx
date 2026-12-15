import React from 'react';
import FloatingPlayerControls from '../../FloatingPlayerControls';
import SearchWorkspace from '../search/SearchWorkspace';
import DevDebugOverlay from '../../DevDebugOverlay';
import MemoryMonitorWindow from '../../debug/MemoryMonitorWindow';
import HifiSignalPathPanel from '../../hifi/HifiSignalPathPanel';
import PerfCheckOverlay from '../../perfCheck/PerfCheckOverlay';
import UpdateDialog from '../../appUpdate/UpdateDialog';
import type { AppOverlaysModel } from './buildAppOverlaysModel';
import { countRender } from '../../../dev/renderCount';
import { useLatticeControlsStore } from '../../../stores/useLatticeControlsStore';
import { useBottomLayoutTracking } from '../../../hooks/useBottomLayoutTracking';

// Centralized app-level overlay renderer so App.tsx does not mount leaf overlays directly.
type AppOverlaysProps = {
    model: AppOverlaysModel;
};

const AppOverlays: React.FC<AppOverlaysProps> = ({ model }) => {
    countRender('AppOverlays');
    const isCurrentSongPosterVisible = useLatticeControlsStore(state => state.isCurrentSongPosterVisible);
    useBottomLayoutTracking();
    const { searchOverlay, debugOverlay, memoryMonitor } = model;
    const floatingControls = model.floatingControls;

    const showsCapsule = Boolean(floatingControls)
        && (floatingControls?.currentView !== 'lattice' || !isCurrentSongPosterVisible);
    return (
        <>
            {searchOverlay && <SearchWorkspace {...searchOverlay} />}

            {debugOverlay && <DevDebugOverlay {...debugOverlay} />}

            {memoryMonitor && <MemoryMonitorWindow {...memoryMonitor} />}

            {floatingControls && showsCapsule && <FloatingPlayerControls {...floatingControls} />}

            {/* The one HiFi signal-path sheet: the badge, the controls tab tile and the palette command open it through hifiPanelStore. */}
            <HifiSignalPathPanel />

            {/* GitHub Release 更新弹窗：发现新版本且开启提示时出现。 */}
            <UpdateDialog />

            {/* 性能检测在安卓上的全屏浮层：桌面上走独立窗口，这里什么都不画。 */}
            <PerfCheckOverlay />
        </>
    );
};

export default React.memo(AppOverlays);
