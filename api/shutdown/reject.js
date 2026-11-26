/**
 * api/shutdown/reject.js
 *
 * Vercel Serverless Function — POST /api/shutdown/reject
 *
 * Rejects a pending shutdown request using the single-use approval token.
 * Invalidates the token permanently so it cannot be used again.
 */

import { setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';
import {
  SHUTDOWN_REQUESTS_COLLECTION,
  sha256,
  timingSafeEqual,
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

  const { requestId, token, rejectionReason = '' } = req.body || {};
  const cleanRequestId = String(requestId || '').trim();
  const cleanToken = String(token || '').trim();

  if (!cleanRequestId || !cleanToken) {
    return res.status(400).json({ error: 'Missing requestId or token parameter.' });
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
    const providedHash = sha256(cleanToken);

    if (!timingSafeEqual(providedHash, data.tokenHash)) {
      return res.status(401).json({ error: 'Invalid approval token.' });
    }

    if (data.status !== 'pending') {
      return res.status(400).json({
        error: `Request cannot be rejected because it is already '${data.status}'.`,
      });
    }

    const now = Date.now();
    await docRef.update({
      status: 'rejected',
      rejectedAt: now,
      rejectionReason: String(rejectionReason || 'Rejected by Application Owner').trim().slice(0, 500),
    });

    await recordShutdownAudit({
      action: 'request_rejected',
      requestId: cleanRequestId,
      adminUid: data.adminUid,
      adminEmail: data.adminEmail,
      shutdownMode: data.shutdownMode,
      status: 'success',
      details: {
        reason: rejectionReason,
        rejectedAt: now,
      },
      clientIp,
    });

    return res.status(200).json({
      success: true,
      message: 'Shutdown request was successfully rejected. Portals remain fully active.',
    });
  } catch (err) {
    console.error('[shutdown-reject] Error:', err);
    return res.status(500).json({ error: 'Failed to reject shutdown request.' });
  }
}
