import type { AgentPlan, ExtensionMessage, ExtensionSettings } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { extractPageSnapshot } from './extractor';
import { clearOverlays, focusBug, runActions, setBanner } from './actor';
import { HandoverController } from './handover';

let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let lastPlan: AgentPlan | null = null;
let runToken = 0;
let actionIndex = 0;
let running = false;

const handover = new HandoverController(settings.idleResumeMs, {
  onStateChange: (state) => {
    if (state === 'running') setBanner('Agent reviewing\u2026 (move mouse to take control)');
    else if (state === 'user_control') setBanner('You have control \u2014 idle 1s to resume agent');
    else if (state === 'ready') setBanner('Plan ready \u2014 click page or press Start in side panel');
    else if (state === 'stopped') setBanner('Agent stopped');
    else if (state === 'paused') setBanner('Paused');
    else if (state === 'analyzing') setBanner('Analyzing page\u2026');
    else setBanner(null);

    chrome.runtime.sendMessage({ type: 'AGENT_STATE', payload: { state } }).catch(() => {});
  },
  onResume: () => {
    void continueFromIndex();
  },
});

async function continueFromIndex(): Promise<void> {
  if (!lastPlan || running) return;
  if (handover.getState() !== 'running') {
    if (handover.getState() === 'paused' || handover.getState() === 'user_control') {
      handover.setState('running');
    } else {
      return;
    }
  }

  if (actionIndex >= lastPlan.actions.length) {
    handover.setState('ready');
    setBanner('Review actions finished');
    return;
  }

  running = true;
  const token = runToken;
  const plan = lastPlan;

  try {
    const next = await runActions(plan, {
      typewriterCps: settings.typewriterCps,
      startIndex: actionIndex,
      shouldContinue: () => handover.shouldContinue() && token === runToken,
      onProgress: (idx) => {
        actionIndex = idx;
      },
    });
    actionIndex = next;

    if (token !== runToken) return;

    if (actionIndex >= plan.actions.length) {
      handover.setState('ready');
      setBanner('Review actions finished');
    }
  } finally {
    running = false;
  }
}

async function executePlan(plan: AgentPlan, fromStart = true): Promise<void> {
  lastPlan = plan;
  if (fromStart) actionIndex = 0;
  clearOverlays();
  handover.setIdleMs(settings.idleResumeMs);
  handover.setState('running');
  runToken += 1;
  await continueFromIndex();
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  void (async () => {
    switch (message.type) {
      case 'EXTRACT_PAGE': {
        sendResponse(extractPageSnapshot());
        break;
      }
      case 'ANALYSIS_RESULT': {
        lastPlan = message.payload as AgentPlan;
        actionIndex = 0;
        handover.setState('ready');
        sendResponse({ ok: true });
        break;
      }
      case 'EXECUTE_ACTIONS': {
        const plan = (message.payload as AgentPlan) || lastPlan;
        if (!plan) {
          sendResponse({ error: 'No plan' });
          break;
        }
        sendResponse({ ok: true });
        void executePlan(plan, true);
        break;
      }
      case 'PAUSE_AGENT': {
        if (handover.getState() === 'running') {
          handover.setState('paused');
          setBanner('Paused');
        }
        sendResponse({ ok: true });
        break;
      }
      case 'RESUME_AGENT': {
        if (
          lastPlan &&
          (handover.getState() === 'paused' || handover.getState() === 'user_control')
        ) {
          handover.setState('running');
          void continueFromIndex();
        }
        sendResponse({ ok: true });
        break;
      }
      case 'STOP_AGENT': {
        runToken += 1;
        actionIndex = 0;
        handover.setState('stopped');
        clearOverlays();
        setBanner(null);
        sendResponse({ ok: true });
        break;
      }
      case 'FOCUS_BUG': {
        const bugId = (message.payload as { bugId?: string })?.bugId;
        if (bugId) focusBug(bugId);
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ error: 'unknown' });
    }
  })();
  return true;
});

document.addEventListener(
  'click',
  (e) => {
    if (handover.getState() !== 'ready' || !lastPlan) return;
    if ((e.target as HTMLElement)?.id === 'cra-banner') return;
    void executePlan(lastPlan, true);
  },
  true
);

chrome.storage.local.get('settings').then((data) => {
  if (data.settings) {
    settings = { ...DEFAULT_SETTINGS, ...(data.settings as Partial<ExtensionSettings>) };
    handover.setIdleMs(settings.idleResumeMs);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) {
    settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue as Partial<ExtensionSettings>) };
    handover.setIdleMs(settings.idleResumeMs);
  }
});

console.info('[Code Review Agent] content script ready');
