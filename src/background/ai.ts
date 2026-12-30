import type { AgentPlan, ExtensionSettings, PageSnapshot } from '../shared/types';

const SYSTEM_PROMPT = `You are a senior software engineer performing a careful line-by-line code review of code found on a webpage (sandbox / project page).

Rules:
- Find real bugs: logic errors, security issues, off-by-ones, null/undefined risks, race conditions, bad error handling, resource leaks.
- Prefer precision over volume. Do not invent bugs.
- Write a humanized full review: natural, constructive, senior-reviewer tone. Explain impact and a clear fix.
- Prepare ordered UI actions the browser agent can run: scrollTo, highlight, markBug, type, click, fill, wait, navigate, search.
- When forms exist for documenting bugs, propose fill/type actions with realistic values.
- When the snapshot includes isCodeLike links and multi-page review is useful, include a navigate action to the most relevant next source file (same project). Prefer relative/same-origin links.
- Return ONLY valid JSON matching this schema (no markdown outside JSON):
{
  "summary": "short overview",
  "bugs": [{
    "id": "bug-1",
    "severity": "critical|high|medium|low",
    "title": "...",
    "location": "file or selector or description",
    "description": "...",
    "suggestion": "...",
    "codeSnippet": "optional"
  }],
  "fullReviewMarkdown": "long humanized review in markdown",
  "bugDocuments": [{ "bugId": "bug-1", "markdown": "..." }],
  "actions": [{
    "type": "scrollTo|highlight|markBug|type|click|fill|wait|navigate|search",
    "selector": "optional CSS selector",
    "text": "optional",
    "value": "optional",
    "bugId": "optional",
    "ms": 0,
    "url": "optional"
  }]
}`;

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence?.[1]) {
      return JSON.parse(fence[1].trim());
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error('Model response was not valid JSON');
  }
}

export type ProgressCallback = (partialText: string) => void;

export async function analyzePageWithOpenRouter(
  snapshot: PageSnapshot,
  settings: ExtensionSettings,
  onProgress?: ProgressCallback
): Promise<AgentPlan> {
  if (!settings.openrouterApiKey) {
    throw new Error('OpenRouter API key is not set. Add it in the side panel.');
  }

  const base = (settings.openrouterBaseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const model = settings.openrouterModel || 'anthropic/claude-sonnet-4';

  const userContent = JSON.stringify(
    {
      url: snapshot.url,
      title: snapshot.title,
      mainText: snapshot.mainText.slice(0, 12000),
      codeSections: snapshot.codeSections.map((s) => ({
        id: s.id,
        language: s.language,
        path: s.path,
        text: s.text.slice(0, 8000),
        selector: s.selector,
      })),
      links: snapshot.links.slice(0, 40),
      forms: snapshot.forms.slice(0, 30),
    },
    null,
    2
  );

  const body = {
    model,
    temperature: settings.temperature ?? 0.2,
    max_tokens: settings.maxTokens ?? 8192,
    stream: true,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Review this page snapshot and return the JSON plan only.\n\n${userContent}`,
      },
    ],
  };

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${settings.openrouterApiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/billybateman/code-review-agent',
      'X-Title': 'Code Review Agent',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`OpenRouter error ${res.status}: ${errBody.slice(0, 400)}`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('No response body from OpenRouter');
  }

  const decoder = new TextDecoder();
  let full = '';
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const json = JSON.parse(data) as {
          choices?: { delta?: { content?: string }; message?: { content?: string } }[];
        };
        const delta =
          json.choices?.[0]?.delta?.content ??
          json.choices?.[0]?.message?.content ??
          '';
        if (delta) {
          full += delta;
          onProgress?.(full);
        }
      } catch {
        // skip malformed SSE chunks
      }
    }
  }

  if (!full.trim()) {
    throw new Error('Empty response from OpenRouter');
  }

  const parsed = extractJson(full) as AgentPlan;
  if (!parsed.bugs || !parsed.actions || !parsed.fullReviewMarkdown) {
    throw new Error('Plan JSON missing required fields (bugs, actions, fullReviewMarkdown)');
  }
  return parsed;
}
