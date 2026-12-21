/**
 * The `vscode` module surface used by the UI layer, injected by constructor
 * so tests can drive every class with the hand-written mock. The real module
 * is passed in by `extension.ts`; nothing here imports `vscode` at runtime.
 */
export type VscodeModule = typeof import("vscode");

/** Minimal Memento shape (ExtensionContext.workspaceState). */
export interface MementoLike {
  get<T>(key: string, defaultValue?: T): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

/** Minimal clock/timer surface; injectable for tests. */
export interface Scheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

/** Real timers wrapped behind {@link Scheduler}. */
export function realScheduler(): Scheduler {
  return {
    setTimeout: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      // Do not keep the extension host (or a test runner) alive for refresh.
      timer.unref?.();
      return timer;
    },
    clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
    now: () => Date.now(),
  };
}
