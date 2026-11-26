/**
 * api/shutdown/validate-token.js
 *
 * Vercel Serverless Function — GET / POST /api/shutdown/validate-token
 *
 * Validates the single-use token provided in the Owner Approval email link.
 * Returns sanitized request details for display on the Owner Approval UI.
 * Never exposes raw token or security keys.
 */

import { setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';
import {
  SHUTDOWN_REQUESTS_COLLECTION,
  sha256,
  timingSafeEqual,
} from '../../lib/shutdown-service.js';

export default async function handler(req, res) {
  setCorsAndSecurityHeaders(res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const requestId = (req.query?.requestId || req.body?.requestId || '').trim();
  const token = (req.query?.token || req.body?.token || '').trim();

  if (!requestId || !token) {
    return res.status(400).json({
      valid: false,
      error: 'Missing requestId or token parameter.',
    });
  }

  try {
    const db = getAdminFirestore();
    const docRef = db.collection(SHUTDOWN_REQUESTS_COLLECTION).doc(requestId);
    const docSnap = await docRef.get();

    if (!docSnap.exists) {
      return res.status(404).json({
        valid: false,
        error: 'Shutdown request not found or has been revoked.',
      });
    }

    const data = docSnap.data();
    const providedHash = sha256(token);

    // Verify token hash with timing-safe comparison
    if (!timingSafeEqual(providedHash, data.tokenHash)) {
      return res.status(401).json({
        valid: false,
        error: 'Invalid or malformed approval token.',
      });
    }

    // Check expiration
    const now = Date.now();
    if (data.expiresAt && now > data.expiresAt) {
      if (data.status === 'pending') {
        await docRef.update({ status: 'expired' });
      }
      return res.status(410).json({
        valid: false,
        status: 'expired',
        error: 'This approval request link has expired. A new request must be created by an administrator.',
      });
    }

    // Check if already finalized
    if (data.status !== 'pending') {
      return res.status(200).json({
        valid: false,
        status: data.status,
        message: `This shutdown request has already been ${data.status}.`,
        request: {
          requestId: data.requestId,
          adminName: data.adminName,
          adminEmail: data.adminEmail,
          shutdownMode: data.shutdownMode,
          status: data.status,
          createdAt: data.createdAt,
          approvedAt: data.approvedAt,
          rejectedAt: data.rejectedAt,
        },
      });
    }

    // Check temporary lockout
    const isLocked = data.lockedUntil && now < data.lockedUntil;
    const lockRemainingSeconds = isLocked ? Math.ceil((data.lockedUntil - now) / 1000) : 0;

    // Return sanitized request info for Owner UI
    return res.status(200).json({
      valid: true,
      status: 'pending',
      isLocked,
      lockRemainingSeconds,
      failedAttempts: data.failedAttempts || 0,
      request: {
        requestId: data.requestId,
        appName: 'KCET GenZ',
        adminName: data.adminName,
        adminEmail: data.adminEmail,
        shutdownMode: data.shutdownMode,
        reason: data.reason || 'Routine / Emergency maintenance',
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
      },
    });
  } catch (err) {
    console.error('[validate-token] Error:', err);
    return res.status(500).json({
      valid: false,
      error: 'Internal server error validating approval token.',
    });
  }
}
