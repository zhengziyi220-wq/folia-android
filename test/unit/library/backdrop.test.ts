import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { useLibraryBackdrop } from '@/library/app/useLibraryBackdrop';
import { NEUTRAL_LIBRARY_BACKDROP } from '@/library/core/suite/libraryBackdrop';
import { getLibrarySuite, resolveLibrarySurface } from '@/library/registry';

// test/unit/library/backdrop.test.ts
// 背景板契约：网格的背景板恒定（不随任何设置变化），宿主使用稳定快照，中性背景板不关闭未来 suite 的转场。
const backdrop = getLibrarySuite('grid')!.transitions!.backdrop!;

describe('library backdrop contract', () => {
    it('preserves grid enter and exit timings and uses a stable snapshot', () => {
        const full = backdrop.getSnapshot();
        expect(full).toEqual({
            enabled: true,
            enter: { duration: 0.62, ease: [0.22, 1, 0.36, 1] },
            exit: { duration: 0.28, ease: [0.4, 0, 0.2, 1] },
        });
        expect(backdrop.getSnapshot()).toBe(full);
    });

    it('never notifies: the backdrop does not follow any setting', () => {
        const listener = vi.fn();
        const unsubscribe = backdrop.subscribe(listener);
        unsubscribe();
        expect(listener).not.toHaveBeenCalled();
    });

    it('resolves the backdrop with the actual surface suite, including fallback', () => {
        expect(resolveLibrarySurface('collection', 'grid').transitions?.backdrop).toBe(backdrop);
        expect(resolveLibrarySurface('artist', 'unknown-suite').transitions?.backdrop).toBe(backdrop);
        expect(resolveLibrarySurface('collection', 'tui').transitions?.backdrop).toBeUndefined();
        expect(resolveLibrarySurface('artist', 'tui').transitions?.backdrop).toBeUndefined();
    });

    it('uses a neutral SSR snapshot and leaves undeclared backdrop transitions enabled', () => {
        const ReadBackdrop = ({ declared }: { declared: boolean }) => createElement('span', null,
            JSON.stringify(useLibraryBackdrop(declared ? backdrop : undefined)));
        expect(renderToString(createElement(ReadBackdrop, { declared: true })))
            .toBe(renderToString(createElement(ReadBackdrop, { declared: false })));
        expect(NEUTRAL_LIBRARY_BACKDROP.enabled).toBe(true);
        expect(NEUTRAL_LIBRARY_BACKDROP.enter.duration).toBe(0.18);
        expect(NEUTRAL_LIBRARY_BACKDROP.exit).toBeUndefined();
    });
});
