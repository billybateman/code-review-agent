import type { AgentPlan, Bug, ExtensionMessage, ExtensionSettings } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const statusEl = $('status');
const errorEl = $('error');
const bugsEl = $('bugs');
const reviewEl = $('review');
const progressEl = $('progress');
const crawlStatusEl = $('crawl-status');

let currentPlan: AgentPlan | null = null;

function setStatus(text: string): void {
  statusEl.textContent = text;
}

function setError(msg: string | null): void {
  if (!msg) {
    errorEl.hidden = true;
    errorEl.textContent = '';
    return;
  }
  errorEl.hidden = false;
  errorEl.textContent = msg;
}

function setProgress(text: string | null): void {
  if (!progressEl) return;
  if (!text) {
    progressEl.hidden = true;
    progressEl.textContent = '';
    return;
  }
  progressEl.hidden = false;
  progressEl.textContent = text.length > 1500 ? '\u2026' + text.slice(-1500) : text;
  progressEl.scrollTop = progressEl.scrollHeight;
}

function setCrawlStatus(payload: {
  active?: boolean;
  page?: number;
  maxPages?: number;
  url?: string;
  phase?: string;
  bugs?: number;
  reason?: string;
  error?: string;
} | null): void {
  if (!crawlStatusEl) return;
  if (!payload) {
    crawlStatusEl.hidden = true;
    crawlStatusEl.textContent = '';
    return;
  }
  crawlStatusEl.hidden = false;
  const phase = payload.phase || '';
  const page = payload.page ?? 0;
  const max = payload.maxPages ?? 0;
  const shortUrl = payload.url ? payload.url.replace(/^https?:\/\//, '').slice(0, 48) : '';
  if (phase === 'complete') {
    crawlStatusEl.textContent = `Crawl complete (${page}/${max})${payload.reason ? ' \u2014 ' + payload.reason : ''}`;
  } else if (phase === 'cancelled') {
    crawlStatusEl.textContent = 'Crawl cancelled';
  } else if (phase === 'error') {
    crawlStatusEl.textContent = `Crawl error: ${payload.error || 'unknown'}`;
  } else if (phase === 'navigating') {
    crawlStatusEl.textContent = `Navigating to page ${page + 1}/${max}: ${shortUrl}`;
  } else if (phase === 'analyzing' || phase === 'extracting') {
    crawlStatusEl.textContent = `Crawl ${page}/${max} \u00b7 ${phase}${shortUrl ? ' \u00b7 ' + shortUrl : ''}`;
  } else if (phase === 'page_done') {
    crawlStatusEl.textContent = `Page ${page}/${max} done \u00b7 ${payload.bugs ?? 0} bugs total`;
  } else {
    crawlStatusEl.textContent = `Crawl ${page}/${max} \u00b7 ${phase}`;
  }
}

function renderBugs(bugs: Bug[]): void {
  bugsEl.innerHTML = '';
  if (!bugs.length) {
    bugsEl.innerHTML = '<li style="opacity:0.6">No bugs yet \u2014 run Analyze</li>';
    return;
  }
  for (const bug of bugs) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="sev ${bug.severity}">${bug.severity}</span><strong>${escapeHtml(
      bug.title
    )}</strong><div style="opacity:0.75;margin-top:4px">${escapeHtml(bug.location)}</div>`;
    li.addEventListener('click', () => {
      void chrome.runtime.sendMessage({
        type: 'FOCUS_BUG',
        payload: { bugId: bug.id },
      } satisfies ExtensionMessage);
    });
    bugsEl.appendChild(li);
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

function fillSettings(s: ExtensionSettings): void {
  ($('api-key') as HTMLInputElement).value = s.openrouterApiKey || '';
  ($('base-url') as HTMLInputElement).value = s.openrouterBaseUrl || DEFAULT_SETTINGS.openrouterBaseUrl;
  ($('model') as HTMLSelectElement).value = s.openrouterModel || DEFAULT_SETTINGS.openrouterModel;
  ($('model-custom') as HTMLInputElement).value = '';
  ($('cps') as HTMLInputElement).value = String(s.typewriterCps ?? 28);
  ($('idle-ms') as HTMLInputElement).value = String(s.idleResumeMs ?? 1000);
  ($('multi-page') as HTMLInputElement).checked = !!s.multiPage;
  const maxPages = $('max-pages') as HTMLInputElement | null;
  if (maxPages) maxPages.value = String(s.multiPageMaxPages ?? 5);

  const select = $('model') as HTMLSelectElement;
  const values = Array.from(select.options).map((o) => o.value);
  if (s.openrouterModel && !values.includes(s.openrouterModel)) {
    ($('model-custom') as HTMLInputElement).value = s.openrouterModel;
  }
}

function readSettingsFromForm(): Partial<ExtensionSettings> {
  const custom = ($('model-custom') as HTMLInputElement).value.trim();
  const maxPagesEl = $('max-pages') as HTMLInputElement | null;
  return {
    openrouterApiKey: ($('api-key') as HTMLInputElement).value.trim(),
    openrouterBaseUrl: ($('base-url') as HTMLInputElement).value.trim(),
    openrouterModel: custom || ($('model') as HTMLSelectElement).value,
    typewriterCps: Number(($('cps') as HTMLInputElement).value) || 28,
    idleResumeMs: Number(($('idle-ms') as HTMLInputElement).value) || 1000,
    multiPage: ($('multi-page') as HTMLInputElement).checked,
    multiPageMaxPages: Math.min(20, Math.max(1, Number(maxPagesEl?.value) || 5)),
  };
}

async function loadSettings(): Promise<void> {
  const res = (await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' })) as ExtensionMessage;
  if (res?.type === 'SETTINGS' && res.payload) {
    fillSettings(res.payload as ExtensionSettings);
  } else {
    fillSettings(DEFAULT_SETTINGS);
  }
}

$('btn-save').addEventListener('click', async () => {
  setError(null);
  const res = (await chrome.runtime.sendMessage({
    type: 'SAVE_SETTINGS',
    payload: readSettingsFromForm(),
  })) as ExtensionMessage;
  if (res?.type === 'SETTINGS') {
    setStatus('settings saved');
  }
});

$('btn-analyze').addEventListener('click', async () => {
  setError(null);
  setProgress(null);
  setCrawlStatus(null);
  setStatus('analyzing\u2026');
  reviewEl.textContent = '';
  const res = (await chrome.runtime.sendMessage({ type: 'ANALYZE' })) as ExtensionMessage;
  setProgress(null);
  if (res?.type === 'ANALYSIS_ERROR' || res?.error) {
    setStatus('error');
    setError(res.error || 'Analysis failed');
    return;
  }
  if (res?.type === 'ANALYSIS_RESULT' && res.payload) {
    currentPlan = res.payload as AgentPlan;
    setStatus('ready');
    renderBugs(currentPlan.bugs || []);
    reviewEl.textContent = currentPlan.fullReviewMarkdown || currentPlan.summary || '';
  }
});

$('btn-start').addEventListener('click', async () => {
  setError(null);
  const res = (await chrome.runtime.sendMessage({ type: 'START_AGENT' })) as ExtensionMessage;
  if (res?.error) setError(res.error);
  else setStatus('running');
});

$('btn-pause').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'PAUSE_AGENT' });
  setStatus('paused');
});

$('btn-stop').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_AGENT' });
  setStatus('stopped');
  setCrawlStatus({ phase: 'cancelled' });
});

$('btn-export').addEventListener('click', () => {
  if (!currentPlan) return;
  const bugsMd = (currentPlan.bugs || [])
    .map(
      (b) =>
        `### [${b.severity}] ${b.title}\n\n**Location:** ${b.location}\n\n${b.description}\n\n**Suggestion:** ${b.suggestion}\n`
    )
    .join('\n');
  const md = `# Code review\n\n${currentPlan.fullReviewMarkdown || ''}\n\n## Bugs\n\n${bugsMd}\n`;
  const blob = new Blob([md], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'code-review.md';
  a.click();
  URL.revokeObjectURL(url);
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === 'AGENT_STATE' && message.payload) {
    const state = (message.payload as { state?: string }).state;
    if (state) setStatus(state);
  }
  if (message.type === 'ANALYSIS_PROGRESS' && message.payload) {
    const p = message.payload as { text?: string; chars?: number };
    setStatus(`analyzing\u2026 ${p.chars ?? 0} chars`);
    if (p.text) setProgress(p.text);
  }
  if (message.type === 'CRAWL_STATUS' && message.payload) {
    setCrawlStatus(message.payload as Parameters<typeof setCrawlStatus>[0]);
    const p = message.payload as { phase?: string };
    if (p.phase === 'navigating') setStatus('crawling');
    if (p.phase === 'complete' || p.phase === 'cancelled') {
      setStatus(p.phase === 'complete' ? 'ready' : 'stopped');
    }
  }
  if (message.type === 'ANALYSIS_RESULT' && message.payload) {
    currentPlan = message.payload as AgentPlan;
    renderBugs(currentPlan.bugs || []);
    reviewEl.textContent = currentPlan.fullReviewMarkdown || currentPlan.summary || '';
  }
});

void loadSettings();
renderBugs([]);
