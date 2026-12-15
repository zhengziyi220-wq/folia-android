import { create } from 'zustand';
import { getStoredBoolean, setStoredBoolean } from './storagePrimitives';

// src/stores/useLatticeSettingsStore.ts
// Persistent queue-collage preferences. Deliberately separate from useLatticeControlsStore: that
// store only publishes runtime state of the currently mounted wall.

const LATTICE_LIGHTS_ON_KEY = 'lattice_lights_on';
const WALL_TOOLS_QUEUE_ISLAND_OPEN_KEY = 'wall_tools_queue_island_open';

export type LatticeSettingsState = {
    latticeLightsOn: boolean;
    /**
     * 墙面工具面板（bravais 与 Lattice 共用）上方的队列浮岛上次是否展开着：下次打开面板时照旧。
     * 这是面板的开合状态，不是设置——不进外观导入导出，也不注册命令面板（完整的队列编辑已经有 Ctrl+P 的队列命令）。
     * 放在这个 store 里，bravais ↔ Lattice 交接时两面墙读同一份。
     */
    wallToolsQueueIslandOpen: boolean;
    handleToggleLatticeLights: (enabled: boolean) => void;
    setWallToolsQueueIslandOpen: (open: boolean) => void;
};

export const useLatticeSettingsStore = create<LatticeSettingsState>(set => ({
    latticeLightsOn: getStoredBoolean(LATTICE_LIGHTS_ON_KEY, true),
    wallToolsQueueIslandOpen: getStoredBoolean(WALL_TOOLS_QUEUE_ISLAND_OPEN_KEY, false),
    handleToggleLatticeLights: (enabled) => {
        set({ latticeLightsOn: enabled });
        setStoredBoolean(LATTICE_LIGHTS_ON_KEY, enabled);
    },
    setWallToolsQueueIslandOpen: (open) => {
        set({ wallToolsQueueIslandOpen: open });
        setStoredBoolean(WALL_TOOLS_QUEUE_ISLAND_OPEN_KEY, open);
    },
}));
