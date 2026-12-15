import React, { Suspense, lazy, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Crosshair } from 'lucide-react';
import type { Theme } from '../../../types';
import type { TransitionBorderCue } from '../../app/overlays/now-playing-toast/useTransitionBorderCue';
import type { WallLocateAction } from '../../../stores/useBottomDockStore';

// src/components/floating-player/compact/CompactCapsuleViews.tsx
// 紧凑档（窗口窄于 960，progress-bar v3）的胶囊里面长什么样。只管排布，按钮、进度条、标题这些零件由
// FloatingPlayerControls 造好交进来，和宽屏胶囊用的是同一批组件。
//
// 收起：左半边是 [时间 进度条 时长]（墙上左端另有一颗定位按钮），右端是播放键（再给挂上来的
// 面板按钮或墙工具按钮留 40px）。
// 展开：最下一行和收起时同一高度、右端按钮不动，向上长出标题行（两侧切歌箭头）和进度行；
// 快捷操作是最上面一行。

const NowPlayingToastTransitionBorder = lazy(() => import('../../app/overlays/now-playing-toast/NowPlayingToastTransitionBorder'));

/** 紧凑胶囊的圆角：收起是 56 高的胶囊，展开后是圆角卡片，两种形状用同一个半径。 */
export const COMPACT_CAPSULE_RADIUS_PX = 28;

type CompactCoverProps = {
    /** 墙上的定位动作。 */
    locate: WallLocateAction;
};

/** 胶囊左端的定位按钮：墙上按它定位当前歌（原来叠在墙工具按钮上方的那颗定位按钮）。 */
export const CompactCover: React.FC<CompactCoverProps> = ({ locate }) => {
    const [presses, setPresses] = useState(0);
    return (
        <button
            type="button"
            aria-label={locate.title}
            title={locate.title}
            data-compact-cover="locate"
            aria-busy={locate.isSeeking || undefined}
            onClick={event => {
                // 胶囊自己的点击是开命令面板或去播放页，定位这一下不往上冒。
                event.stopPropagation();
                setPresses(count => count + 1);
                locate.run();
            }}
            className="relative shrink-0 rounded-full transition-transform active:scale-95"
        >
            <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-current/10">
                <Crosshair size={18} style={{ color: locate.isHere ? 'var(--text-accent)' : undefined }} />
            </span>
            {locate.isSeeking
                ? <span className="locate-seeking pointer-events-none absolute inset-0 rounded-full border" style={{ borderColor: 'var(--text-accent)' }} />
                : presses > 0 && <span key={presses} className="locate-ring pointer-events-none absolute inset-0 rounded-full border" style={{ borderColor: 'var(--text-accent)' }} />}
        </button>
    );
};

type CompactCollapsedViewProps = {
    /** 左端的东西（墙上的定位按钮）；没有为 null。 */
    progressLeading: ReactNode | null;
    /** 带时间的那条进度条。 */
    renderProgress: (variant: 'line' | 'full') => ReactNode;
    playButton: ReactNode;
    hasCompanion: boolean;
    primaryColor: string;
};

/** 收起的紧凑胶囊：56 高，左半边是进度，右半边（播放、挂件位）不动。 */
export const CompactCollapsedView: React.FC<CompactCollapsedViewProps> = ({ progressLeading, renderProgress, playButton, hasCompanion, primaryColor }) => (
    <div className="flex h-14 w-full items-center gap-2 px-2" data-compact-capsule="rest">
        {/* compact-swap：从展开收回来时这一块淡入（bottomDock.css），不瞬间替换。 */}
        <div className="compact-swap relative h-full min-w-0 flex-1">
            <div
                className={`absolute inset-0 flex items-center gap-2 pr-1 ${progressLeading ? '' : 'pl-1'}`}
                data-compact-left="progress"
            >
                {progressLeading}
                {renderProgress('full')}
            </div>
        </div>
        {playButton}
        {hasCompanion && (
            <>
                <span aria-hidden className="h-6 w-px shrink-0 bg-current opacity-15" style={{ color: primaryColor }} />
                {/* 挂件（面板按钮 / 墙工具按钮）浮在这 40px 上，它自己是另一个组件。 */}
                <span aria-hidden className="h-10 w-10 shrink-0" />
            </>
        )}
    </div>
);

type CompactExpandedViewProps = {
    /** 快捷操作那一行；没停够或不在播放页时为 null。 */
    quickRow: ReactNode | null;
    /** 标题行：TrackTitleNavigator（两侧切歌箭头 + 预告），和宽屏胶囊同一个。 */
    titleRow: ReactNode;
    progressRow: ReactNode;
    /** 左端的定位按钮；不在墙上时为 null。 */
    cover: ReactNode | null;
    primaryColor: string;
    slotPrimary: ReactNode;
    slotSecondary: ReactNode;
    playButton: ReactNode;
    hasCompanion: boolean;
};

