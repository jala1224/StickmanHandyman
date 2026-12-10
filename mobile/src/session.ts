import type { Session } from './models.ts';
import type { AppStateStatus } from 'react-native';

type AppStateSource = {
  currentState: string | null | undefined;
  addEventListener(type: 'change', listener: (state: AppStateStatus) => void): { remove(): void };
};

export type BiometricCredential = { kind: 'biometric'; token: string; origin: string };

export function createBiometricGrace() {
  const durationMs = 5 * 60 * 1000;
  let authenticatedAt: number | null = null;
  let pendingResume = false;
  function valid(session: Session | null, now: number) {
    return authenticatedAt !== null && now >= authenticatedAt && now - authenticatedAt < durationMs
      && session !== null && session.expiresAt > now;
  }
  return {
    authenticated(at: number) { authenticatedAt = at; pendingResume = false; },
    clear() { authenticatedAt = null; pendingResume = false; },
    hasPendingResume() { return pendingResume; },
    background(unlocked: boolean, unlocking: boolean, session: Session | null, now: number) {
      pendingResume = unlocked && !unlocking && valid(session, now);
      return pendingResume;
    },
    foreground(session: Session | null, now: number): 'none' | 'resume' | 'authenticate' {
      if (!pendingResume) return 'none';
      pendingResume = false;
      return valid(session, now) ? 'resume' : 'authenticate';
    },
  };
}

export function showLoadingScreen(starting: boolean, locked: boolean, autoUnlockPending: boolean, unlocking: boolean): boolean {
  return starting || (locked && (autoUnlockPending || unlocking));
}

export function readBiometricCredential(stored: string, origin: string): BiometricCredential | null {
  let value: unknown;
  try { value = JSON.parse(stored); }
  catch { throw new Error('The saved session is damaged. Sign in again.'); }
  if (!value || typeof value !== 'object' || !('kind' in value)) return null;
  if (value.kind !== 'biometric' || !('token' in value) || typeof value.token !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/.test(value.token) || !('origin' in value) || value.origin !== origin) {
    throw new Error('The saved biometric credential is invalid. Sign in again.');
  }
  return { kind: 'biometric', token: value.token, origin };
}

export function waitForBiometricPromptReturn(appState: AppStateSource, timeoutMs = 5000): Promise<boolean> {
  if (appState.currentState === 'active') return Promise.resolve(true);
  // A successful Keychain read can return before React Native reports the foreground.
  return new Promise(resolve => {
    const subscription = appState.addEventListener('change', state => {
      if (state === 'active') finish(true);
    });
    const timer = setTimeout(() => finish(false), timeoutMs);
    function finish(active: boolean) {
      clearTimeout(timer);
      subscription.remove();
      resolve(active);
    }
  });
}

export function trackBiometricForeground(appState: AppStateSource) {
  let interrupted = appState.currentState === 'background';
  let finishWaiting: ((active: boolean) => void) | undefined;
  const isActive = () => !interrupted && appState.currentState === 'active';
  const subscription = appState.addEventListener('change', state => {
    if (state === 'background') interrupted = true;
    if (interrupted || state === 'active') finishWaiting?.(isActive());
  });
  return {
    isActive,
    waitForActive(timeoutMs = 2000): Promise<boolean> {
      if (isActive()) return Promise.resolve(true);
      if (interrupted || appState.currentState !== 'inactive') return Promise.resolve(false);
      // iOS may resolve biometric authentication before dismissing its system prompt.
      return new Promise(resolve => {
        const timer = setTimeout(() => finishWaiting?.(false), timeoutMs);
        finishWaiting = active => {
          clearTimeout(timer);
          finishWaiting = undefined;
          resolve(active);
        };
      });
    },
    dispose() {
      finishWaiting?.(false);
      subscription.remove();
    },
  };
}

export function readSession(stored: string, origin: string, now = Date.now()): Session | null {
  let value: unknown;
  try { value = JSON.parse(stored); }
  catch { throw new Error('The saved session is damaged. Sign in again.'); }
  if (!value || typeof value !== 'object'
    || !('token' in value) || typeof value.token !== 'string' || !value.token
    || !('expiresAt' in value) || typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt)
    || !('origin' in value) || value.origin !== origin
    || !('admin' in value) || !value.admin || typeof value.admin !== 'object'
    || !('id' in value.admin) || typeof value.admin.id !== 'string'
    || !('email' in value.admin) || typeof value.admin.email !== 'string') {
    throw new Error('The saved session is invalid. Sign in again.');
  }
  if (value.expiresAt <= now) return null;
  return { token: value.token, expiresAt: value.expiresAt, origin, admin: { id: value.admin.id, email: value.admin.email } };
}
