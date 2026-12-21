/**
 * Minimal hand-written mock of the `vscode` module for node:test.
 * esbuild.mjs aliases `vscode` to this file when bundling tests, so the
 * extension code runs against this API surface instead of the real host.
 */

export interface MockUri {
  fsPath: string;
  path: string;
  scheme: string;
}

export function Uri_file(path: string): MockUri {
  return { fsPath: path, path, scheme: "file" };
}

export const Uri = { file: Uri_file };

export class Disposable {
  private readonly callback?: () => void;

  constructor(callback?: () => void) {
    this.callback = callback;
  }

  dispose(): void {
    this.callback?.();
  }
}

export class EventEmitter<T = unknown> {
  private listeners: ((event: T) => void)[] = [];

  get event(): (listener: (event: T) => void) => Disposable {
    return (listener) => {
      this.listeners.push(listener);
      return new Disposable(() => {
        this.listeners = this.listeners.filter((entry) => entry !== listener);
      });
    };
  }

  fire(event: T): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  dispose(): void {
    this.listeners = [];
  }
}

export class ThemeIcon {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }
}

export const StatusBarAlignment = { Left: 1, Right: 2 } as const;
export const QuickPickItemKind = { Separator: -1, Default: 0 } as const;
export const TreeItemCollapsibleState = {
  None: 0,
  Collapsed: 1,
  Expanded: 2,
} as const;

export class TreeItem {
  label?: string;
  description?: string;
  iconPath?: unknown;
  tooltip?: string;
  contextValue?: string;
  command?: unknown;
  collapsibleState?: number;

  constructor(label?: string, collapsibleState?: number) {
    this.label = label;
    this.collapsibleState = collapsibleState;
  }
}

export interface QuickInputButton {
  iconPath: unknown;
  tooltip?: string;
}

export interface QuickPickItem {
  label: string;
  description?: string;
  detail?: string;
  kind?: number;
  [key: string]: unknown;
}

export class MockTreeView {
  readonly id: string;
  visible: boolean;
  private readonly visibility = new EventEmitter<boolean>();
  revealed = 0;
  disposed = false;

  constructor(id: string, visible: boolean) {
    this.id = id;
    this.visible = visible;
  }

  get onDidChangeVisibility(): (listener: (e: { visible: boolean }) => void) => Disposable {
    const emitter = this.visibility;
    return (listener) =>
      emitter.event((visible) => listener({ visible }));
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.visibility.fire(visible);
  }

  async reveal(): Promise<void> {
    this.revealed += 1;
  }

  dispose(): void {
    this.disposed = true;
    this.visibility.dispose();
  }
}

export class MockQuickPick {
  title = "";
  placeholder = "";
  items: QuickPickItem[] = [];
  buttons: QuickInputButton[] = [];
  busy = false;
  enabled = true;
  selectedItems: QuickPickItem[] = [];
  activeItems: QuickPickItem[] = [];
  shown = 0;
  hidden = 0;
  disposed = false;
  private readonly acceptEmitter = new EventEmitter<void>();
  private readonly buttonEmitter = new EventEmitter<QuickInputButton>();
  private readonly hideEmitter = new EventEmitter<void>();
  private readonly changeEmitter = new EventEmitter<QuickPickItem[]>();

  get onDidAccept(): (listener: () => void) => Disposable {
    return this.acceptEmitter.event;
  }
  get onDidTriggerButton(): (listener: (b: QuickInputButton) => void) => Disposable {
    return this.buttonEmitter.event;
  }
  get onDidHide(): (listener: () => void) => Disposable {
    return this.hideEmitter.event;
  }
  get onDidChangeSelection(): (listener: (items: readonly QuickPickItem[]) => void) => Disposable {
    const emitter = this.changeEmitter;
    return (listener) => emitter.event((items) => listener(items));
  }

  show(): void {
    this.shown += 1;
  }
  hide(): void {
    this.hidden += 1;
    this.hideEmitter.fire();
  }
  dispose(): void {
    this.disposed = true;
  }
  /** Simulates the user accepting `item` (defaults to first selected/active). */
  accept(item?: QuickPickItem): void {
    const chosen = item ?? this.selectedItems[0] ?? this.activeItems[0];
    if (chosen !== undefined) {
      this.selectedItems = [chosen];
    }
    this.acceptEmitter.fire();
  }
  triggerButton(button?: QuickInputButton): void {
    const target = button ?? this.buttons[0];
    if (target !== undefined) {
      this.buttonEmitter.fire(target);
    }
  }
  simulateHide(): void {
    this.hideEmitter.fire();
  }
}

export class MockStatusBarItem {
  text = "";
  tooltip: unknown;
  command: unknown;
  alignment: unknown;
  priority: number | undefined;
  shown = 0;
  hidden = 0;
  disposed = false;

