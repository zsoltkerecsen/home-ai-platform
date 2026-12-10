/**
 * Home AI: the member's own budget and per-answer usage (read from the Home AI gateway),
 * and family invites for admins. Mounted at /api/homeai.
 *
 * The browser never talks to the gateway: this route asks it on the member's behalf, with the
 * gateway key from the server environment and the member's id taken from the login session.
 */
const express = require('express');
const { logger } = require('@librechat/data-schemas');
const { SystemRoles } = require('librechat-data-provider');
const { createInvite } = require('@librechat/api');
const { requireJwtAuth } = require('~/server/middleware');
const { createToken, findToken, findUser } = require('~/models');

const router = express.Router();
const GATEWAY_URL = (process.env.HOMEAI_GATEWAY_URL || 'http://gateway:8080').replace(/\/+$/, '');

async function askGateway(path, userId) {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    headers: {
      authorization: `Bearer ${process.env.GATEWAY_API_KEY ?? ''}`,
      'x-user-id': String(userId),
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`gateway ${path} answered ${res.status}`);
  }
  return res.json();
}

router.use(requireJwtAuth);

/** How long a member may be idle before the browser signs them out (IDLE_LOGOUT_MINUTES, 0 = never). */
router.get('/session', (_req, res) => {
  const raw = process.env.IDLE_LOGOUT_MINUTES;
  const minutes = raw == null || raw.trim() === '' ? 10 : Number(raw);
  res.json({ idleMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 0 });
});

router.get('/budget', async (req, res) => {
  try {
    res.json(await askGateway('/v1/me/budget', req.user.id));
  } catch (err) {
    logger.warn('[homeai] budget unavailable', err);
    res.status(502).json({ message: 'Budget is not available right now.' });
  }
});

router.get('/usage', async (req, res) => {
  const conversationId = String(req.query.conversationId ?? '');
  if (!conversationId) {
    return res.status(400).json({ message: 'conversationId is required' });
  }
  try {
    const q = new URLSearchParams({ conversationId });
    res.json(await askGateway(`/v1/me/usage?${q}`, req.user.id));
  } catch (err) {
    logger.warn('[homeai] usage unavailable', err);
    res.status(502).json({ message: 'Usage is not available right now.' });
  }
});

/** Creates an invite token. The browser builds the link from the address it is on,
 *  so the link works whichever address (temporary tunnel or own domain) the admin uses. */
router.post('/invites', async (req, res) => {
  if (req.user.role !== SystemRoles.ADMIN) {
    return res.status(403).json({ message: 'Only the family admin can invite.' });
  }
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  try {
    if (await findUser({ email }, '_id')) {
      return res.status(409).json({ message: `${email} already has an account.` });
    }
    const token = await createInvite(email, { createToken, findToken });
    if (typeof token !== 'string') {
      throw new Error('no invite token');
    }
    logger.info(`[homeai] invite created for ${email} by ${req.user.email}`);
    res.json({ email, token, expiresInDays: 7 });
  } catch (err) {
    logger.error('[homeai] invite failed', err);
    res.status(500).json({ message: 'Could not create the invite.' });
  }
});

module.exports = router;
