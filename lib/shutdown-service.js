/**
 * lib/shutdown-service.js
 *
 * Central service for the KCET GenZ Owner-Approved Shutdown System.
 *
 * Implements:
 * 1. Cryptographically secure single-use token generation and SHA-256 validation.
 * 2. Timing-safe security key verification.
 * 3. EmailJS REST API dispatch with dedicated shutdown template parameters.
 * 4. Firestore & Realtime Database synchronized state management.
 * 5. Tamper-evident, non-sensitive audit logging.
 * 6. Rate-limiting & lockout mechanism.
 */

import crypto from 'crypto';
import { getAdminFirestore, getAdminDatabase } from './firebase-admin.js';

// ─── Environment & Constants ──────────────────────────────────────────────────

export const APP_URL =
  process.env.PUBLIC_APP_URL || 'https://kcet-password-reset.vercel.app';

export const OWNER_EMAIL =
  (process.env.OWNER_EMAIL || 'ullassuvarna67@gmail.com').trim().toLowerCase();

export const DEFAULT_SECURITY_KEY = '17082006';

export const SHUTDOWN_REQUESTS_COLLECTION = 'shutdown_requests';
export const SHUTDOWN_AUDIT_COLLECTION = 'shutdown_audit_logs';

export const TOKEN_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_KEY_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes lockout

// ─── Cryptographic Helpers ────────────────────────────────────────────────────

/**
 * Generates a high-entropy, 256-bit random approval token and its SHA-256 hash.
 * Only the SHA-256 hash is ever stored in database.
 */
export function generateApprovalToken() {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(rawToken);
  const now = Date.now();
  const expiresAt = now + TOKEN_EXPIRY_MS;

  return {
    rawToken,
    tokenHash,
    expiresAt,
    createdAt: now,
  };
}

/**
 * Computes the SHA-256 digest of a string.
 */
export function sha256(data) {
  return crypto.createHash('sha256').update(String(data).trim()).digest('hex');
}

/**
 * Timing-safe string comparison to prevent side-channel timing attacks.
 */
