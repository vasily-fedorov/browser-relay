import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/entrypoints/background/tools/browser/gif-recorder', () => ({
  isAutoCaptureActive: () => false,
  captureFrameOnAction: vi.fn(async () => undefined),
}));

vi.mock('@/utils/cdp-session-manager', () => ({
  cdpSessionManager: {
    withSession: async (_tabId: number, _owner: string, run: () => Promise<unknown>) => run(),
    sendCommand: vi.fn(),
  },
}));

import { closeTabsTool, navigateTool } from '@/entrypoints/background/tools/browser/common';
import { javascriptTool } from '@/entrypoints/background/tools/browser/javascript';
import { clearOwnedTabs } from '@/entrypoints/background/tools/browser/owned-tabs';
import { readPageTool } from '@/entrypoints/background/tools/browser/read-page';
import { cdpSessionManager } from '@/utils/cdp-session-manager';

type Tab = { id: number; windowId: number; url: string };

interface Harness {
  update: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  sendMessage: ReturnType<typeof vi.fn>;
  currentUrl: () => string;
}

function installChrome(activeTab: Tab | null): Harness {
  const listeners: Array<(tabId: number, changeInfo: unknown) => void> = [];
  const state = { url: activeTab?.url ?? 'about:blank', nextTabId: 500 };

  const emitComplete = (tabId: number) => {
    setTimeout(() => {
      for (const listener of [...listeners]) listener(tabId, { status: 'complete' });
    }, 0);
  };

  const update = vi.fn(async (tabId: number, props: Record<string, unknown>) => {
    if (typeof props?.url === 'string') {
      state.url = props.url;
      emitComplete(tabId);
    }
    return { id: tabId, windowId: 1, url: state.url };
  });

  const create = vi.fn(async (props: Record<string, unknown>) => {
    const id = state.nextTabId++;
    if (typeof props?.url === 'string') state.url = props.url;
    return { id, windowId: (props?.windowId as number) ?? 1, url: props?.url ?? 'about:blank' };
  });

  const sendMessage = vi.fn(async (_tabId: number, message: any) => {
    if (message?.action === 'chrome_read_page_ping') return { status: 'pong' };
    return undefined;
  });

  (globalThis as any).chrome = {
    runtime: {
      id: 'test-extension',
      lastError: undefined,
      sendMessage: vi.fn(async () => undefined),
    },
    tabs: {
      query: vi.fn(async (query: any) => (query?.active && activeTab ? [activeTab] : [])),
      get: vi.fn(async (tabId: number) => ({ id: tabId, windowId: 1, url: state.url })),
      update,
      create,
      remove: vi.fn(async () => undefined),
      sendMessage,
      reload: vi.fn(async () => undefined),
      goBack: vi.fn(async () => undefined),
      goForward: vi.fn(async () => undefined),
      onUpdated: {
        addListener: (listener: (tabId: number, changeInfo: unknown) => void) =>
          listeners.push(listener),
        removeListener: (listener: (tabId: number, changeInfo: unknown) => void) => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    windows: {
      get: vi.fn(async () => ({ id: 1 })),
      getLastFocused: vi.fn(async () => ({ id: 1 })),
      update: vi.fn(async () => ({ id: 1 })),
      create: vi.fn(async () => ({ id: 2, tabs: [{ id: 501, url: state.url }] })),
    },
    scripting: { executeScript: vi.fn(async () => []) },
  };

  return {
    update,
    create,
    remove: (globalThis as any).chrome.tabs.remove,
    sendMessage,
    currentUrl: () => state.url,
  };
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return (result.content[0] as { text?: string }).text ?? '';
}

function payloadOf(result: { content: Array<{ type: string; text?: string }> }): any {
  return JSON.parse(textOf(result) || '{}');
}

const ACTIVE_TAB: Tab = { id: 10, windowId: 1, url: 'about:blank' };

beforeEach(() => {
  clearOwnedTabs();
});

describe('chrome_navigate', () => {
  it('navigates five times in the active tab and creates no tabs', async () => {
    const harness = installChrome({ ...ACTIVE_TAB });
    const seen: any[] = [];

    for (let i = 0; i < 5; i++) {
      seen.push(payloadOf(await navigateTool.execute({ url: `https://example.com/page-${i}` })));
    }

    expect(harness.create).not.toHaveBeenCalled();
    expect(harness.update.mock.calls.filter(([, props]) => props?.url)).toHaveLength(5);
    expect(seen.map((payload) => payload.tabId)).toEqual([10, 10, 10, 10, 10]);
    expect(seen.at(-1).url).toBe('https://example.com/page-4');
    expect(seen.at(-1).completed).toBe(true);
  });

  it('returns the real url and tabId for an explicit tabId', async () => {
    installChrome({ ...ACTIVE_TAB });
    const payload = payloadOf(
      await navigateTool.execute({ url: 'https://example.com/target', tabId: 10 }),
    );

    expect(payload.tabId).toBe(10);
    expect(payload.url).toBe('https://example.com/target');
    expect(payload.message).toBe('Navigated in target tab');
  });

  it('opens a new tab when newTab is true', async () => {
    const harness = installChrome({ ...ACTIVE_TAB });
    const payload = payloadOf(
      await navigateTool.execute({ url: 'https://example.com/new', newTab: true }),
    );

    expect(harness.create).toHaveBeenCalledTimes(1);
    expect(payload.tabId).toBe(500);
    expect(payload.url).toBe('https://example.com/new');
  });

  it('keeps the new-tab behavior when reuseTab is false', async () => {
    const harness = installChrome({ ...ACTIVE_TAB });
    await navigateTool.execute({ url: 'https://example.com/new', reuseTab: false });
    expect(harness.create).toHaveBeenCalledTimes(1);
  });
});

describe('chrome_close_tabs mine', () => {
  it('closes tabs navigated by this token and clears the registry', async () => {
    const harness = installChrome({ ...ACTIVE_TAB });
    await navigateTool.execute({ url: 'https://example.com/a' });

    const first = payloadOf(await closeTabsTool.execute({ mine: true }));
    expect(harness.remove).toHaveBeenCalledWith([10]);
    expect(first.closedCount).toBe(1);

    const second = payloadOf(await closeTabsTool.execute({ mine: true }));
    expect(second.closedCount).toBe(0);
    expect(harness.remove).toHaveBeenCalledTimes(1);
  });
});

describe('chrome_javascript returnLast', () => {
  const sendCommand = vi.mocked(cdpSessionManager.sendCommand);

  beforeEach(() => {
    sendCommand.mockReset();
    sendCommand.mockResolvedValue({ result: { type: 'string', value: 'Example Domain' } });
  });

  it('returns the last expression value when the body has no return', async () => {
    installChrome({ ...ACTIVE_TAB });
    const payload = payloadOf(await javascriptTool.execute({ code: 'document.title' }));

    expect(payload.result).toBe('Example Domain');
    const params = sendCommand.mock.calls[0][2] as any;
    expect(params.replMode).toBe(true);
    expect(params.expression).toBe('document.title');
  });

  it('wraps the body when it has an explicit return', async () => {
    installChrome({ ...ACTIVE_TAB });
    await javascriptTool.execute({ code: 'const title = document.title; return title;' });

    const params = sendCommand.mock.calls[0][2] as any;
    expect(params.replMode).toBe(false);
    expect(params.expression).toContain('return title;');
  });

  it('ignores return in strings and keeps the wrapper', async () => {
    installChrome({ ...ACTIVE_TAB });
    await javascriptTool.execute({ code: 'const note = "return this later"; note;' });

    const params = sendCommand.mock.calls[0][2] as any;
    expect(params.replMode).toBe(true);
  });

  it('uses the wrapper when returnLast is false', async () => {
    installChrome({ ...ACTIVE_TAB });
    await javascriptTool.execute({ code: 'document.title', returnLast: false });

    const params = sendCommand.mock.calls[0][2] as any;
    expect(params.replMode).toBe(false);
  });
});

describe('chrome_read_page', () => {
  it('returns document text in text mode and forwards the mode', async () => {
    const harness = installChrome({ ...ACTIVE_TAB });
    harness.sendMessage.mockImplementation(async (_tabId: number, message: any) => {
      if (message?.action === 'chrome_read_page_ping') return { status: 'pong' };
      if (message?.action === 'generateAccessibilityTree') {
        return {
          success: true,
          pageContent: 'Hello text',
          viewport: { width: 800, height: 600, dpr: 1 },
          stats: { processed: 1, included: 1, durationMs: 4 },
        };
      }
      return undefined;
    });

    const payload = payloadOf(await readPageTool.execute({ mode: 'text' }));
    expect(payload.mode).toBe('text');
    expect(payload.pageContent).toBe('Hello text');

    const treeCall = harness.sendMessage.mock.calls.find(
      ([, message]) => message?.action === 'generateAccessibilityTree',
    );
    expect(treeCall?.[1].mode).toBe('text');
  });

  it('returns an error instead of hanging when the read exceeds timeoutMs', async () => {
    const harness = installChrome({ ...ACTIVE_TAB });
    harness.sendMessage.mockImplementation(async (_tabId: number, message: any) => {
      if (message?.action === 'chrome_read_page_ping') return { status: 'pong' };
      return new Promise(() => {});
    });

    const result = await readPageTool.execute({ timeoutMs: 25 });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('timed out');
  });

  it('rejects an unknown mode', async () => {
    installChrome({ ...ACTIVE_TAB });
    const result = await readPageTool.execute({ mode: 'dom' as any });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('mode must be');
  });
});
