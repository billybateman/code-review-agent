import type { CodeSection, FormField, PageSnapshot } from '../shared/types';

function cssPath(el: Element): string {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && parts.length < 5) {
    let part = cur.tagName.toLowerCase();
    if (cur.classList?.length) {
      part += '.' + Array.from(cur.classList).slice(0, 2).map((c) => CSS.escape(c)).join('.');
    }
    const parent = cur.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      if (siblings.length > 1) {
        part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
    }
    parts.unshift(part);
    cur = parent;
  }
  return parts.join(' > ');
}

function extractCodeSections(): CodeSection[] {
  const sections: CodeSection[] = [];
  const nodes = document.querySelectorAll(
    'pre, code, [class*="monaco"], [class*="CodeMirror"], [class*="cm-content"], [class*="view-lines"], [data-testid*="code"], .monaco-editor'
  );
  let i = 0;
  nodes.forEach((node) => {
    const text = (node.textContent || '').trim();
    if (text.length < 20) return;
    if (node.tagName === 'CODE' && node.closest('pre')) return;
    sections.push({
      id: `code-${i++}`,
      text: text.slice(0, 20000),
      selector: cssPath(node),
      language: node.getAttribute('data-language') || node.className.match(/language-(\w+)/)?.[1],
    });
  });
  return sections.slice(0, 40);
}

function extractForms(): FormField[] {
  const fields: FormField[] = [];
  document.querySelectorAll('input, textarea, select').forEach((el) => {
    const input = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (input.type === 'hidden' || input.type === 'password') return;
    const label =
      (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent?.trim()) ||
      input.getAttribute('aria-label') ||
      input.placeholder ||
      undefined;
    fields.push({
      name: input.name || undefined,
      type: input.type || input.tagName.toLowerCase(),
      label,
      selector: cssPath(input),
      value: 'value' in input ? String(input.value || '') : undefined,
    });
  });
  return fields.slice(0, 50);
}

function extractLinks(): PageSnapshot['links'] {
  return Array.from(document.querySelectorAll('a[href]'))
    .slice(0, 60)
    .map((a) => {
      const href = (a as HTMLAnchorElement).href;
      const text = (a.textContent || '').trim().slice(0, 120);
      const isCodeLike =
        /\.(js|ts|tsx|jsx|py|go|rs|java|c|cpp|h|cs|rb|php|swift|kt)(\?|$)/i.test(href) ||
        /\/(blob|src|source|tree)\//i.test(href);
      return { href, text, isCodeLike };
    });
}

function mainText(): string {
  const main = document.querySelector('main, article, [role="main"]') || document.body;
  const clone = main.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, style, nav, footer, aside').forEach((n) => n.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20000);
}

export function extractPageSnapshot(): PageSnapshot {
  return {
    url: location.href,
    title: document.title,
    mainText: mainText(),
    codeSections: extractCodeSections(),
    links: extractLinks(),
    forms: extractForms(),
  };
}