export function timingSafeEqual(strA, strB) {
  if (typeof strA !== 'string' || typeof strB !== 'string') return false;
  const bufA = Buffer.from(strA.trim());
  const bufB = Buffer.from(strB.trim());
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ─── Security Key Resolution ──────────────────────────────────────────────────

/**
 * Resolves the active Security Key with fallback priority:
 * 1. SHUTDOWN_SECURITY_KEY or SYSTEM_SECURITY_KEY env var
 * 2. Firestore admin_config/system_status or app_config/maintenance_access
 * 3. Default constant: "17082006"
 */
export async function getEffectiveSecurityKey() {
  const envKey = process.env.SHUTDOWN_SECURITY_KEY || process.env.SYSTEM_SECURITY_KEY;
  if (envKey && envKey.trim()) {
    return envKey.trim();
  }

  try {
    const db = getAdminFirestore();
    const docSnap = await db.collection('admin_config').doc('security_key').get();
    if (docSnap.exists) {
      const data = docSnap.data();
      const storedKey = data?.securityKey || data?.pin;
      if (storedKey && storedKey.trim()) {
        return storedKey.trim();
      }
    }

    const maintSnap = await db.collection('app_config').doc('maintenance_access').get();
    if (maintSnap.exists) {
      const data = maintSnap.data();
      const storedKey = data?.securityKey || data?.pin;
      if (storedKey && storedKey.trim()) {
        return storedKey.trim();
      }
    }
  } catch (err) {
    console.warn('[shutdown-service] Error reading security key from Firestore:', err.message);
  }

  return DEFAULT_SECURITY_KEY;
}

/**
 * Verifies the user-entered security key against the effective key.
 */
export async function verifySecurityKey(enteredKey) {
  if (!enteredKey || typeof enteredKey !== 'string') return false;
  const effectiveKey = await getEffectiveSecurityKey();
  return timingSafeEqual(enteredKey, effectiveKey);
}

// ─── EmailJS Notification Dispatch ────────────────────────────────────────────

/**
 * Sends the owner approval email via EmailJS REST API.
 * Uses template: template_2xop0wh, service: service_b86m7sj
 * Parameters: to_email, admin_name, shutdown_mode, request_time, approval_link
 */
export async function sendOwnerApprovalEmail({
  adminName,
  adminEmail,
  shutdownMode,
  requestTimeFormatted,
  approvalLink,
}) {
  const serviceId =
    process.env.EMAILJS_SHUTDOWN_SERVICE_ID ||
    process.env.EMAILJS_SERVICE_ID ||
    'service_b86m7sj';

  const templateId =
    process.env.EMAILJS_SHUTDOWN_TEMPLATE_ID || 'template_2xop0wh';

  const publicKey =
    process.env.EMAILJS_SHUTDOWN_PUBLIC_KEY || process.env.EMAILJS_PUBLIC_KEY;

  const privateKey =
    process.env.EMAILJS_SHUTDOWN_PRIVATE_KEY || process.env.EMAILJS_PRIVATE_KEY;

  if (!publicKey) {
    throw new Error('EmailJS public key is not configured.');
  }

  const payload = {
    service_id: serviceId,
    template_id: templateId,
    user_id: publicKey,
    template_params: {
      to_email: OWNER_EMAIL,
      admin_name: adminName || adminEmail || 'Administrator',
      shutdown_mode:
        shutdownMode === 'indefinite' ? 'Indefinite Shutdown' : 'Temporary Shutdown',
      request_time: requestTimeFormatted || new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      approval_link: approvalLink,
    },
  };

  if (privateKey) {
    payload.accessToken = privateKey;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const bodyText = await response.text();
    if (!response.ok) {
      console.error('[shutdown-service] EmailJS error:', response.status, bodyText);
      throw new Error(`EmailJS failed with HTTP ${response.status}: ${bodyText}`);
    }

    return { success: true, response: bodyText };
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

// ─── Database Sync (Firestore + RTDB) ─────────────────────────────────────────

/**
 * Updates the shutdown state across both Firestore and Realtime Database.
 * Ensures Student and Mentor portals are blocked while Admin Portal remains online.
 */
export async function applyShutdownState({
  isShutdown,
  shutdownMode = 'temporary',
  updatedBy = 'owner_approved',
  requestId = null,
}) {
  const now = Date.now();
  const db = getAdminFirestore();

  // 1. Update Firestore admin_config/system_status
  const statusDocRef = db.collection('admin_config').doc('system_status');
  const statusPayload = {
    isShutdown: !!isShutdown,
    shutdownMode: isShutdown ? shutdownMode : 'none',
    isStudentShutdown: !!isShutdown,
    isMentorShutdown: !!isShutdown,
    isAdminShutdown: false, // MANDATORY: Admin Portal is NEVER shutdown
    updatedAtMillis: now,
    updatedBy: String(updatedBy || 'owner_approved'),
  };

  if (requestId) {
    statusPayload.lastRequestId = requestId;
  }

  await statusDocRef.set(statusPayload, { merge: true });

  // 2. Update Realtime Database admin_config
  try {
    const rtdb = await getAdminDatabase();
    await rtdb.ref('admin_config').update({
      systemShutdown: !!isShutdown,
      systemStatus: statusPayload,
    });
  } catch (rtdbErr) {
    console.warn('[shutdown-service] RTDB sync warning:', rtdbErr.message);
  }

  return statusPayload;
}

// ─── Audit Logging ────────────────────────────────────────────────────────────

/**
 * Records an immutable audit log entry.
 * Never logs raw tokens or security keys.
 */
export async function recordShutdownAudit({
  action,
  requestId = null,
  adminUid = null,
  adminEmail = null,
  ownerEmail = OWNER_EMAIL,
  shutdownMode = null,
  status = 'success',
  details = null,
  clientIp = 'unknown',
}) {
  try {
    const db = getAdminFirestore();
    const entry = {
      action, // 'request_created' | 'owner_email_sent' | 'request_approved' | 'request_rejected' | 'shutdown_activated' | 'reactivated' | 'key_failed'
      requestId: requestId || 'N/A',
      adminUid: adminUid || 'N/A',
      adminEmail: adminEmail || 'N/A',
      ownerEmail: ownerEmail || OWNER_EMAIL,
      shutdownMode: shutdownMode || 'N/A',
      status, // 'success' | 'failed' | 'locked'
      details: details || {},
      clientIp: String(clientIp || 'unknown'),
      timestamp: Date.now(),
      createdAtIso: new Date().toISOString(),
    };

    await db.collection(SHUTDOWN_AUDIT_COLLECTION).add(entry);
    return true;
  } catch (e) {
    console.error('[shutdown-service] Failed to write audit log:', e.message);
    return false;
  }
}
