import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = process.env.STICKMAN_DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const dataPath = path.join(dataDir, 'admin-biometric-credentials.json');
const inactivityMs = 30 * 24 * 60 * 60 * 1000;

function load() {
  if (!existsSync(dataPath)) return [];
  const credentials = JSON.parse(readFileSync(dataPath, 'utf8'));
  if (!Array.isArray(credentials)) throw new Error('Invalid biometric credential storage.');
  return credentials;
}

function save(credentials) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const temporaryPath = `${dataPath}.${randomUUID()}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(credentials), { mode: 0o600, flag: 'wx' });
  renameSync(temporaryPath, dataPath);
}

const hash = token => createHash('sha256').update(token).digest('hex');
const passwordBinding = (token, password) => createHmac('sha256', token).update(password).digest('hex');
const validToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);

export function issueBiometricCredential(admin) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const credentials = load().filter(entry => entry.expiresAt > now);
  credentials.push({
    tokenHash: hash(token), adminId: admin.id, email: admin.email,
    passwordBinding: passwordBinding(token, admin.password), expiresAt: now + inactivityMs,
  });
  save(credentials);
  return token;
}

export function redeemBiometricCredential(token, getAdminByEmail) {
  if (!validToken(token)) return null;
  const now = Date.now();
  const credentials = load();
  const credential = credentials.find(entry => entry.tokenHash === hash(token));
  if (!credential || credential.expiresAt <= now) return null;
  const admin = getAdminByEmail(credential.email);
  if (!admin || admin.id !== credential.adminId || passwordBinding(token, admin.password) !== credential.passwordBinding) {
    save(credentials.filter(entry => entry !== credential));
    return null;
  }
  credential.expiresAt = now + inactivityMs;
  save(credentials.filter(entry => entry.expiresAt > now));
  return admin;
}

export function revokeBiometricCredential(token) {
  if (!validToken(token)) return;
  const credentials = load();
  const remaining = credentials.filter(entry => entry.tokenHash !== hash(token));
  if (remaining.length !== credentials.length) save(remaining);
}
