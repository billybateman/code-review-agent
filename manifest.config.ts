import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'Code Review Agent',
  version: '0.2.0',
  description:
    'AI agent that analyzes the current page for code bugs, prepares humanized reviews, and can take controlled page actions.',
  // Do NOT prefix with "public/" — CRXJS resolves these as project files (or public/ root).
  // Keep PNG files in /icons at the repo root.
  icons: {
    '16': 'icons/icon16.png',
    '48': 'icons/icon48.png',
    '128': 'icons/icon128.png',
  },
  action: {
    default_title: 'Code Review Agent',
    default_icon: {
      '16': 'icons/icon16.png',
      '48': 'icons/icon48.png',
      '128': 'icons/icon128.png',
    },
  },
  side_panel: {
    default_path: 'src/sidepanel/index.html',
  },
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },
  permissions: ['storage', 'activeTab', 'scripting', 'sidePanel', 'tabs'],
  optional_host_permissions: ['http://*/*', 'https://*/*'],
  content_scripts: [
    {
      matches: ['http://*/*', 'https://*/*', 'file://*/*'],
      js: ['src/content/content.ts'],
      run_at: 'document_idle',
    },
  ],
  host_permissions: ['http://*/*', 'https://*/*'],
});
