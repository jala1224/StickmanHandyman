import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));

test('native splash and in-app loading screen use the same bundled logo', () => {
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const splash = config.expo.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen');
  assert.ok(splash);
  assert.equal(splash[1].image, './assets/logo.png');
  assert.ok(existsSync(path.join(root, splash[1].image)));
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.match(app, /showLoadingScreen\(starting, locked, autoUnlockPending, unlockRunning\.current\)[\s\S]*?require\('\.\/assets\/logo\.png'\)[\s\S]*?<LoadingRing \/>/);
  assert.match(app, /accessibilityRole="progressbar" accessibilityLabel="Loading Stickman Handyman"/);
});

test('vector icons have their required font native dependency and config plugin', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.ok(manifest.dependencies['expo-font']);
  assert.equal(lock.packages[''].dependencies['expo-font'], manifest.dependencies['expo-font']);
  assert.ok(config.expo.plugins.includes('expo-font'));
  assert.ok(require.resolve('expo-font/package.json'));
});

test('native config supplies biometric/location permissions and gates the Apple Tap to Pay entitlement', () => {
  const profiles = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8')).build;
  for (const [profile, entitled] of [['production', false], ['development', false], ['development-tap-to-pay', true]] as const) {
    const result = spawnSync(process.execPath, [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, EXPO_PUBLIC_TAP_TO_PAY_ENABLED: 'true', ...profiles[profile].env },
    });
    assert.equal(result.status, 0, result.stderr);
    const config: {
      scheme: string;
      ios: { bundleIdentifier: string; infoPlist: Record<string, unknown>; entitlements: Record<string, unknown> };
    } = JSON.parse(result.stdout);
    assert.equal(config.scheme, 'stickmanhandyman');
    assert.equal(config.ios.bundleIdentifier, 'com.stickmanhandyman.admin');
    assert.equal(config.ios.infoPlist.NSFaceIDUsageDescription, 'Use Face ID to unlock your Stickman Handyman admin session.');
    assert.equal(config.ios.infoPlist.NSLocationWhenInUseUsageDescription, 'Your location is required to accept in-person payments with Stripe.');
    assert.equal(config.ios.entitlements['com.apple.developer.proximity-reader.payment.acceptance'], entitled ? true : undefined, profile);
  }
});
