/**
 * api/shutdown/[action].js
 *
 * Consolidated Vercel Serverless Function Router for KCET GenZ Shutdown System.
 *
 * Consolidates all shutdown endpoints into a single serverless function to stay
 * well within Vercel Hobby plan limits (max 12 serverless functions per deployment).
 *
 * Dispatches:
 * - POST     /api/shutdown/request
 * - GET/POST /api/shutdown/validate-token
 * - POST     /api/shutdown/reject
 * - POST     /api/shutdown/verify-and-activate
 * - GET      /api/shutdown/status
 * - POST     /api/shutdown/recovery
 * - GET      /api/shutdown/audit-logs
 */

import { requireAdmin, setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';
import {
  APP_URL,
  OWNER_EMAIL,
  SHUTDOWN_REQUESTS_COLLECTION,
  SHUTDOWN_AUDIT_COLLECTION,
  MAX_KEY_ATTEMPTS,
  LOCKOUT_DURATION_MS,
  generateApprovalToken,
  sha256,
  timingSafeEqual,
  getEffectiveSecurityKey,
  verifySecurityKey,
  sendOwnerApprovalEmail,
  applyShutdownState,
  recordShutdownAudit,
} from '../../lib/shutdown-service.js';

export default async function handler(req, res) {
  setCorsAndSecurityHeaders(res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Determine action from URL query or path
  const action = (req.query?.action || '').trim().toLowerCase();
  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';

  switch (action) {
    // ─────────────────────────────────────────────────────────────────────────
    // 1. REQUEST SHUTDOWN (Admin -> Pending Request + Owner Email)
    // ─────────────────────────────────────────────────────────────────────────
    case 'request': {
      if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed. Use POST.' });
      }

      let adminDecoded;
      try {
        adminDecoded = await requireAdmin(req);
      } catch (authErr) {
        return res.status(authErr.status || 401).json({ error: authErr.message });
      }

      const adminEmail = (adminDecoded.email || '').toLowerCase().trim();
      const adminUid = adminDecoded.uid || adminDecoded.sub || 'admin';
      const adminName = adminDecoded.name || adminEmail.split('@')[0];

      const { shutdownMode = 'temporary', reason = '' } = req.body || {};
      const validMode = shutdownMode === 'indefinite' ? 'indefinite' : 'temporary';

      try {
        const db = getAdminFirestore();
        const { rawToken, tokenHash, expiresAt, createdAt } = generateApprovalToken();
        const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

        const requestDoc = {
          requestId,
          adminUid,
          adminEmail,
          adminName,
          shutdownMode: validMode,
          reason: String(reason || '').trim().slice(0, 500),
          tokenHash,
          status: 'pending',
          createdAt,
          expiresAt,
          failedAttempts: 0,
          lockedUntil: 0,
          approvedAt: null,
          rejectedAt: null,
          clientIp: String(clientIp),
        };

        await db.collection(SHUTDOWN_REQUESTS_COLLECTION).doc(requestId).set(requestDoc);

        const approvalLink = `${APP_URL}/owner/shutdown-approval?requestId=${encodeURIComponent(requestId)}&token=${encodeURIComponent(rawToken)}`;

        const requestTimeFormatted = new Date(createdAt).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'medium',
          timeStyle: 'short',
        });

        let emailSent = false;
        let emailError = null;

        try {
          await sendOwnerApprovalEmail({
            adminName,
            adminEmail,
            shutdownMode: validMode,
            requestTimeFormatted,
            approvalLink,
          });
          emailSent = true;
        } catch (mailErr) {
          console.error('[shutdown-router/request] Email dispatch failed:', mailErr.message);
          emailError = mailErr.message;
        }

        await recordShutdownAudit({
          action: 'request_created',
          requestId,
          adminUid,
          adminEmail,
          shutdownMode: validMode,
          status: 'success',
          details: {
            reason: requestDoc.reason,
            emailSent,
            emailError,
            expiresAt,
          },
          clientIp,
        });

        return res.status(200).json({
          success: true,
          requestId,
          status: 'pending',
          emailSent,
          expiresAt,
          message:
            'Shutdown request submitted successfully! An approval email has been sent to the application owner. Shutdown will take effect only after owner approval and security verification.',
        });
      } catch (err) {
        console.error('[shutdown-router/request] Error:', err);
        return res.status(500).json({ error: 'Failed to create shutdown request.' });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2. VALIDATE TOKEN (Owner Link Verification)
    // ─────────────────────────────────────────────────────────────────────────
    case 'validate-token': {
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

        if (!timingSafeEqual(providedHash, data.tokenHash)) {
          return res.status(401).json({
            valid: false,
            error: 'Invalid or malformed approval token.',
          });
        }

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

        // Track when owner opens/views the link
        if (!data.seenAt && data.status === 'pending') {
          try {
            await docRef.update({ seenAt: now });
            data.seenAt = now;
          } catch (e) {
            console.warn('[validate-token] failed to record seenAt:', e.message);
          }
        }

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

        const isLocked = data.lockedUntil && now < data.lockedUntil;
        const lockRemainingSeconds = isLocked ? Math.ceil((data.lockedUntil - now) / 1000) : 0;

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
        console.error('[shutdown-router/validate-token] Error:', err);
        return res.status(500).json({
          valid: false,
          error: 'Internal server error validating approval token.',
        });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 3. REJECT REQUEST (Owner Rejects)
    // ─────────────────────────────────────────────────────────────────────────
    case 'reject': {
      if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed. Use POST.' });
      }

      const { requestId, token, rejectionReason = '' } = req.body || {};
      const cleanRequestId = String(requestId || '').trim();
      const cleanToken = String(token || '').trim();

      if (!cleanRequestId || !cleanToken) {
        return res.status(400).json({ error: 'Missing requestId or token parameter.' });
      }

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
        console.error('[shutdown-router/reject] Error:', err);
        return res.status(500).json({ error: 'Failed to reject shutdown request.' });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 4. VERIFY SECURITY KEY & ACTIVATE SHUTDOWN
    // ─────────────────────────────────────────────────────────────────────────
    case 'verify-and-activate': {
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

      try {
        const db = getAdminFirestore();
        const docRef = db.collection(SHUTDOWN_REQUESTS_COLLECTION).doc(cleanRequestId);
        const docSnap = await docRef.get();

        if (!docSnap.exists) {
          return res.status(404).json({ error: 'Shutdown request not found.' });
        }

        const data = docSnap.data();
        const now = Date.now();

        if (data.lockedUntil && now < data.lockedUntil) {
          const waitMinutes = Math.ceil((data.lockedUntil - now) / 60000);
          return res.status(429).json({
            error: `Too many failed security key attempts. Verification is locked for ${waitMinutes} more minute(s).`,
            locked: true,
            lockRemainingSeconds: Math.ceil((data.lockedUntil - now) / 1000),
          });
        }

        const providedHash = sha256(cleanToken);
        if (!timingSafeEqual(providedHash, data.tokenHash)) {
          return res.status(401).json({ error: 'Invalid approval token.' });
        }

        if (data.expiresAt && now > data.expiresAt) {
          await docRef.update({ status: 'expired' });
          return res.status(410).json({ error: 'Shutdown request has expired. Please create a new request.' });
        }

        if (data.status !== 'pending') {
          return res.status(400).json({
            error: `Shutdown request is already '${data.status}'. It cannot be approved again.`,
          });
        }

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
              error: 'Incorrect security key. Maximum attempts exceeded. Verification locked for 15 minutes.',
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

        const shutdownMode = data.shutdownMode === 'indefinite' ? 'indefinite' : 'temporary';

        await applyShutdownState({
          isShutdown: true,
          shutdownMode,
          updatedBy: `owner_approved_${cleanRequestId}`,
          requestId: cleanRequestId,
        });

        await docRef.update({
          status: 'approved',
          approvedAt: now,
          failedAttempts: 0,
          lockedUntil: 0,
        });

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
        console.error('[shutdown-router/verify-and-activate] Error:', err);
        return res.status(500).json({
          error: 'An internal server error occurred while activating shutdown.',
        });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 5. STATUS (Public / Healthcheck)
    // ─────────────────────────────────────────────────────────────────────────
    case 'status': {
      if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Method Not Allowed' });
      }

      try {
        const db = getAdminFirestore();
        const docSnap = await db.collection('admin_config').doc('system_status').get();

        let latestRequest = null;
        try {
          const reqSnap = await db
            .collection(SHUTDOWN_REQUESTS_COLLECTION)
            .orderBy('createdAt', 'desc')
            .limit(1)
            .get();
          if (!reqSnap.empty) {
            const rData = reqSnap.docs[0].data();
            const isSeen = !!rData.seenAt;
            let displayLifecycle = 'pending_review';
            if (rData.status === 'approved') {
              displayLifecycle = 'approved';
            } else if (rData.status === 'rejected') {
              displayLifecycle = 'rejected';
            } else if (rData.status === 'expired') {
              displayLifecycle = 'expired';
            } else if (isSeen) {
              displayLifecycle = 'seen';
            } else {
              displayLifecycle = 'sent';
            }

            latestRequest = {
              requestId: rData.requestId,
              status: rData.status,
              displayLifecycle, // 'sent' | 'seen' | 'approved' | 'rejected' | 'expired'
              isSeen,
              seenAt: rData.seenAt || null,
              createdAt: rData.createdAt,
              adminName: rData.adminName,
              adminEmail: rData.adminEmail,
              shutdownMode: rData.shutdownMode,
              approvedAt: rData.approvedAt || null,
              rejectedAt: rData.rejectedAt || null,
            };
          }
        } catch (reqErr) {
          console.warn('[shutdown-router/status] latestRequest query warning:', reqErr.message);
        }

        if (!docSnap.exists) {
          return res.status(200).json({
            isShutdown: false,
            shutdownMode: 'none',
            isStudentShutdown: false,
            isMentorShutdown: false,
            isAdminShutdown: false,
            updatedAtMillis: Date.now(),
            updatedBy: 'system_default',
            latestRequest,
          });
        }

        const data = docSnap.data() || {};
        const isOverallShutdown = !!data.isShutdown;
        const isStudentShutdown = isOverallShutdown
          ? (data.isStudentShutdown !== undefined ? !!data.isStudentShutdown : true)
          : false;
        const isMentorShutdown = isOverallShutdown
          ? (data.isMentorShutdown !== undefined ? !!data.isMentorShutdown : true)
          : false;
        const shutdownMode = isOverallShutdown ? (data.shutdownMode || 'temporary') : 'none';

        // Auto-heal stale Firestore fields if isShutdown is false but sub-flags were left true
        if (!isOverallShutdown && (data.isStudentShutdown || data.isMentorShutdown || data.shutdownMode !== 'none')) {
          docSnap.ref.update({
            isStudentShutdown: false,
            isMentorShutdown: false,
            shutdownMode: 'none',
          }).catch((err) => console.warn('[status] auto-clean warning:', err.message));
        }

        return res.status(200).json({
          isShutdown: isOverallShutdown,
          shutdownMode,
          isStudentShutdown,
          isMentorShutdown,
          isAdminShutdown: false,
          updatedAtMillis: data.updatedAtMillis || null,
          updatedBy: data.updatedBy || 'unknown',
          lastRequestId: data.lastRequestId || null,
          latestRequest,
        });
      } catch (err) {
        console.error('[shutdown-router/status] Error:', err);
        return res.status(500).json({ error: 'Failed to retrieve portal status.' });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 6. RECOVERY (Reactivation via Security Key)
    // ─────────────────────────────────────────────────────────────────────────
    case 'recovery': {
      if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed. Use POST.' });
      }

      const { securityKey, reason = '' } = req.body || {};
      const cleanKey = String(securityKey || '').trim();

      if (!cleanKey) {
        return res.status(400).json({ error: 'Security key is required for reactivation.' });
      }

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
        console.error('[shutdown-router/recovery] Error:', err);
        return res.status(500).json({ error: 'Failed to reactivate portals.' });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 7. AUDIT LOGS (Admin / Owner Protected)
    // ─────────────────────────────────────────────────────────────────────────
    case 'audit-logs': {
      if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Method Not Allowed' });
      }

      try {
        await requireAdmin(req);
      } catch (authErr) {
        return res.status(authErr.status || 401).json({ error: authErr.message });
      }

      try {
        const db = getAdminFirestore();
        const limit = Math.min(parseInt(req.query?.limit, 10) || 50, 100);

        const snapshot = await db
          .collection(SHUTDOWN_AUDIT_COLLECTION)
          .orderBy('timestamp', 'desc')
          .limit(limit)
          .get();

        const logs = [];
        snapshot.forEach((doc) => {
          logs.push({ id: doc.id, ...doc.data() });
        });

        return res.status(200).json({ logs });
      } catch (err) {
        console.error('[shutdown-router/audit-logs] Error:', err);
        return res.status(500).json({ error: 'Failed to retrieve audit logs.' });
      }
    }

    default:
      return res.status(404).json({
        error: `Unknown shutdown action '${action}'. Available actions: request, validate-token, reject, verify-and-activate, status, recovery, audit-logs.`,
      });
  }
}
