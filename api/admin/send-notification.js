/**
 * api/admin/send-notification.js
 *
 * Vercel Serverless Function — POST /api/admin/send-notification
 *
 * Sends real-time Android FCM push notifications (topic broadcast or targeted
 * multicast) using Firebase Admin SDK on the Firebase Spark (free) plan.
 *
 * Uses the existing lib/firebase-admin.js helper (which supports
 * FIREBASE_SERVICE_ACCOUNT_KEY and FIREBASE_SERVICE_ACCOUNT_JSON, and defaults
 * databaseURL to https://kcet-app-c0457-default-rtdb.asia-southeast1.firebasedatabase.app).
 */

import { getMessaging } from 'firebase-admin/messaging';
import {
  initAdmin,
  getAdminAuth,
  getAdminDatabase,
  getAdminFirestore,
} from '../../lib/firebase-admin.js';

const ALLOWED_ADMIN_EMAILS = new Set([
  'ullassuvarna65@gmail.com',
  'ullassuvarna85@gmail.com',
]);

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sanitizeRtdbKeyPreserveCase(value) {
  return String(value || '')
    .trim()
    .replace(/[.$[\]/]/g, '_');
}

function sanitizeRtdbKeyFull(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[.#$[\]@/]/g, '_');
}

function sanitizeDispatchLogKey(notifId) {
  return sanitizeRtdbKeyFull(notifId).slice(0, 180);
}

function collectTokensFromValue(val, tokenSet) {
  if (!val) return;
  if (typeof val === 'string') {
    const t = val.trim();
    if (t.length > 20) tokenSet.add(t);
    return;
  }
  if (typeof val === 'object') {
    if (typeof val.token === 'string') {
      const t = val.token.trim();
      if (t.length > 20) tokenSet.add(t);
      return;
    }
    for (const child of Object.values(val)) {
      if (typeof child === 'string') {
        const t = child.trim();
        if (t.length > 20) tokenSet.add(t);
      } else if (child && typeof child === 'object' && typeof child.token === 'string') {
        const t = child.token.trim();
        if (t.length > 20) tokenSet.add(t);
      }
    }
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed.' });
  }

  try {
    // 1. Authenticate admin using Firebase Admin verifyIdToken
    const authHeader = req.headers['authorization'] || req.headers['Authorization'] || '';
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Authorisation required. Bearer token missing.',
      });
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      return res.status(401).json({
        success: false,
        error: 'Authorisation required. Token empty.',
      });
    }

    initAdmin();
    const adminAuth = await getAdminAuth();

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch (verifyErr) {
      console.error('[send-notification] verifyIdToken failed:', verifyErr.message);
      return res.status(401).json({
        success: false,
        error: 'Invalid or expired Firebase ID token.',
      });
    }

    const callerEmail = String(decoded.email || '').trim().toLowerCase();
    if (decoded.email_verified !== true || !ALLOWED_ADMIN_EMAILS.has(callerEmail)) {
      console.warn(`[send-notification] Forbidden access attempt by: ${callerEmail}`);
      return res.status(403).json({
        success: false,
        error: 'Access denied. Account is not an authorised verified administrator.',
      });
    }

    // 2. Parse & validate request body
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const cleanNotifId = String(body.notifId || '').trim();
    const cleanTitle = String(body.title || '').trim();
    const cleanMessage = String(body.message || '').trim();
    const cleanType = String(body.type || 'ANNOUNCEMENT').trim().toUpperCase();
    const cleanActionType = String(body.actionType || 'NONE').trim();
    const cleanTargetUserId = String(body.targetUserId || '').trim();
    const cleanTargetUserEmail = String(body.targetUserEmail || '').trim().toLowerCase();
    const rawCreatedAt = Number(body.createdAtMillis);
    const cleanCreatedAtMillis = Number.isFinite(rawCreatedAt) && rawCreatedAt > 0
      ? Math.floor(rawCreatedAt)
      : Date.now();

    if (!cleanNotifId || !cleanTitle || !cleanMessage) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: notifId, title, and message are required.',
      });
    }

    // 3. Skip ADMIN-only notifications
    if (cleanTargetUserId.toUpperCase() === 'ADMIN') {
      return res.status(200).json({
        success: true,
        skipped: true,
        notifId: cleanNotifId,
      });
    }

    // 4. Deduplication lock via RTDB transaction at fcmDispatchLog/<sanitizedNotifId>
    const rtdb = await getAdminDatabase();
    const lockKey = sanitizeDispatchLogKey(cleanNotifId);
    const lockRef = rtdb.ref(`fcmDispatchLog/${lockKey}`);

    const txResult = await lockRef.transaction((current) => {
      if (current !== null) {
        return; // Abort transaction: already dispatched
      }
      return {
        notifId: cleanNotifId,
        type: cleanType,
        targetUserId: cleanTargetUserId || 'ALL',
        targetUserEmail: cleanTargetUserEmail,
        dispatchedBy: callerEmail,
        createdAtMillis: cleanCreatedAtMillis,
        lockedAt: Date.now(),
        status: 'DISPATCHING',
      };
    });

    if (!txResult.committed) {
      return res.status(200).json({
        success: true,
        skipped: true,
        duplicate: true,
        notifId: cleanNotifId,
      });
    }

    // 5. Build FCM notification, Android config, and string-only data payload
    const channelId = cleanType.startsWith('ATTACK')
      ? 'kcet_instant_alerts'
      : 'instant_alerts_channel';

    const notification = {
      title: cleanTitle,
      body: cleanMessage,
    };

    const android = {
      priority: 'high',
      notification: {
        channelId,
        sound: 'default',
        defaultVibrateTimings: true,
        visibility: 'public',
        tag: cleanNotifId,
      },
    };

    const isBroadcast =
      (!cleanTargetUserId || cleanTargetUserId.toUpperCase() === 'ALL') &&
      !cleanTargetUserEmail;

    const data = {
      notifId: String(cleanNotifId),
      id: String(cleanNotifId),
      title: String(cleanTitle),
      message: String(cleanMessage),
      type: String(cleanType),
      actionType: String(cleanActionType),
      targetUserId: String(isBroadcast ? 'ALL' : cleanTargetUserId),
      targetUserEmail: String(cleanTargetUserEmail),
      createdAtMillis: String(cleanCreatedAtMillis),
    };

    const messaging = getMessaging(initAdmin());

    // 6. Dispatch via FCM topic or targeted multicast
    if (isBroadcast) {
      const fcmMessageId = await messaging.send({
        topic: 'all_students',
        notification,
        android,
        data,
      });

      await lockRef.update({
        status: 'SENT',
        mode: 'TOPIC',
        fcmMessageId,
        completedAt: Date.now(),
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        mode: 'TOPIC',
        notifId: cleanNotifId,
        fcmMessageId,
      });
    }

    // Targeted delivery: collect unique tokens (length > 20)
    const tokenSet = new Set();

    // 6a. RTDB fcmTokens/<targetUserId> (case-preserved & lowercase)
    if (cleanTargetUserId && cleanTargetUserId.toUpperCase() !== 'ALL') {
      const safeUid = sanitizeRtdbKeyPreserveCase(cleanTargetUserId);
      const safeUidLower = safeUid.toLowerCase();

      const rtdbReads = [rtdb.ref(`fcmTokens/${safeUid}`).get()];
      if (safeUidLower !== safeUid) {
        rtdbReads.push(rtdb.ref(`fcmTokens/${safeUidLower}`).get());
      }
      const uidSnaps = await Promise.allSettled(rtdbReads);
      for (const s of uidSnaps) {
        if (s.status === 'fulfilled' && s.value.exists()) {
          collectTokensFromValue(s.value.val(), tokenSet);
        }
      }
    }

    // 6b. RTDB fcmTokensByEmail/<sanitizedLowercaseEmail>
    if (cleanTargetUserEmail) {
      const safeEmailKey = sanitizeRtdbKeyFull(cleanTargetUserEmail);
      if (safeEmailKey) {
        const emailSnap = await rtdb.ref(`fcmTokensByEmail/${safeEmailKey}`).get().catch(() => null);
        if (emailSnap && emailSnap.exists()) {
          collectTokensFromValue(emailSnap.val(), tokenSet);
        }
      }
    }

    // 6c. Firestore fallback: user_accounts/<targetUserId>.fcmToken, users/<targetUserId>.fcmToken, query users by email
    try {
      const db = getAdminFirestore();

      if (cleanTargetUserId && cleanTargetUserId.toUpperCase() !== 'ALL') {
        const [uaDoc, userDoc] = await Promise.allSettled([
          db.collection('user_accounts').doc(cleanTargetUserId).get(),
          db.collection('users').doc(cleanTargetUserId).get(),
        ]);

        if (uaDoc.status === 'fulfilled' && uaDoc.value.exists) {
          collectTokensFromValue(uaDoc.value.data()?.fcmToken, tokenSet);
        }
        if (userDoc.status === 'fulfilled' && userDoc.value.exists) {
          collectTokensFromValue(userDoc.value.data()?.fcmToken, tokenSet);
        }
      }

      if (cleanTargetUserEmail) {
        const emailQuery = await db
          .collection('users')
          .where('email', '==', cleanTargetUserEmail)
          .limit(5)
          .get();

        emailQuery.forEach((docSnap) => {
          collectTokensFromValue(docSnap.data()?.fcmToken, tokenSet);
        });
      }
    } catch (fsErr) {
      console.warn('[send-notification] Firestore token fallback warning:', fsErr.message);
    }

    const tokens = Array.from(tokenSet);
    if (tokens.length === 0) {
      await lockRef.update({
        status: 'NO_TOKENS',
        mode: 'TARGETED',
        sentCount: 0,
        failureCount: 0,
        completedAt: Date.now(),
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        mode: 'TARGETED',
        notifId: cleanNotifId,
        sentCount: 0,
        failureCount: 0,
      });
    }

    const multicastResponse = await messaging.sendEachForMulticast({
      tokens,
      notification,
      android,
      data,
    });

    await lockRef.update({
      status: 'SENT',
      mode: 'TARGETED',
      sentCount: multicastResponse.successCount,
      failureCount: multicastResponse.failureCount,
      completedAt: Date.now(),
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      mode: 'TARGETED',
      notifId: cleanNotifId,
      sentCount: multicastResponse.successCount,
      failureCount: multicastResponse.failureCount,
    });
  } catch (err) {
    console.error('[send-notification FATAL]:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Internal server error while dispatching notification.',
    });
  }
}
