import type { AgentPlan, CrawlState, PageSnapshot } from '../shared/types';
import { EMPTY_CRAWL } from '../shared/types';

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.href;
  } catch {
    return url;
  }
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/**
 * Pick the next page to crawl:
 * 1) navigate actions from the plan
 * 2) isCodeLike links from the snapshot
 * Prefer same-origin, never revisit.
 */
export function pickNextCrawlUrl(
  snapshot: PageSnapshot,
  plan: AgentPlan,
  visited: string[],
  origin: string
): string | null {
  const seen = new Set(visited.map(normalizeUrl));
  const candidates: string[] = [];

  for (const a of plan.actions || []) {
    if (a.type === 'navigate' && a.url) candidates.push(a.url);
  }

  for (const link of snapshot.links || []) {
    if (link.isCodeLike && link.href) candidates.push(link.href);
  }

  for (const link of snapshot.links || []) {
    if (!link.href) continue;
    if (/\/(src|lib|app|pages|components|blob|tree)\//i.test(link.href)) {
      candidates.push(link.href);
    }
    if (/\.(ts|tsx|js|jsx|py|go|rs|java)(\b|$)/i.test(link.text || '')) {
      candidates.push(link.href);
    }
    if (/page\s*2|related|source|module/i.test(link.text || '')) {
      candidates.push(link.href);
    }
  }

  for (const raw of candidates) {
    const n = normalizeUrl(raw);
    if (seen.has(n)) continue;
    if (origin && !sameOrigin(n, origin)) continue;
    if (n.startsWith('javascript:') || n === 'about:blank') continue;
    return n;
  }
  return null;
}

export async function loadCrawlState(): Promise<CrawlState> {
  const data = await chrome.storage.session.get('crawl');
  return { ...EMPTY_CRAWL, ...(data.crawl as Partial<CrawlState> | undefined) };
}

export async function saveCrawlState(partial: Partial<CrawlState>): Promise<CrawlState> {
  const current = await loadCrawlState();
  const next = { ...current, ...partial };
  await chrome.storage.session.set({ crawl: next });
  return next;
}

export async function resetCrawl(): Promise<void> {
  await chrome.storage.session.set({ crawl: { ...EMPTY_CRAWL } });
}

/** Wait until tab status is complete (or timeout). */
export function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Navigation timeout'));
    }, timeoutMs);

    function listener(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id !== tabId) return;
      if (info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        setTimeout(() => resolve(), 600);
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}
