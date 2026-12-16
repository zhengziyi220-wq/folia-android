import { useEffect } from 'react';

type NativeMediaActions = {
  play?: () => void | Promise<void>;
  pause?: () => void | Promise<void>;
  toggle?: () => void | Promise<void>;
  next?: () => void | Promise<void>;
  previous?: () => void | Promise<void>;
  /** 副屏进度条拖动后回主屏 seek，单位秒。 */
  seek?: (timeSeconds: number) => void | Promise<void>;
  /** 副屏胶囊的循环模式按钮。 */
  loop?: () => void | Promise<void>;
};

export const useNativeMediaActions = (actions: NativeMediaActions) => {
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string; positionMs?: number }>).detail;
      const action = detail?.action;
      if (action === 'play') void actions.play?.();
      else if (action === 'pause') void actions.pause?.();
      else if (action === 'toggle') void actions.toggle?.();
      else if (action === 'next') void actions.next?.();
      else if (action === 'previous') void actions.previous?.();
      else if (action === 'loop') void actions.loop?.();
      else if (action === 'seek' && typeof detail?.positionMs === 'number') void actions.seek?.(detail.positionMs / 1000);
    };
    window.addEventListener('folia-native-media-action', listener);
    return () => window.removeEventListener('folia-native-media-action', listener);
  }, [actions.loop, actions.next, actions.pause, actions.play, actions.previous, actions.seek, actions.toggle]);
};
