import { analyzePageWithOpenRouter } from './ai';
import {
  loadCrawlState,
  normalizeUrl,
  pickNextCrawlUrl,
  saveCrawlState,
  waitForTabComplete,
} from './crawl';
import {
  DEFAULT_SETTINGS,
  type AgentPlan,
  type ExtensionMessage,
  type ExtensionSettings,
  type PageSnapshot,
} from '../shared/types';

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(stored.settings as Partial<ExtensionSettings> | undefined) };
}

async function saveSettings(partial: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ settings: next });
  return next;
}

async function getActiveTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

function isRestrictedUrl(url: string | undefined): boolean {
  if (!url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

/** Inject content scripts listed in the manifest (tabs open before install/reload). */
async function injectContentScripts(tabId: number): Promise<void> {
  const manifest = chrome.runtime.getManifest();
  const files = manifest.content_scripts?.flatMap((cs) => cs.js || []) ?? [];
  if (!files.length) {
    throw new Error('No content scripts listed in manifest');
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files,
  });
}

async function sendToTab(tabId: number, message: ExtensionMessage): Promise<unknown> {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Receiving end does not exist|Could not establish connection/i.test(msg)) {
      const tab = await chrome.tabs.get(tabId);
      if (isRestrictedUrl(tab.url)) {
        throw new Error(
          `Cannot run on this page (${tab.url}). Open a normal http(s) page or your workspace, then try again.`
        );
      }
      await injectContentScripts(tabId);
      await new Promise((r) => setTimeout(r, 150));
      return await chrome.tabs.sendMessage(tabId, message);
    }
    throw err;
  }
}

function broadcast(msg: ExtensionMessage): void {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

function mergePlans(
  priorBugs: AgentPlan['bugs'],
  priorReview: string,
  plan: AgentPlan,
  snapshot: PageSnapshot
): AgentPlan {
  const seen = new Set(priorBugs.map((b) => b.id));
  const soft = new Set(priorBugs.map((b) => `${b.title}::${b.location}`));
  const mergedBugs = [
    ...priorBugs,
    ...plan.bugs.filter((b) => !seen.has(b.id) && !soft.has(`${b.title}::${b.location}`)),
  ];
  const pageHeader = `## ${snapshot.title || snapshot.url}`;
  const mergedReview = priorReview
    ? `${priorReview}\n\n---\n\n${pageHeader}\n\n${plan.fullReviewMarkdown}`
    : `${pageHeader}\n\n${plan.fullReviewMarkdown}`;
  return {
    ...plan,
    bugs: mergedBugs,
    fullReviewMarkdown: mergedReview,
  };
}

async function extractWithRetry(tabId: number, attempts = 5): Promise<PageSnapshot> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return (await sendToTab(tabId, { type: 'EXTRACT_PAGE' })) as PageSnapshot;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 + i * 300));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to extract page after navigation');
}

