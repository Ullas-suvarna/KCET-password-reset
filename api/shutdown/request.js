/**
 * api/shutdown/request.js
 *
 * Vercel Serverless Function — POST /api/shutdown/request
 *
 * STEP 1: ADMIN REQUEST
 * Admin requests shutdown of Student & Mentor Portals.
 * Requires Firebase ID token of an authorized administrator.
 *
 * Actions:
 * 1. Verifies admin authorization.
 * 2. Creates pending shutdown request in Firestore with a SHA-256 hashed approval token.
 * 3. Dispatches owner approval email via EmailJS (template_2xop0wh, service_b86m7sj).
 * 4. Records audit log.
 * 5. Returns pending status (Admin cannot activate shutdown directly).
 */

import { requireAdmin, setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';
import {
  APP_URL,
  OWNER_EMAIL,
  SHUTDOWN_REQUESTS_COLLECTION,
  generateApprovalToken,
  sendOwnerApprovalEmail,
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

  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';

  // 1. Authorize Admin Caller
  let adminDecoded;
  try {
    adminDecoded = await requireAdmin(req);
  } catch (authErr) {
    return res.status(authErr.status || 401).json({ error: authErr.message });
  }

  const adminEmail = (adminDecoded.email || '').toLowerCase().trim();
  const adminUid = adminDecoded.uid || adminDecoded.sub || 'admin';
  const adminName = adminDecoded.name || adminEmail.split('@')[0];

  // 2. Validate Request Body
  const { shutdownMode = 'temporary', reason = '' } = req.body || {};
  const validMode = shutdownMode === 'indefinite' ? 'indefinite' : 'temporary';

  try {
    const db = getAdminFirestore();

    // 3. Generate Cryptographic Approval Token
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
      status: 'pending', // 'pending' | 'approved' | 'rejected' | 'expired'
      createdAt,
      expiresAt,
      failedAttempts: 0,
      lockedUntil: 0,
      approvedAt: null,
      rejectedAt: null,
      clientIp: String(clientIp),
    };

    // Save to Firestore
    await db.collection(SHUTDOWN_REQUESTS_COLLECTION).doc(requestId).set(requestDoc);

    // 4. Construct Secure Owner Approval Link
    const approvalLink = `${APP_URL}/owner/shutdown-approval?requestId=${encodeURIComponent(requestId)}&token=${encodeURIComponent(rawToken)}`;

    // 5. Send Owner Approval Email via EmailJS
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
    } catch (err) {
      console.error('[api/shutdown/request] EmailJS dispatch failed:', err.message);
      emailError = err.message;
    }

    // 6. Record Audit Log
    await recordShutdownAudit({
      action: 'request_created',
      requestId,
      adminUid,
      adminEmail,
      ownerEmail: OWNER_EMAIL,
      shutdownMode: validMode,
      status: emailSent ? 'success' : 'email_failed',
      details: {
        reason,
        emailSent,
        emailError,
      },
      clientIp,
    });

    return res.status(200).json({
      success: true,
      requestId,
      status: 'pending_owner_approval',
      message:
        'Shutdown request submitted. Awaiting approval from the application owner (' +
        OWNER_EMAIL +
        ').',
      emailDelivered: emailSent,
    });
  } catch (error) {
    console.error('[api/shutdown/request] Error:', error);
    return res.status(500).json({
      error: 'Failed to create shutdown request. Please try again.',
    });
  }
}
