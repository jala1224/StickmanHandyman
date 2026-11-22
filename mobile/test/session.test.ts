import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppStateStatus } from 'react-native';
import { readBiometricCredential, readSession, showLoadingScreen, trackBiometricForeground, waitForBiometricPromptReturn } from '../src/session.ts';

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