/**
 * 展开的紧凑胶囊。最下一行和收起时同一高度：左边定位按钮（墙上才有），中间两个槽位，
 * 右边播放键、分隔线和挂件位，离底边的距离也一样（下边距 4 + 48 高的一行，中心离底 28）。
 */
export const CompactExpandedView: React.FC<CompactExpandedViewProps> = ({
    quickRow,
    titleRow,
    progressRow,
    cover,
    primaryColor,
    slotPrimary,
    slotSecondary,
    playButton,
    hasCompanion,
}) => (
    <div className={`flex w-full flex-col gap-3 [@media(max-height:500px)_and_(orientation:landscape)]:gap-2 [@media(max-height:500px)_and_(orientation:landscape)]:pt-2 px-1 pb-1 ${quickRow ? 'pt-2' : 'pt-3.5'}`} data-compact-capsule="expanded">
        {/* compact-reveal：随裁切淡入、上浮（bottomDock.css）；快捷行单独长出来时只有它动。 */}
        {quickRow && (
            <div className="compact-reveal compact-reveal-quick border-b border-current/10 px-1 pb-2">
                {quickRow}
            </div>
        )}
        <div className="compact-reveal min-w-0 px-2">{titleRow}</div>
        <div className="compact-reveal min-w-0 px-3">{progressRow}</div>
        <div className="flex h-12 items-center gap-2 px-1">
            {cover}
            <div className="compact-swap min-w-0 flex-1">
                <div className="flex items-center justify-around gap-1">
                    {slotPrimary}
                    {slotSecondary}
                </div>
            </div>
            {playButton}
            {hasCompanion && (
                <>
                    <span aria-hidden className="h-6 w-px shrink-0 bg-current opacity-15" />
                    {/* 挂件（面板按钮 / 墙工具按钮）浮在这 40px 上，和收起时同一个位置。 */}
                    <span aria-hidden className="h-10 w-10 shrink-0" />
                </>
            )}
        </div>
    </div>
);

type CompactCapsuleBorderProps = {
    /** 胶囊本身（描边贴着它的外沿画）。 */
    targetRef: RefObject<HTMLElement | null>;
    cue: TransitionBorderCue;
    /** 胶囊此刻的形态；一变，描边先淡出，变形落定后按新尺寸淡回来。 */
    shape: string;
    isDaylight: boolean;
    theme?: Theme;
};

/** 变形动画的时长再多一点：描边等它落定再回来。 */
const SHAPE_SETTLE_MS = 320;

/**
 * automix 的“卡片描边”在紧凑档里画在胶囊外沿。只在混音时挂载；挂着时量胶囊的尺寸
 * （ResizeObserver，只在尺寸真变了时 setState），描边不卸载、不重起，进度从混音的起点接着走。
 */
export const CompactCapsuleBorder: React.FC<CompactCapsuleBorderProps> = ({ targetRef, cue, shape, isDaylight, theme }) => {
    const [size, setSize] = useState({ width: 0, height: 0 });
    const [settled, setSettled] = useState(true);
    const firstShapeRef = useRef(shape);

    useEffect(() => {
        const element = targetRef.current;
        if (!element || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(([entry]) => {
            // 边框盒：胶囊有 1px 描边，描边要压在它外沿上。
            const [box] = entry.borderBoxSize;
            const width = box.inlineSize;
            const height = box.blockSize;
            setSize(prev => (Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5 ? prev : { width, height }));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [targetRef]);

    useEffect(() => {
        if (shape === firstShapeRef.current) return;
        firstShapeRef.current = shape;
        setSettled(false);
        const timer = window.setTimeout(() => setSettled(true), SHAPE_SETTLE_MS);
        return () => window.clearTimeout(timer);
    }, [shape]);

    if (size.width <= 0) return null;
    return (
        <div
            aria-hidden
            className="pointer-events-none absolute inset-0 transition-opacity duration-200"
            style={{ opacity: settled ? 1 : 0 }}
        >
            <Suspense fallback={null}>
                <NowPlayingToastTransitionBorder
                    cue={cue.cue}
                    startAtMs={cue.startAtMs}
                    cardWidth={size.width}
                    cardHeight={size.height}
                    cardRadius={COMPACT_CAPSULE_RADIUS_PX}
                    isDaylight={isDaylight}
                    theme={theme}
                />
            </Suspense>
        </div>
    );
};
