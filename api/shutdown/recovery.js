/**
 * api/shutdown/recovery.js
 *
 * Vercel Serverless Function — POST /api/shutdown/recovery
 *
 * OWNER PORTAL REACTIVATION / RESTORATION
 *
 * Allows the application owner to restore full access to KCET GenZ
 * Student and Mentor Portals by verifying the application security key.
 * Preserves all database records, accounts, and configurations.
 */

import { setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import {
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

  const { securityKey, reason = '' } = req.body || {};
  const cleanKey = String(securityKey || '').trim();

  if (!cleanKey) {
    return res.status(400).json({ error: 'Security key is required for reactivation.' });
  }

  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';

  try {
    const isKeyValid = await verifySecurityKey(cleanKey);

    if (!isKeyValid) {
      await recordShutdownAudit({
        action: 'key_failed',
        requestId: 'recovery_attempt',
        adminUid: 'recovery',
        adminEmail: 'recovery',
        shutdownMode: 'none',
        status: 'failed',
        details: { reason: 'Invalid security key supplied during recovery' },
        clientIp,
      });

      return res.status(401).json({ error: 'Invalid security key. Access denied.' });
    }

    // Reactivate Portals: set isShutdown = false
    const now = Date.now();
    await applyShutdownState({
      isShutdown: false,
      shutdownMode: 'none',
      updatedBy: 'owner_recovery',
    });

    await recordShutdownAudit({
      action: 'reactivated',
      requestId: 'recovery',
      adminUid: 'owner',
      adminEmail: 'owner',
      shutdownMode: 'none',
      status: 'success',
      details: {
        reason: String(reason || 'Reactivated by owner').trim().slice(0, 500),
        reactivatedAt: now,
      },
      clientIp,
    });

    return res.status(200).json({
      success: true,
      message: 'KCET GenZ Student and Mentor Portals have been reactivated successfully. All services are restored.',
      reactivatedAt: now,
    });
  } catch (err) {
    console.error('[shutdown/recovery] Error:', err);
    return res.status(500).json({ error: 'Failed to reactivate portals.' });
  }
}
