# Code Review Agent

Chrome **Manifest V3** extension: an AI agent that analyzes the current webpage (code sandboxes / project pages), finds bugs, writes a **humanized** code review, prepares form values, and can **take controlled actions** on the page (highlight, mark bugs, typewriter form fill).

**Backend:** [OpenRouter](https://openrouter.ai) (OpenAI-compatible).

## Stack

- TypeScript
- Vite + [@crxjs/vite-plugin](https://crxjs.dev/vite-plugin)
- Vanilla side panel UI
- Content script: extract → plan → act + mouse handover

## Features (v0.1)

- Extract code blocks, forms, links from the active page
- OpenRouter chat completion → structured JSON plan (bugs, review, actions)
- Side panel: Analyze / Start / Pause / Stop, bug list, export Markdown
- Click page when plan is **ready** to start the agent
- Mouse move → user control; idle **1s** (configurable) → agent resumes
- Escape or Stop → halt
- Typewriter typing into inputs/textareas
- Bug overlays on the page

## Setup

```bash
npm install
npm run build
```

Load the extension:

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. **Load unpacked** → select the `dist/` folder from the build

### OpenRouter

1. Create a key at [openrouter.ai/keys](https://openrouter.ai/keys)
2. Open the extension side panel
3. Paste the API key and choose a model (default `anthropic/claude-sonnet-4`)
4. **Save settings**

Defaults live in `.env.example` (documentation only — the real key is stored in `chrome.storage.local`, never shipped in the package).

```env
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_MODEL=anthropic/claude-sonnet-4
OPENROUTER_MODEL_FAST=google/gemini-2.5-flash
OPENROUTER_MODEL_DEEP=anthropic/claude-opus-4
OPENROUTER_MODEL_CHEAP=meta-llama/llama-3.3-70b-instruct
```

## Demo page

Open `test-fixtures/sample-buggy.html` in Chrome (or serve the folder). Click **Analyze page**, then click the page or **Start**.

## Development

```bash
npm run dev
```

CRXJS provides HMR for the side panel during development.

## Permissions

- `storage` — settings
- `activeTab` / `scripting` — interact with the current tab
- `sidePanel` — agent UI
- Optional host permissions for broader sites when granted

## Roadmap

- Streaming OpenRouter responses
- Multi-page crawl with accumulated bugs
- Better Monaco/CodeMirror adapters
- Action queue index resume after mouse handover (finer-grained)

## License

MIT
