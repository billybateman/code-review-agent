import type { AgentPlan, ExtensionMessage, ExtensionSettings } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { extractPageSnapshot } from './extractor';
import { clearOverlays, focusBug, runActions, setBanner } from './actor';
import { HandoverController } from './handover';

let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let lastPlan: AgentPlan | null = null;
let runToken = 0;
let pendingActions: AgentPlan | null = null;
let actionIndex = 0;

const handover = new HandoverController(settings.idleResumeMs, {
  onStateChange: (state) => {
    if (state === 'running') setBanner('Agent reviewing… (move mouse to take control)');
    else if (state === 'user_control') setBanner('You have control — idle 1s to resume agent');
    else if (state === 'ready') setBanner('Plan ready — click page or press Start in side panel');
    else if (state === 'stopped') setBanner('Agent stopped');
    else if (state === 'analyzing') setBanner('Analyzing page…');
    else setBanner(null);

    chrome.runtime.sendMessage({ type: 'AGENT_STATE', payload: { state } }).catch(() => {});
  },
  onResume: () => {
    void resumeIfNeeded();
  },
});

async function resumeIfNeeded(): Promise<void> {
  if (!pendingActions || !handover.shouldContinue()) return;
  const token = ++runToken;
  const remaining = {
    ...pendingActions,
    actions: pendingActions.actions.slice(actionIndex),
  };
  await runActions(remaining, {
    typewriterCps: settings.typewriterCps,
    shouldContinue: () => handover.shouldContinue() && token === runToken,
  });
  if (token === runToken && handover.getState() === 'running') {
    handover.setState('ready');
    setBanner('Review actions finished');
  }
}

/** Run action queue; respects handover pause via shouldContinue. */
async function executePlan(plan: AgentPlan): Promise<void> {
  lastPlan = plan;
  pendingActions = plan;
  actionIndex = 0;
  clearOverlays();
  handover.setIdleMs(settings.idleResumeMs);
  handover.setState('running');
  const token = ++runToken;

  await runActions(plan, {
    typewriterCps: settings.typewriterCps,
    shouldContinue: () => handover.shouldContinue() && token === runToken,
  });

  if (token === runToken && handover.getState() === 'running') {
    handover.setState('ready');
    setBanner('Review actions finished');
  }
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
        void executePlan(plan);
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
        if (lastPlan && (handover.getState() === 'paused' || handover.getState() === 'user_control')) {
          void executePlan(lastPlan);
        }
        sendResponse({ ok: true });
        break;
      }
      case 'STOP_AGENT': {
        runToken++;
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
    void executePlan(lastPlan);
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
