import { create } from 'zustand';
import { lyricCurrentTime } from '../../../stores/motionSignals';

// src/components/app/lyricHold/lyricHoldStore.ts
// Whether the lyric animation is held while the performance check measures the GPU from its own
// window (components/perfCheck/). The playback bridge reads it every frame and stops moving the
// lyric clock and the audio bands; the visualizer model reads it to draw as if playback paused.

type LyricHoldState = {
    held: boolean;
};

export const useLyricHoldStore = create<LyricHoldState>(() => ({
    held: false,
}));

export const setLyricHold = (on: boolean) => {
    if (useLyricHoldStore.getState().held !== on) {
        useLyricHoldStore.setState({ held: on });
    }
};

/** For the frame loop, which must not subscribe through React. */
export const isLyricHeld = () => useLyricHoldStore.getState().held;

// While held, lyricCurrentTime stands still and the bridge keeps what it would read here, so turning
// a lyric time into a playback position (a mod's global shortcut that seeks to a line, say) stays right.
let heldLyricTimeSec: number | null = null;

/** The bridge, every pass: what the lyric clock reads while held, or null. */
export const setHeldLyricTime = (seconds: number | null) => {
    heldLyricTimeSec = seconds;
};

/** The lyric clock as playback stands now: lyricCurrentTime, or while held what it would read. */
export const readLiveLyricTime = () => heldLyricTimeSec ?? lyricCurrentTime.get();
