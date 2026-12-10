import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import type { AppStateStatus } from 'react-native';
import { createBiometricGrace, readBiometricCredential, readSession, showLoadingScreen, trackBiometricForeground, waitForBiometricPromptReturn } from '../src/session.ts';

const origin = 'https://api.example.test';
const session = { token: 'test-token', origin, expiresAt: 2000, admin: { id: 'admin-test', email: 'admin@example.test' } };

test('loading screen stays visible during startup and biometric unlock, but not recovery or a manual lock', () => {
  assert.equal(showLoadingScreen(true, false, false, false), true);
  assert.equal(showLoadingScreen(false, true, true, false), true);
  assert.equal(showLoadingScreen(false, true, false, true), true);
  assert.equal(showLoadingScreen(false, true, false, false), false);
  assert.equal(showLoadingScreen(false, false, false, false), false);
});

test('biometric credentials are scoped to the API and legacy sessions remain distinguishable', () => {
  const credential = { kind: 'biometric', token: 'A'.repeat(43), origin };
  assert.deepEqual(readBiometricCredential(JSON.stringify(credential), origin), credential);
  assert.equal(readBiometricCredential(JSON.stringify(session), origin), null);
  assert.throws(() => readBiometricCredential(JSON.stringify(credential), 'https://other.example.test'), /invalid/);
  assert.throws(() => readBiometricCredential(JSON.stringify({ ...credential, token: 'invalid' }), origin), /invalid/);
  assert.throws(() => readBiometricCredential('{', origin), /damaged/);
});

test('biometric restoration accepts only a valid unexpired session for this API', () => {
  assert.deepEqual(readSession(JSON.stringify(session), origin, 1000), session);
  assert.equal(readSession(JSON.stringify(session), origin, 2000), null);
  assert.throws(() => readSession(JSON.stringify(session), 'https://other.example.test', 1000), /invalid/);
});

test('biometric restoration rejects damaged or malformed session data', () => {
  assert.throws(() => readSession('{', origin), /damaged/);
  for (const value of [null, {}, { ...session, token: '' }, { ...session, admin: null }, { ...session, expiresAt: '2000' }]) {
    assert.throws(() => readSession(JSON.stringify(value), origin, 1000), /invalid/);
  }
});

test('a successful biometric unlock permits background returns for five minutes without extending the window', () => {
  const grace = createBiometricGrace();
  const active = { ...session, expiresAt: 1_000_000 };
  assert.equal(grace.background(true, false, active, 1000), false);
  grace.authenticated(1000);
  assert.equal(grace.background(true, false, active, 2000), true);
  assert.equal(grace.foreground(active, 299_999), 'resume');
  assert.equal(grace.background(true, false, active, 300_000), true);
  assert.equal(grace.foreground(active, 301_000), 'authenticate');
  assert.equal(grace.background(true, false, active, 301_000), false);
  grace.authenticated(400_000);
  assert.equal(grace.background(true, false, active, 400_001), true);
  assert.equal(grace.foreground(active, 400_002), 'resume');
});

test('biometric grace never bypasses manual lock, interrupted unlock, session expiry, or a reversed clock', () => {
  const grace = createBiometricGrace();
  const active = { ...session, expiresAt: 5000 };
  grace.authenticated(1000);
  assert.equal(grace.background(false, false, active, 2000), false);
  assert.equal(grace.foreground(active, 2001), 'none');
  assert.equal(grace.background(true, true, active, 2000), false);
  assert.equal(grace.background(true, false, active, 999), false);
  assert.equal(grace.background(true, false, active, 2000), true);
  assert.equal(grace.foreground(active, 5000), 'authenticate');
  grace.authenticated(1000);
  assert.equal(grace.background(true, false, active, 2000), true);
  grace.clear();
  assert.equal(grace.foreground(active, 2001), 'none');
  assert.equal(grace.background(true, false, active, 2002), false);
});