async function analyzeTab(tabId: number, opts: { startCrawl: boolean }): Promise<AgentPlan> {
  const settings = await getSettings();
  let crawl = await loadCrawlState();

  if (opts.startCrawl) {
    const tab = await chrome.tabs.get(tabId);
    const startUrl = normalizeUrl(tab.url || '');
    crawl = await saveCrawlState({
      active: !!settings.multiPage,
      tabId,
      visited: [],
      pagesAnalyzed: 0,
      maxPages: Math.max(1, settings.multiPageMaxPages || 5),
      origin: startUrl ? new URL(startUrl).origin : '',
      lastUrl: startUrl,
      cancelled: false,
    });
    await chrome.storage.session.remove(['accumulatedBugs', 'accumulatedReview']);
  }

  if (crawl.cancelled) {
    throw new Error('Crawl cancelled');
  }

  broadcast({
    type: 'CRAWL_STATUS',
    payload: {
      active: crawl.active,
      page: crawl.pagesAnalyzed + 1,
      maxPages: crawl.maxPages,
      url: crawl.lastUrl,
      phase: 'extracting',
    },
  });

  const snapshot = await extractWithRetry(tabId);

  const pageUrl = normalizeUrl(snapshot.url || crawl.lastUrl);
  const visited = [...crawl.visited];
  if (!visited.includes(pageUrl)) visited.push(pageUrl);

  broadcast({
    type: 'CRAWL_STATUS',
    payload: {
      active: crawl.active,
      page: crawl.pagesAnalyzed + 1,
      maxPages: crawl.maxPages,
      url: pageUrl,
      phase: 'analyzing',
    },
  });

  const rawPlan = await analyzePageWithOpenRouter(snapshot, settings, (partial) => {
    broadcast({
      type: 'ANALYSIS_PROGRESS',
      payload: { text: partial.slice(-2000), chars: partial.length },
    });
  });

  const pageIdx = crawl.pagesAnalyzed + 1;
  for (const b of rawPlan.bugs) {
    if (!b.id.startsWith(`p${pageIdx}-`)) {
      b.id = `p${pageIdx}-${b.id}`;
    }
    if (!b.location.includes(pageUrl) && snapshot.title) {
      b.location = `${snapshot.title} \u00b7 ${b.location}`;
    }
  }
  for (const d of rawPlan.bugDocuments || []) {
    if (d.bugId && !d.bugId.startsWith(`p${pageIdx}-`)) {
      d.bugId = `p${pageIdx}-${d.bugId}`;
    }
  }
  for (const a of rawPlan.actions || []) {
    if (a.bugId && !a.bugId.startsWith(`p${pageIdx}-`)) {
      a.bugId = `p${pageIdx}-${a.bugId}`;
    }
  }

  const prev = await chrome.storage.session.get(['accumulatedBugs', 'accumulatedReview']);
  const priorBugs = (prev.accumulatedBugs as AgentPlan['bugs']) || [];
  const priorReview = (prev.accumulatedReview as string) || '';

  const plan =
    settings.multiPage || priorBugs.length
      ? mergePlans(priorBugs, priorReview, rawPlan, snapshot)
      : rawPlan;

  await chrome.storage.session.set({
    accumulatedBugs: plan.bugs,
    accumulatedReview: plan.fullReviewMarkdown,
    lastPlan: plan,
    lastSnapshot: snapshot,
  });

  const pagesAnalyzed = crawl.pagesAnalyzed + 1;
  crawl = await saveCrawlState({
    visited,
    pagesAnalyzed,
    lastUrl: pageUrl,
    tabId,
  });

  broadcast({ type: 'ANALYSIS_RESULT', payload: plan });
  await sendToTab(tabId, { type: 'ANALYSIS_RESULT', payload: plan }).catch(() => {});

  broadcast({
    type: 'CRAWL_STATUS',
    payload: {
      active: crawl.active,
      page: pagesAnalyzed,
      maxPages: crawl.maxPages,
      url: pageUrl,
      phase: 'page_done',
      bugs: plan.bugs.length,
    },
  });

  if (!settings.multiPage || !crawl.active || crawl.cancelled) {
    if (crawl.active) await saveCrawlState({ active: false });
    return plan;
  }

  if (pagesAnalyzed >= crawl.maxPages) {
    await saveCrawlState({ active: false });
    broadcast({
      type: 'CRAWL_STATUS',
      payload: {
        active: false,
        page: pagesAnalyzed,
        maxPages: crawl.maxPages,
        phase: 'complete',
        reason: 'max_pages',
      },
    });
    return plan;
  }

  const nextUrl = pickNextCrawlUrl(snapshot, rawPlan, visited, crawl.origin);
  if (!nextUrl) {
    await saveCrawlState({ active: false });
    broadcast({
      type: 'CRAWL_STATUS',
      payload: {
        active: false,
        page: pagesAnalyzed,
        maxPages: crawl.maxPages,
        phase: 'complete',
        reason: 'no_more_links',
      },
    });
    return plan;
  }

  broadcast({
    type: 'CRAWL_STATUS',
    payload: {
      active: true,
      page: pagesAnalyzed,
      maxPages: crawl.maxPages,
      url: nextUrl,
      phase: 'navigating',
    },
  });

  try {
    await chrome.tabs.update(tabId, { url: nextUrl });
    await waitForTabComplete(tabId);
    await new Promise((r) => setTimeout(r, 300));

    crawl = await loadCrawlState();
    if (crawl.cancelled) {
      await saveCrawlState({ active: false });
      broadcast({
        type: 'CRAWL_STATUS',
        payload: { active: false, phase: 'cancelled', page: pagesAnalyzed },
      });
      return plan;
    }

    return await analyzeTab(tabId, { startCrawl: false });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await saveCrawlState({ active: false });
    broadcast({
      type: 'CRAWL_STATUS',
      payload: { active: false, phase: 'error', error },
    });
    return plan;
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  void (async () => {
    try {
      switch (message.type) {
        case 'GET_SETTINGS': {
          sendResponse({ type: 'SETTINGS', payload: await getSettings() });
          break;
        }
        case 'SAVE_SETTINGS': {
          const next = await saveSettings(message.payload as Partial<ExtensionSettings>);
          sendResponse({ type: 'SETTINGS', payload: next });
          break;
        }
        case 'ANALYZE': {
          const tabId = message.tabId ?? (await getActiveTabId());
          if (!tabId) {
            sendResponse({ type: 'ANALYSIS_ERROR', error: 'No active tab' });
            break;
          }
          try {
            const plan = await analyzeTab(tabId, { startCrawl: true });
            sendResponse({ type: 'ANALYSIS_RESULT', payload: plan });
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            sendResponse({ type: 'ANALYSIS_ERROR', error });
          }
          break;
        }
        case 'START_AGENT': {
          const tabId = message.tabId ?? (await getActiveTabId());
          if (!tabId) {
            sendResponse({ type: 'STATUS', error: 'No active tab' });
            break;
          }
          const { lastPlan } = await chrome.storage.session.get('lastPlan');
          if (!lastPlan) {
            sendResponse({ type: 'STATUS', error: 'No plan \u2014 run Analyze first' });
            break;
          }
          await sendToTab(tabId, {
            type: 'EXECUTE_ACTIONS',
            payload: lastPlan as AgentPlan,
          });
          sendResponse({ type: 'STATUS', payload: { state: 'running' } });
          break;
        }
        case 'PAUSE_AGENT':
        case 'RESUME_AGENT': {
          const tabId = message.tabId ?? (await getActiveTabId());
          if (tabId) await sendToTab(tabId, { type: message.type });
          sendResponse({ type: 'STATUS', payload: { state: message.type } });
          break;
        }
        case 'STOP_AGENT': {
          await saveCrawlState({ cancelled: true, active: false });
          const tabId = message.tabId ?? (await getActiveTabId());
          if (tabId) await sendToTab(tabId, { type: 'STOP_AGENT' });
          broadcast({
            type: 'CRAWL_STATUS',
            payload: { active: false, phase: 'cancelled' },
          });
          sendResponse({ type: 'STATUS', payload: { state: 'STOP_AGENT' } });
          break;
        }
        case 'FOCUS_BUG': {
          const tabId = message.tabId ?? (await getActiveTabId());
          if (tabId) await sendToTab(tabId, message);
          sendResponse({ type: 'STATUS', payload: { ok: true } });
          break;
        }
        default:
          sendResponse({ type: 'STATUS', error: `Unknown message: ${message.type}` });
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      sendResponse({ type: 'ANALYSIS_ERROR', error });
    }
  })();
  return true;
});