  constructor(alignment: unknown, priority?: number) {
    this.alignment = alignment;
    this.priority = priority;
  }

  show(): void {
    this.shown += 1;
  }
  hide(): void {
    this.hidden += 1;
  }
  dispose(): void {
    this.disposed = true;
  }
}

export const TaskScope = { Global: 1, Workspace: 2 } as const;

export class ProcessExecution {
  readonly process: string;
  readonly args: string[];
  readonly options: unknown;

  constructor(process: string, args: string[], options?: unknown) {
    this.process = process;
    this.args = args;
    this.options = options;
  }
}

export class Task {
  readonly definition: unknown;
  readonly scope: unknown;
  readonly name: string;
  readonly source: string;
  readonly execution: unknown;
  readonly problemMatchers: unknown;
  readonly isBackground: boolean | undefined;

  constructor(
    definition: unknown,
    scope: unknown,
    name: string,
    source: string,
    execution?: unknown,
    problemMatchers?: unknown,
    isBackground?: boolean,
  ) {
    this.definition = definition;
    this.scope = scope;
    this.name = name;
    this.source = source;
    this.execution = execution;
    this.problemMatchers = problemMatchers;
    this.isBackground = isBackground;
  }
}

export class MockMemento {
  readonly store = new Map<string, unknown>();

  get<T>(key: string, defaultValue?: T): T | undefined {
    const value = this.store.get(key);
    return value === undefined ? defaultValue : (value as T);
  }

  update(key: string, value: unknown): Thenable<void> {
    if (value === undefined) {
      this.store.delete(key);
    } else {
      this.store.set(key, value);
    }
    return Promise.resolve();
  }

  keys(): readonly string[] {
    return [...this.store.keys()];
  }
}

/** Minimal ExtensionContext for activate(). */
export function mockContext(extensionPath = ""): {
  subscriptions: Disposable[];
  workspaceState: MockMemento;
  globalState: MockMemento;
  extensionPath: string;
  extensionUri: MockUri;
  log: never[];
} {
  return {
    subscriptions: [],
    workspaceState: new MockMemento(),
    globalState: new MockMemento(),
    extensionPath,
    extensionUri: Uri.file(extensionPath),
    log: [],
  };
}

export interface OutputChannel {
  name: string;
  lines: string[];
  shown: number;
  appendLine(value: string): void;
  append(value: string): void;
  show(): void;
  hide(): void;
  dispose(): void;
}

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

export interface LogOutputChannel extends OutputChannel {
  /** Structured log writes; `entries` records (level, text) pairs. */
  readonly entries: { level: LogLevel; text: string }[];
  trace(value: string): void;
  debug(value: string): void;
  info(value: string): void;
  warn(value: string): void;
  error(value: string): void;
  clear(): void;
}

class MockOutputChannel implements LogOutputChannel {
  readonly name: string;
  readonly lines: string[] = [];
  readonly entries: { level: LogLevel; text: string }[] = [];
  readonly options: unknown;
  shown = 0;
  hidden = 0;
  disposed = false;
  cleared = 0;

  constructor(name: string, options?: unknown) {
    this.name = name;
    this.options = options;
  }

  appendLine(value: string): void {
    this.lines.push(value);
  }

  append(value: string): void {
    this.lines.push(value);
  }

  private log(level: LogLevel, value: string): void {
    this.entries.push({ level, text: value });
    this.lines.push(value);
  }

  trace(value: string): void {
    this.log("trace", value);
  }
  debug(value: string): void {
    this.log("debug", value);
  }
  info(value: string): void {
    this.log("info", value);
  }
  warn(value: string): void {
    this.log("warn", value);
  }
  error(value: string): void {
    this.log("error", value);
  }

  clear(): void {
    this.lines.length = 0;
    this.entries.length = 0;
    this.cleared += 1;
  }

  show(): void {
    this.shown += 1;
  }

  hide(): void {
    this.hidden += 1;
  }

  dispose(): void {
    this.disposed = true;
  }
}

export interface RecordedMessage {
  kind: "information" | "warning" | "error";
  text: string;
  items: string[];
}

export type CommandHandler = (...args: unknown[]) => unknown;

export interface WorkspaceFolder {
  uri: MockUri;
  name: string;
  index: number;
}

