import type { WallHandoffSession } from '../../../stores/useWallHandoffStore';

// src/components/app/presentation/wallHandoffPresentation.ts
// 翻牌交接（资料库墙 ↔ Lattice，useWallHandoffStore）期间 App 的两个挂载点与 visualizer 怎么摆（纯计算）：
// - 进 Lattice：首页层留着、保持完全显示（不跑自己的 0.25s 淡出），Lattice 叠在上面落下来；会话结束时首页层才卸载。
// - 回资料库墙：Lattice 留到翻牌放完（waiting / flipping），首页层不跑自己的淡入（下面的墙要在 Lattice 变透明之前画实）。
// - visualizer：进 Lattice 时窗关上之前一直垫着（closing），回资料库墙时首页墙一报「有窗」就装上，
//   赶在窗打开之前。实色档（没有窗）不碰它，照旧由遮挡规则决定。
// 两边的层在交接期间都不接指针（交接由动画决定，翻完才交给接手的那一面）。

export type WallHandoffPresentation = {
    /** 首页层因为交接留着（进 Lattice）。 */
    keepsHome: boolean;
    /** Lattice 因为交接留着（回资料库墙，翻牌放完之前）。 */
    keepsLattice: boolean;
    /** 交接期间：两层的整层淡入淡出关掉（首页层 opacity 直接到位，Lattice 卸载时不淡出）、都不接指针。 */
    active: boolean;
    /** 交接要求 visualizer 挂着（窗还开着 / 马上要开）。 */
    keepsVisualizer: boolean;
};

export const resolveWallHandoffPresentation = (session: WallHandoffSession | null): WallHandoffPresentation => {
    if (!session) {
        return { keepsHome: false, keepsLattice: false, active: false, keepsVisualizer: false };
    }
    const toLattice = session.direction === 'to-lattice';
    const keepsVisualizer = session.seeThrough === true && (
        toLattice ? session.phase === 'closing' : true
    );
    return {
        keepsHome: toLattice,
        keepsLattice: !toLattice && (session.phase === 'waiting' || session.phase === 'flipping'),
        active: true,
        keepsVisualizer,
    };
};
