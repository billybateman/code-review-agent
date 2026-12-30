import type { AgentPlan, ExtensionSettings, PageSnapshot } from '../shared/types';

const SYSTEM_PROMPT = `You are a senior software engineer performing a careful line-by-line code review of code found on a webpage (sandbox / project page).

Rules:
- Find real bugs: logic errors, security issues, off-by-ones, null/undefined risks, race conditions, bad error handling, resource leaks.
- Prefer precision over volume. Do not invent bugs.
- Write a humanized full review: natural, constructive, senior-reviewer tone. Explain impact and a clear fix.
- Prepare ordered UI actions the browser agent can run: scrollTo, highlight, markBug, type, click, fill, wait, navigate, search.
- When forms exist for documenting bugs, propose fill/type actions with realistic values.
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

export async function analyzePageWithOpenRouter(
  snapshot: PageSnapshot,
  settings: ExtensionSettings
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

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${settings.openrouterApiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/billybateman/code-review-agent',
      'X-Title': 'Code Review Agent',
    },
    body: JSON.stringify({
      model,
      temperature: settings.temperature ?? 0.2,
      max_tokens: settings.maxTokens ?? 8192,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Review this page snapshot and return the JSON plan only.\n\n${userContent}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`OpenRouter error ${res.status}: ${body.slice(0, 400)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('Empty response from OpenRouter');
  }

  const parsed = extractJson(content) as AgentPlan;
  if (!parsed.bugs || !parsed.actions || !parsed.fullReviewMarkdown) {
    throw new Error('Plan JSON missing required fields (bugs, actions, fullReviewMarkdown)');
  }
  return parsed;
}
