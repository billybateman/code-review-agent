import type { AgentState } from '../shared/types';

export type HandoverCallbacks = {
  onStateChange: (state: AgentState) => void;
  onResume: () => void;
};

/**
 * Mouse move → user_control. Idle > idleMs → resume agent.
 * Escape → stopped.
 */
export class HandoverController {
  private state: AgentState = 'idle';
  private idleMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly cb: HandoverCallbacks;
  private boundMove: (e: MouseEvent) => void;
  private boundKey: (e: KeyboardEvent) => void;

  constructor(idleMs: number, cb: HandoverCallbacks) {
    this.idleMs = idleMs;
    this.cb = cb;
    this.boundMove = this.onMove.bind(this);
    this.boundKey = this.onKey.bind(this);
  }

  setIdleMs(ms: number): void {
    this.idleMs = ms;
  }

  getState(): AgentState {
    return this.state;
  }

  setState(state: AgentState): void {
    this.state = state;
    this.cb.onStateChange(state);
    if (state === 'running') {
      this.arm();
    } else if (state === 'paused' || state === 'user_control') {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      if (state === 'paused') {
        window.removeEventListener('mousemove', this.boundMove);
      }
    } else if (state === 'stopped' || state === 'idle' || state === 'ready') {
      this.disarm();
    }
  }

  shouldContinue(): boolean {
    return this.state === 'running';
  }

  private arm(): void {
    window.addEventListener('mousemove', this.boundMove, { passive: true });
    window.addEventListener('keydown', this.boundKey);
  }

  private disarm(): void {
    window.removeEventListener('mousemove', this.boundMove);
    window.removeEventListener('keydown', this.boundKey);
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private onMove(): void {
    if (this.state !== 'running' && this.state !== 'user_control') return;
    if (this.state === 'running') {
      this.state = 'user_control';
      this.cb.onStateChange('user_control');
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.state === 'user_control') {
        this.state = 'running';
        this.cb.onStateChange('running');
        this.cb.onResume();
      }
    }, this.idleMs);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      this.setState('stopped');
    }
  }

  destroy(): void {
    this.disarm();
  }
}
