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

/** Monaco: prefer .view-lines line nodes for ordered source text */
function extractMonacoSections(): CodeSection[] {
  const sections: CodeSection[] = [];
  const editors = document.querySelectorAll('.monaco-editor');
  let i = 0;
  editors.forEach((editor) => {
    const linesRoot =
      editor.querySelector('.view-lines') ||
      editor.querySelector('.monaco-scrollable-element');
    if (!linesRoot) return;

    const lineEls = linesRoot.querySelectorAll('.view-line');
    let text = '';
    if (lineEls.length) {
      text = Array.from(lineEls)
        .map((ln) => (ln.textContent || '').replace(/\u00a0/g, ' '))
        .join('\n');
    } else {
      text = (linesRoot.textContent || '').replace(/\u00a0/g, ' ');
    }
    text = text.trim();
    if (text.length < 20) return;

    const shell = editor.closest('[data-path], [data-uri], [data-testid]') as HTMLElement | null;
    const path =
      shell?.getAttribute('data-path') ||
      shell?.getAttribute('data-uri') ||
      document.querySelector('.breadcrumb, [class*="tab-label"], [class*="file-name"]')?.textContent?.trim() ||
      undefined;

    sections.push({
      id: `monaco-${i++}`,
      text: text.slice(0, 30000),
      selector: cssPath(editor),
      language: path?.match(/\.(\w+)$/)?.[1],
      path: path || undefined,
    });
  });
  return sections;
}

/** CodeMirror 5/6 */
function extractCodeMirrorSections(): CodeSection[] {
  const sections: CodeSection[] = [];
  let i = 0;

  document.querySelectorAll('.cm-editor, .cm-content').forEach((root) => {
    if (root.classList.contains('cm-content') && root.closest('.cm-editor')) return;
    const content = root.classList.contains('cm-content')
      ? root
      : root.querySelector('.cm-content');
    if (!content) return;
    const lines = content.querySelectorAll('.cm-line');
    let text = '';
    if (lines.length) {
      text = Array.from(lines)
        .map((ln) => (ln.textContent || '').replace(/\u00a0/g, ' '))
        .join('\n');
    } else {
      text = (content.textContent || '').replace(/\u00a0/g, ' ');
    }
    text = text.trim();
    if (text.length < 20) return;
    sections.push({
      id: `cm-${i++}`,
      text: text.slice(0, 30000),
      selector: cssPath(root),
    });
  });

  document.querySelectorAll('.CodeMirror').forEach((root) => {
    if (root.closest('.cm-editor')) return;
    const lines = root.querySelectorAll('.CodeMirror-line');
    let text = '';
    if (lines.length) {
      text = Array.from(lines)
        .map((ln) => (ln.textContent || '').replace(/\u00a0/g, ' '))
        .join('\n');
    } else {
      text = (root.textContent || '').replace(/\u00a0/g, ' ');
    }
    text = text.trim();
    if (text.length < 20) return;
    sections.push({
      id: `cm5-${i++}`,
      text: text.slice(0, 30000),
      selector: cssPath(root),
    });
  });

  return sections;
}

function extractPlainCodeSections(skipSelectors: Set<string>): CodeSection[] {
  const sections: CodeSection[] = [];
  const nodes = document.querySelectorAll('pre, code, [data-testid*="code"]');
  let i = 0;
  nodes.forEach((node) => {
    if (node.closest('.monaco-editor, .cm-editor, .CodeMirror')) return;
    const text = (node.textContent || '').trim();
    if (text.length < 20) return;
    if (node.tagName === 'CODE' && node.closest('pre')) return;
    const sel = cssPath(node);
    if (skipSelectors.has(sel)) return;
    sections.push({
      id: `code-${i++}`,
      text: text.slice(0, 20000),
      selector: sel,
      language: node.getAttribute('data-language') || node.className.match(/language-(\w+)/)?.[1],
    });
  });
  return sections;
}

function extractCodeSections(): CodeSection[] {
  const monaco = extractMonacoSections();
  const cm = extractCodeMirrorSections();
  const skip = new Set([...monaco, ...cm].map((s) => s.selector).filter(Boolean) as string[]);
  const plain = extractPlainCodeSections(skip);
  return [...monaco, ...cm, ...plain].slice(0, 40);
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
    .slice(0, 80)
    .map((a) => {
      const href = (a as HTMLAnchorElement).href;
      const text = (a.textContent || '').trim().slice(0, 120);
      const isCodeLike =
        /\.(js|ts|tsx|jsx|py|go|rs|java|c|cpp|h|cs|rb|php|swift|kt|vue|svelte)(\?|$)/i.test(href) ||
        /\/(blob|src|source|tree|raw)\//i.test(href) ||
        /\.(ts|tsx|js|jsx|py|go|rs|java)\b/i.test(text);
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
