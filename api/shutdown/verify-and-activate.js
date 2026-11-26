/**
 * api/shutdown/verify-and-activate.js
 *
 * Vercel Serverless Function — POST /api/shutdown/verify-and-activate
 *
 * STEP 5 — SECURITY KEY VERIFICATION & SHUTDOWN ACTIVATION
 *
 * Requires:
 * 1. Valid pending single-use approval token.
 * 2. Valid application security key verified server-side.
 *
 * Protection:
 * - Rate limiting (max 5 failed attempts per request -> 15 min lockout).
 * - Cryptographic timing-safe comparison.
 * - Single-use token invalidation.
 * - Dual Firestore + RTDB state synchronization.
 * - Admin Portal remains 100% accessible (isAdminShutdown: false).
 */

import { setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';
import {
  SHUTDOWN_REQUESTS_COLLECTION,
  MAX_KEY_ATTEMPTS,
  LOCKOUT_DURATION_MS,
  sha256,
  timingSafeEqual,
  verifySecurityKey,
  applyShutdownState,
  recordShutdownAudit,
} from '../../lib/shutdown-service.js';

export default async function handler(req, res) {
  setCorsAndSecurityHeaders(res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed. Use POST.' });
  }

  const { requestId, token, securityKey } = req.body || {};
  const cleanRequestId = String(requestId || '').trim();
  const cleanToken = String(token || '').trim();
  const cleanKey = String(securityKey || '').trim();

  if (!cleanRequestId || !cleanToken || !cleanKey) {
    return res.status(400).json({
      error: 'Missing required parameters: requestId, token, and securityKey are required.',
    });
  }

  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';

  try {
    const db = getAdminFirestore();
    const docRef = db.collection(SHUTDOWN_REQUESTS_COLLECTION).doc(cleanRequestId);
    const docSnap = await docRef.get();

    if (!docSnap.exists) {
      return res.status(404).json({ error: 'Shutdown request not found.' });
    }

    const data = docSnap.data();
    const now = Date.now();

    // 1. Check Lockout State
    if (data.lockedUntil && now < data.lockedUntil) {
      const waitMinutes = Math.ceil((data.lockedUntil - now) / 60000);
      return res.status(429).json({
        error: `Too many failed security key attempts. Verification is locked for ${waitMinutes} more minute(s).`,
        locked: true,
        lockRemainingSeconds: Math.ceil((data.lockedUntil - now) / 1000),
      });
    }

    // 2. Validate Single-Use Approval Token
    const providedHash = sha256(cleanToken);
    if (!timingSafeEqual(providedHash, data.tokenHash)) {
      return res.status(401).json({ error: 'Invalid approval token.' });
    }

    // 3. Verify Expiry & Pending Status
    if (data.expiresAt && now > data.expiresAt) {
      await docRef.update({ status: 'expired' });
      return res.status(410).json({ error: 'Shutdown request has expired. Please create a new request.' });
    }

    if (data.status !== 'pending') {
      return res.status(400).json({
        error: `Shutdown request is already '${data.status}'. It cannot be approved again.`,
      });
    }

    // 4. Verify Application Security Key
    const isKeyValid = await verifySecurityKey(cleanKey);

    if (!isKeyValid) {
      const failedCount = (data.failedAttempts || 0) + 1;
      const updates = { failedAttempts: failedCount };
      let locked = false;
      let waitSeconds = 0;

      if (failedCount >= MAX_KEY_ATTEMPTS) {
        updates.lockedUntil = now + LOCKOUT_DURATION_MS;
        locked = true;
        waitSeconds = Math.ceil(LOCKOUT_DURATION_MS / 1000);
      }

      await docRef.update(updates);

      await recordShutdownAudit({
        action: 'key_failed',
        requestId: cleanRequestId,
        adminUid: data.adminUid,
        adminEmail: data.adminEmail,
        shutdownMode: data.shutdownMode,
        status: locked ? 'locked' : 'failed',
        details: {
          failedAttempts: failedCount,
          locked,
        },
        clientIp,
      });

      if (locked) {
        return res.status(429).json({
          error: `Incorrect security key. Maximum attempts exceeded. Verification locked for 15 minutes.`,
          locked: true,
          lockRemainingSeconds: waitSeconds,
        });
      }

      const remaining = MAX_KEY_ATTEMPTS - failedCount;
      return res.status(401).json({
        error: `Invalid security key. ${remaining} attempt(s) remaining before temporary lockout.`,
        attemptsRemaining: remaining,
      });
    }

    // 5. SUCCESS: Key is Valid — Activate Portal Shutdown
    // Admin portal remains online; Student & Mentor portals blocked.
    const shutdownMode = data.shutdownMode === 'indefinite' ? 'indefinite' : 'temporary';

    await applyShutdownState({
      isShutdown: true,
      shutdownMode,
      updatedBy: `owner_approved_${cleanRequestId}`,
      requestId: cleanRequestId,
    });

    // Mark request approved and invalidate single-use token
    await docRef.update({
      status: 'approved',
      approvedAt: now,
      failedAttempts: 0,
      lockedUntil: 0,
    });

    // Audit Log
    await recordShutdownAudit({
      action: 'shutdown_activated',
      requestId: cleanRequestId,
      adminUid: data.adminUid,
      adminEmail: data.adminEmail,
      shutdownMode,
      status: 'success',
      details: {
        isStudentShutdown: true,
        isMentorShutdown: true,
        isAdminShutdown: false,
        activatedAt: now,
      },
      clientIp,
    });

    return res.status(200).json({
      success: true,
      message: 'KCET GenZ Student and Mentor Portals have been successfully shut down. Admin Portal remains operational.',
      shutdownMode,
      activatedAt: now,
    });
  } catch (err) {
    console.error('[verify-and-activate] Error:', err);
    return res.status(500).json({
      error: 'An internal server error occurred while activating shutdown.',
    });
  }
}