/** Shared mutable state tests configure and inspect. */
export const mock = {
  /** Flat settings map; keys look like "vatra.cliPath". */
  settings: {} as Record<string, unknown>,
  /** Workspace folders returned by workspace.workspaceFolders. */
  workspaceFolders: undefined as WorkspaceFolder[] | undefined,
  /** Scripted answers consumed in order by show*Message calls. */
  answers: [] as (string | undefined)[],
  /** Every show*Message call, in order. */
  messages: [] as RecordedMessage[],
  /** Text written through env.clipboard.writeText. */
  clipboardText: "",
  /** Registered command handlers by command id. */
  commands: new Map<string, CommandHandler>(),
  /** Every output channel created, in order. */
  outputChannels: [] as MockOutputChannel[],
  /** URIs passed to commands.executeCommand("markdown.showPreview", uri). */
  markdownPreviews: [] as MockUri[],
  /** Context keys set through commands.executeCommand("setContext", ...). */
  contexts: {} as Record<string, unknown>,
  /** URIs passed to commands.executeCommand("vscode.open", uri). */
  openedUris: [] as MockUri[],
  /** Tree views created through window.createTreeView. */
  treeViews: [] as MockTreeView[],
  /** Quick picks created through window.createQuickPick. */
  quickPicks: [] as MockQuickPick[],
  /** Status bar items created through window.createStatusBarItem. */
  statusBarItems: [] as MockStatusBarItem[],
  /** Task providers registered through tasks.registerTaskProvider. */
  taskProviders: new Map<string, unknown>(),
  /** When true, getConfiguration returns only defaults. */
  ignoreSettings: false,
  /** workspace.isTrusted; commands must refuse when false. */
  isTrusted: true,

  reset(): void {
    this.settings = {};
    this.workspaceFolders = undefined;
    this.answers = [];
    this.messages = [];
    this.clipboardText = "";
    this.commands = new Map();
    this.outputChannels = [];
    this.markdownPreviews = [];
    this.contexts = {};
    this.openedUris = [];
    this.treeViews = [];
    this.quickPicks = [];
    this.statusBarItems = [];
    this.taskProviders = new Map();
    this.ignoreSettings = false;
    this.isTrusted = true;
  },
};

function recordMessage(
  kind: RecordedMessage["kind"],
  text: string,
  items: readonly string[],
): Thenable<string | undefined> {
  mock.messages.push({ kind, text, items: [...items] });
  const answer = mock.answers.shift();
  return Promise.resolve(answer);
}

export const window = {
  createOutputChannel(name: string, options?: unknown): LogOutputChannel {
    const channel = new MockOutputChannel(name, options);
    mock.outputChannels.push(channel);
    return channel;
  },
  showInformationMessage(
    text: string,
    ...items: string[]
  ): Thenable<string | undefined> {
    return recordMessage("information", text, items);
  },
  showWarningMessage(
    text: string,
    ...items: string[]
  ): Thenable<string | undefined> {
    return recordMessage("warning", text, items);
  },
  showErrorMessage(
    text: string,
    ...items: string[]
  ): Thenable<string | undefined> {
    return recordMessage("error", text, items);
  },
  createTreeView(id: string, options?: { treeDataProvider?: unknown }): MockTreeView {
    void options;
    const view = new MockTreeView(id, true);
    mock.treeViews.push(view);
    return view;
  },
  createQuickPick(): MockQuickPick {
    const pick = new MockQuickPick();
    mock.quickPicks.push(pick);
    return pick;
  },
  createStatusBarItem(alignment?: unknown, priority?: number): MockStatusBarItem {
    const item = new MockStatusBarItem(alignment, priority);
    mock.statusBarItems.push(item);
    return item;
  },
};

export const commands = {
  registerCommand(id: string, handler: CommandHandler): Disposable {
    mock.commands.set(id, handler);
    return new Disposable(() => {
      mock.commands.delete(id);
    });
  },
  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    if (id === "setContext") {
      mock.contexts[String(args[0])] = args[1];
      return undefined;
    }
    if (id === "vscode.open") {
      mock.openedUris.push(args[0] as MockUri);
      return undefined;
    }
    if (id === "markdown.showPreview") {
      mock.markdownPreviews.push(args[0] as MockUri);
      return undefined;
    }
    const handler = mock.commands.get(id);
    if (!handler) {
      throw new Error(`unknown command ${id}`);
    }
    return handler(...args);
  },
};

export const workspace = {
  get workspaceFolders(): WorkspaceFolder[] | undefined {
    return mock.workspaceFolders;
  },
  get isTrusted(): boolean {
    return mock.isTrusted;
  },
  getConfiguration(section?: string) {
    return {
      get<T>(key: string, defaultValue?: T): T {
        if (mock.ignoreSettings) {
          return defaultValue as T;
        }
        const flatKey = section ? `${section}.${key}` : key;
        const value = mock.settings[flatKey];
        return value === undefined ? (defaultValue as T) : (value as T);
      },
    };
  },
};

export const tasks = {
  registerTaskProvider(type: string, provider: unknown): Disposable {
    mock.taskProviders.set(type, provider);
    return new Disposable(() => {
      mock.taskProviders.delete(type);
    });
  },
};

export const env = {
  clipboard: {
    async writeText(text: string): Promise<void> {
      mock.clipboardText = text;
    },
  },
};
