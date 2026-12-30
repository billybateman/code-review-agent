# Code Review Agent

Chrome **Manifest V3** extension: an AI agent that analyzes the current webpage (code sandboxes / project pages), finds bugs, writes a **humanized** code review, prepares form values, and can **take controlled actions** on the page.

**Backend:** [OpenRouter](https://openrouter.ai).

## Features

- Extract code blocks, forms, links from the active page
- Streaming OpenRouter analysis with live progress
- Side panel: Analyze / Start / Pause / Stop, bug list, export Markdown
- Mouse handover: move mouse to take control; idle ~1s resumes at the **next** action
- Typewriter form fill + bug overlays
- **Multi-page auto-crawl**: with the setting enabled, Analyze navigates same-origin code-like links, re-analyzes each page, merges bugs/reviews, up to **Max pages**. **Stop** cancels the crawl.

## Setup

```bash
git clone https://github.com/billybateman/code-review-agent.git
cd code-review-agent
npm install
npm run build
```

Load unpacked from `dist/` in `chrome://extensions`.

Paste an OpenRouter API key in the side panel and **Save settings**.

## Multi-page crawl

1. Enable **Multi-page auto-crawl** and set **Max pages** (1\u201320, default 5)
2. Open a project page with links to other source files (or `test-fixtures/sample-buggy.html`)
3. Click **Analyze page**
4. Watch **Crawl status**: extracting \u2192 analyzing \u2192 navigating \u2192 next page
5. **Stop** cancels further navigation; results so far remain

Next URL priority: plan `navigate` actions \u2192 `isCodeLike` links \u2192 path/text heuristics. Same-origin only; visited URLs are skipped.

## Demo

```bash
# optional local server for fixtures
npx serve test-fixtures
```

Open `sample-buggy.html`, enable multi-page, Analyze. It should continue to page 2 when a related link exists.

## Development

```bash
npm run dev
npm run typecheck
npm run build
```

## License

MIT