test('app lifecycle hides the workspace and resumes or prompts according to biometric grace', () => {
  const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const startMarker = "const subscription = AppState.addEventListener('change', state => {";
  const start = source.indexOf(startMarker);
  const end = source.indexOf('\n    });', start);
  assert.ok(start >= 0 && end > start);
  const grace = createBiometricGrace();
  grace.authenticated(1000);
  let now = 2000;
  let autoUnlock = false;
  const locked = { current: false };
  const sessionRef = { current: { ...session, expiresAt: 1_000_000 } as typeof session | null };
  const context = {
    biometricEnabled: true, biometricGrace: { current: grace }, lockedRef: locked, unlockRunning: { current: false },
    biometricTokenRef: { current: 'credential' as string | null }, sessionRef, Date: { now: () => now },
    lock: (value: boolean) => { locked.current = value; }, setForegroundActive: () => {},
    setAutoUnlockPending: (value: boolean) => { autoUnlock = value; },
  };
  const change = vm.runInNewContext(`state => {${source.slice(start + startMarker.length, end)}\n}`, context) as (state: AppStateStatus) => void;
  change('background');
  assert.equal(locked.current, true);
  assert.equal(autoUnlock, false);
  now = 300_999;
  change('active');
  assert.equal(locked.current, false);
  assert.equal(autoUnlock, false);
  change('background');
  now = 301_000;
  change('active');
  assert.equal(locked.current, true);
  assert.equal(autoUnlock, true);
  assert.equal(context.biometricTokenRef.current, null);

  grace.authenticated(400_000);
  locked.current = false;
  now = 400_001;
  change('background');
  sessionRef.current = null;
  change('active');
  assert.equal(locked.current, true);
  assert.equal(autoUnlock, true);
  grace.authenticated(400_000);
  sessionRef.current = { ...session, expiresAt: 1_000_000 };
  locked.current = true;
  change('background');
  change('active');
  assert.equal(locked.current, true);
});

function mockAppState(currentState: AppStateStatus) {
  const listeners = new Set<(state: AppStateStatus) => void>();
  const appState = {
    currentState,
    addEventListener(_type: 'change', listener: (state: AppStateStatus) => void) {
      listeners.add(listener);
      return { remove() { listeners.delete(listener); } };
    },
  };
  return {
    appState,
    change(state: AppStateStatus) {
      appState.currentState = state;
      listeners.forEach(listener => listener(state));
    },
    listeners,
  };
}

test('Face ID can finish while iOS is still dismissing the prompt', async () => {
  const mock = mockAppState('active');
  const foreground = trackBiometricForeground(mock.appState);
  try {
    mock.change('inactive');
    const ready = foreground.waitForActive();
    assert.equal(foreground.isActive(), false);
    mock.change('active');
    assert.equal(await ready, true);
    assert.equal(foreground.isActive(), true);
  } finally { foreground.dispose(); }
  assert.equal(mock.listeners.size, 0);
});

test('leaving the app interrupts biometric unlock even if it is active again', async () => {
  for (const leaveWhileWaiting of [false, true]) {
    const mock = mockAppState('active');
    const foreground = trackBiometricForeground(mock.appState);
    try {
      mock.change('inactive');
      const ready = leaveWhileWaiting ? foreground.waitForActive() : undefined;
      mock.change('background');
      mock.change('active');
      assert.equal(await (ready ?? foreground.waitForActive()), false);
      assert.equal(foreground.isActive(), false);
    } finally { foreground.dispose(); }
  }
});

test('biometric foreground wait times out without an active app', async () => {
  const mock = mockAppState('inactive');
  const foreground = trackBiometricForeground(mock.appState);
  try {
    assert.equal(await foreground.waitForActive(0), false);
  } finally { foreground.dispose(); }
  assert.equal(mock.listeners.size, 0);
});

test('a successful Keychain read waits through the cold-start transition before session validation', async () => {
  const mock = mockAppState('inactive');
  const ready = waitForBiometricPromptReturn(mock.appState, 100);
  mock.change('background');
  assert.equal(mock.listeners.size, 1);
  mock.change('active');
  assert.equal(await ready, true);
  assert.equal(mock.listeners.size, 0);

  const validation = trackBiometricForeground(mock.appState);
  try {
    mock.change('background');
    mock.change('active');
    assert.equal(await validation.waitForActive(), false);
  } finally { validation.dispose(); }
});

test('the Keychain return never permits validation without an active app', async () => {
  const mock = mockAppState('background');
  assert.equal(await waitForBiometricPromptReturn(mock.appState, 0), false);
  assert.equal(mock.listeners.size, 0);
});
