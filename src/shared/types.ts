/** Shared types for messaging, plans, and settings */

export type AgentState =
  | 'idle'
  | 'analyzing'
  | 'ready'
  | 'running'
  | 'user_control'
  | 'paused'
  | 'stopped'
  | 'crawling';

export type BugSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface Bug {
  id: string;
  severity: BugSeverity;
  title: string;
  location: string;
  description: string;
  suggestion: string;
  codeSnippet?: string;
}

export type ActionType =
  | 'scrollTo'
  | 'highlight'
  | 'markBug'
  | 'type'
  | 'click'
  | 'fill'
  | 'wait'
  | 'navigate'
  | 'search';

export interface AgentAction {
  type: ActionType;
  selector?: string;
  text?: string;
  value?: string;
  bugId?: string;
  ms?: number;
  url?: string;
}

export interface AgentPlan {
  summary: string;
  bugs: Bug[];
  fullReviewMarkdown: string;
  bugDocuments: { bugId: string; markdown: string }[];
  actions: AgentAction[];
}

export interface CodeSection {
  id: string;
  language?: string;
  path?: string;
  startLine?: number;
  text: string;
  selector?: string;
}

export interface FormField {
  name?: string;
  type: string;
  label?: string;
  selector: string;
  value?: string;
}

export interface PageSnapshot {
  url: string;
  title: string;
  mainText: string;
  codeSections: CodeSection[];
  links: { href: string; text: string; isCodeLike?: boolean }[];
  forms: FormField[];
}

export interface ExtensionSettings {
  openrouterApiKey: string;
  openrouterBaseUrl: string;
  openrouterModel: string;
  openrouterModelFast: string;
  openrouterModelDeep: string;
  temperature: number;
  maxTokens: number;
  typewriterCps: number;
  idleResumeMs: number;
  multiPage: boolean;
  /** Max pages to visit in an auto-crawl (including the first). Default 5. */
  multiPageMaxPages: number;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  openrouterApiKey: '',
  openrouterBaseUrl: 'https://openrouter.ai/api/v1',
  openrouterModel: 'anthropic/claude-sonnet-4',
  openrouterModelFast: 'google/gemini-2.5-flash',
  openrouterModelDeep: 'anthropic/claude-opus-4',
  temperature: 0.2,
  maxTokens: 8192,
  typewriterCps: 28,
  idleResumeMs: 1000,
  multiPage: false,
  multiPageMaxPages: 5,
};

/** Crawl session state (chrome.storage.session) */
export interface CrawlState {
  active: boolean;
  tabId: number | null;
  visited: string[];
  pagesAnalyzed: number;
  maxPages: number;
  origin: string;
  lastUrl: string;
  cancelled: boolean;
}

export const EMPTY_CRAWL: CrawlState = {
  active: false,
  tabId: null,
  visited: [],
  pagesAnalyzed: 0,
  maxPages: 5,
  origin: '',
  lastUrl: '',
  cancelled: false,
};

/** Message protocol */
export type MessageType =
  | 'EXTRACT_PAGE'
  | 'PAGE_SNAPSHOT'
  | 'ANALYZE'
  | 'ANALYSIS_RESULT'
  | 'ANALYSIS_ERROR'
  | 'ANALYSIS_PROGRESS'
  | 'CRAWL_STATUS'
  | 'START_AGENT'
  | 'PAUSE_AGENT'
  | 'RESUME_AGENT'
  | 'STOP_AGENT'
  | 'AGENT_STATE'
  | 'EXECUTE_ACTIONS'
  | 'GET_SETTINGS'
  | 'SAVE_SETTINGS'
  | 'SETTINGS'
  | 'STATUS'
  | 'FOCUS_BUG';

export interface ExtensionMessage {
  type: MessageType;
  payload?: unknown;
  tabId?: number;
  error?: string;
}
