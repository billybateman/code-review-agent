import type { AgentAction, AgentPlan, Bug } from '../shared/types';

const OVERLAY_CLASS = 'cra-bug-overlay';
const HIGHLIGHT_CLASS = 'cra-highlight';

function ensureStyles(): void {
  if (document.getElementById('cra-styles')) return;
  const style = document.createElement('style');
  style.id = 'cra-styles';
  style.textContent = `
    .${HIGHLIGHT_CLASS} {
      outline: 2px solid #6366f1 !important;
      outline-offset: 2px !important;
      background-color: rgba(99, 102, 241, 0.12) !important;
      transition: outline 0.15s ease, background-color 0.15s ease;
    }
    .${OVERLAY_CLASS} {
      position: absolute;
      z-index: 2147483646;
      pointer-events: none;
      font: 12px/1.3 system-ui, sans-serif;
      background: #1e1b4b;
      color: #e0e7ff;
      border: 1px solid #6366f1;
      border-radius: 6px;
      padding: 6px 8px;
      max-width: 280px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    }
    .${OVERLAY_CLASS}[data-severity="critical"] { border-color: #ef4444; background: #450a0a; }
    .${OVERLAY_CLASS}[data-severity="high"] { border-color: #f97316; background: #431407; }
    .${OVERLAY_CLASS}[data-severity="medium"] { border-color: #eab308; background: #422006; }
    .${OVERLAY_CLASS}[data-severity="low"] { border-color: #22c55e; background: #052e16; }
    #cra-banner {
      position: fixed;
      top: 8px;
      right: 8px;
      z-index: 2147483647;
      background: #312e81;
      color: #e0e7ff;
      padding: 8px 12px;
      border-radius: 8px;
      font: 13px system-ui, sans-serif;
      box-shadow: 0 4px 16px rgba(0,0,0,0.3);
    }
  `;
  document.documentElement.appendChild(style);
}

export function setBanner(text: string | null): void {
  ensureStyles();
  let el = document.getElementById('cra-banner');
  if (!text) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'cra-banner';
    document.documentElement.appendChild(el);
  }
  el.textContent = text;
}

export function clearOverlays(): void {
  document.querySelectorAll(`.${OVERLAY_CLASS}, .${HIGHLIGHT_CLASS}`).forEach((n) => {
    n.classList.remove(HIGHLIGHT_CLASS);
    if (n.classList.contains(OVERLAY_CLASS)) n.remove();
  });
}

function resolve(selector?: string): Element | null {
  if (!selector) return null;
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

async function typewriter(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string,
  cps: number
): Promise<void> {
  el.focus();
  el.value = '';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  const delay = Math.max(15, Math.floor(1000 / Math.max(1, cps)));
  for (const ch of text) {
    el.value += ch;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
    await new Promise((r) => setTimeout(r, delay));
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function markBugNear(el: Element | null, bug: Bug | undefined): void {
  if (!el || !bug) return;
  ensureStyles();
  el.classList.add(HIGHLIGHT_CLASS);
  const rect = el.getBoundingClientRect();
  const badge = document.createElement('div');
  badge.className = OVERLAY_CLASS;
  badge.dataset.severity = bug.severity;
  badge.dataset.bugId = bug.id;
  badge.textContent = `[${bug.severity}] ${bug.title}`;
  badge.style.left = `${window.scrollX + rect.left}px`;
  badge.style.top = `${window.scrollY + rect.bottom + 4}px`;
  document.documentElement.appendChild(badge);
}

export type RunActionsOptions = {
  typewriterCps: number;
  shouldContinue: () => boolean;
  onProgress?: (nextIndex: number) => void;
  startIndex?: number;
};

/** Run from startIndex; returns next index (length when done). */
export async function runActions(
  plan: AgentPlan,
  options: RunActionsOptions
): Promise<number> {
  ensureStyles();
  const bugMap = new Map(plan.bugs.map((b) => [b.id, b]));
  let i = Math.max(0, options.startIndex ?? 0);

  while (i < plan.actions.length) {
    if (!options.shouldContinue()) {
      return i;
    }
    await executeOne(plan.actions[i], bugMap, options.typewriterCps);
    i += 1;
    options.onProgress?.(i);
  }
  return i;
}

async function executeOne(
  action: AgentAction,
  bugMap: Map<string, Bug>,
  cps: number
): Promise<void> {
  switch (action.type) {
    case 'wait':
      await new Promise((r) => setTimeout(r, action.ms ?? 400));
      break;
    case 'scrollTo': {
      const el = resolve(action.selector);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await new Promise((r) => setTimeout(r, 350));
      break;
    }
    case 'highlight': {
      const el = resolve(action.selector);
      if (el) {
        ensureStyles();
        el.classList.add(HIGHLIGHT_CLASS);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      break;
    }
    case 'markBug': {
      const el = resolve(action.selector);
      markBugNear(el, action.bugId ? bugMap.get(action.bugId) : undefined);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await new Promise((r) => setTimeout(r, 300));
      break;
    }
    case 'click': {
      const el = resolve(action.selector) as HTMLElement | null;
      el?.click();
      await new Promise((r) => setTimeout(r, 200));
      break;
    }
    case 'type':
    case 'fill': {
      const el = resolve(action.selector) as HTMLInputElement | HTMLTextAreaElement | null;
      const value = action.value ?? action.text ?? '';
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
        await typewriter(el, value, cps);
      }
      break;
    }
    case 'navigate':
      if (action.url) {
        try {
          sessionStorage.setItem('cra_navigating', '1');
        } catch {
          /* ignore */
        }
        location.href = action.url;
      }
      break;
    case 'search': {
      if (action.text) {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          if (node.textContent?.includes(action.text)) {
            const parent = node.parentElement;
            parent?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            parent?.classList.add(HIGHLIGHT_CLASS);
            break;
          }
        }
      }
      break;
    }
    default:
      break;
  }
}

export function focusBug(bugId: string): void {
  const badge = document.querySelector(`.${OVERLAY_CLASS}[data-bug-id="${CSS.escape(bugId)}"]`);
  if (badge) {
    badge.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  document.querySelector(`.${HIGHLIGHT_CLASS}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
