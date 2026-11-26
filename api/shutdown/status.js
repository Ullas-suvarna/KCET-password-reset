/**
 * api/shutdown/status.js
 *
 * Vercel Serverless Function — GET /api/shutdown/status
 *
 * Public/Authorized status endpoint reporting the live operational status
 * of KCET GenZ portals (Student, Mentor, Admin).
 */

import { setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';

export default async function handler(req, res) {
  setCorsAndSecurityHeaders(res, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const db = getAdminFirestore();
    const docSnap = await db.collection('admin_config').doc('system_status').get();

    if (!docSnap.exists) {
      return res.status(200).json({
        isShutdown: false,
        shutdownMode: 'none',
        isStudentShutdown: false,
        isMentorShutdown: false,
        isAdminShutdown: false,
        updatedAtMillis: Date.now(),
        updatedBy: 'system_default',
      });
    }

    const data = docSnap.data();
    return res.status(200).json({
      isShutdown: !!data.isShutdown,
      shutdownMode: data.shutdownMode || (data.isShutdown ? 'temporary' : 'none'),
      isStudentShutdown: data.isStudentShutdown !== undefined ? !!data.isStudentShutdown : !!data.isShutdown,
      isMentorShutdown: data.isMentorShutdown !== undefined ? !!data.isMentorShutdown : !!data.isShutdown,
      isAdminShutdown: false, // MANDATORY: Admin Portal is always accessible
      updatedAtMillis: data.updatedAtMillis || null,
      updatedBy: data.updatedBy || 'unknown',
      lastRequestId: data.lastRequestId || null,
    });
  } catch (err) {
    console.error('[shutdown/status] Error:', err);
    return res.status(500).json({ error: 'Failed to retrieve portal status.' });
  }
}
