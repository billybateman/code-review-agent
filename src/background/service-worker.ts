import { analyzePageWithOpenRouter } from './ai';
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

async function sendToTab(tabId: number, message: ExtensionMessage): Promise<unknown> {
  return chrome.tabs.sendMessage(tabId, message);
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

          const snapshot = (await sendToTab(tabId, { type: 'EXTRACT_PAGE' })) as PageSnapshot;
          const settings = await getSettings();
          const plan = await analyzePageWithOpenRouter(snapshot, settings, (partial) => {
            chrome.runtime
              .sendMessage({
                type: 'ANALYSIS_PROGRESS',
                payload: { text: partial.slice(-2000), chars: partial.length },
              })
              .catch(() => {});
          });

          if (settings.multiPage) {
            const prev = await chrome.storage.session.get(['accumulatedBugs', 'accumulatedReview']);
            const priorBugs = (prev.accumulatedBugs as AgentPlan['bugs']) || [];
            const seen = new Set(priorBugs.map((b) => b.id));
            const mergedBugs = [
              ...priorBugs,
              ...plan.bugs.filter((b) => !seen.has(b.id)),
            ];
            const priorReview = (prev.accumulatedReview as string) || '';
            const mergedReview = priorReview
              ? `${priorReview}\n\n---\n\n## ${snapshot.title || snapshot.url}\n\n${plan.fullReviewMarkdown}`
              : plan.fullReviewMarkdown;
            plan.bugs = mergedBugs;
            plan.fullReviewMarkdown = mergedReview;
            await chrome.storage.session.set({
              accumulatedBugs: mergedBugs,
              accumulatedReview: mergedReview,
            });
          } else {
            await chrome.storage.session.set({
              accumulatedBugs: plan.bugs,
              accumulatedReview: plan.fullReviewMarkdown,
            });
          }

          await chrome.storage.session.set({ lastPlan: plan, lastSnapshot: snapshot });
          sendResponse({ type: 'ANALYSIS_RESULT', payload: plan });
          await sendToTab(tabId, { type: 'ANALYSIS_RESULT', payload: plan }).catch(() => {});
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
        case 'RESUME_AGENT':
        case 'STOP_AGENT': {
          const tabId = message.tabId ?? (await getActiveTabId());
          if (tabId) {
            await sendToTab(tabId, { type: message.type });
          }
          sendResponse({ type: 'STATUS', payload: { state: message.type } });
          break;
        }
        case 'FOCUS_BUG': {
          const tabId = message.tabId ?? (await getActiveTabId());
          if (tabId) {
            await sendToTab(tabId, message);
          }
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
