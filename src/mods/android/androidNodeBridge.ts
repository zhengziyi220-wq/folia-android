import type { ModRpcMessage } from '../types';

// src/mods/android/androidNodeBridge.ts
// 安卓精简版（0.8.4-android.534）移除了内嵌 Node 运行时（libnode.so 48.9 MB）：
// 模组市场与纯 client 模组照常工作，带 main 入口的模组在市场上已被过滤、
// 本地 zip 装入的则在这里拿到明确的不可用结果，而不是报错崩溃。

export const androidNodeRpc = async (
    _modId: string,
    _name: string,
    _args: unknown[],
): Promise<{ ok: boolean; result?: unknown; error?: string }> => (
    { ok: false, error: 'node-runtime-removed' }
);

export const subscribeAndroidNodeRpc = (_listener: (message: ModRpcMessage) => void): (() => void) => (
    () => undefined
);

export const androidNodeStatus = async (): Promise<{ running: boolean; error: string }> => (
    { running: false, error: 'node-runtime-removed' }
);
