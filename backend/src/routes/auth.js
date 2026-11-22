import { Router } from 'express';
import { z } from 'zod';
import { authenticateAdminLogin, readBearerToken, requireAdmin } from '../middleware/auth.js';
import { getAdminUserByEmail, issueAdminSession, revokeAdminSession } from '../services/store.js';
import { issueBiometricCredential, redeemBiometricCredential, revokeBiometricCredential } from '../services/biometricCredentials.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid login payload.', details: parsed.error.flatten() });
  }

  const session = authenticateAdminLogin(parsed.data.email, parsed.data.password);
  if (!session) {
    return res.status(401).json({ error: 'Invalid admin credentials.' });
  }

  return res.json({
    admin: { id: session.id, email: session.email },
    token: session.token,
    expiresAt: session.expiresAt,
  });
});

authRouter.get('/me', requireAdmin, (req, res) => {
  return res.json({ admin: { id: req.admin.id, email: req.admin.email }, expiresAt: req.admin.expiresAt });
});

authRouter.post('/biometric/enroll', requireAdmin, (req, res) => {
  const admin = getAdminUserByEmail(req.admin.email);
  if (!admin || admin.id !== req.admin.id) return res.status(401).json({ error: 'Admin authentication required.' });
  return res.json({ token: issueBiometricCredential(admin) });
});

authRouter.post('/biometric/refresh', (req, res) => {
  const admin = redeemBiometricCredential(readBearerToken(req), getAdminUserByEmail);
  if (!admin) return res.status(401).json({ error: 'Biometric sign-in expired or was revoked. Sign in with your password.' });
  const session = issueAdminSession(admin);
  return res.json({ admin: { id: admin.id, email: admin.email }, ...session });
});

authRouter.post('/biometric/revoke', (req, res) => {
  revokeBiometricCredential(readBearerToken(req));
  return res.status(204).end();
});

authRouter.post('/logout', (req, res) => {
  revokeAdminSession(readBearerToken(req));
  return res.status(204).end();
});
