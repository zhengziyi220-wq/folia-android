import type { LibraryBackdropSnapshot, LibrarySuiteBackdrop } from '../../../core/suite/suite.contract';

// src/library/suites/grid/transitions/gridBackdrop.ts
// 网格自行解析移形换影的背景板与启用状态；宿主不再读取网格动效设置或携带网格时长。
// 移形换影也只属于网格：TUI 没有卡片可飞，开着只会让首页那张卡的残影盖在列表上。
// （网格以外的 suite 不声明 transitions，于是它渲染集合层时转场关闭。）
const GRID_BACKDROP: LibraryBackdropSnapshot = {
    enabled: true,
    enter: { duration: 0.62, ease: [0.22, 1, 0.36, 1] },
    exit: { duration: 0.28, ease: [0.4, 0, 0.2, 1] },
};

export const gridBackdrop: LibrarySuiteBackdrop = {
    getSnapshot: () => GRID_BACKDROP,
    // 背景板恒定，不随任何设置变化。
    subscribe: () => () => {},
};
