/**
 * api/shutdown/audit-logs.js
 *
 * Vercel Serverless Function — GET /api/shutdown/audit-logs
 *
 * Retrieves immutable audit records for shutdown events.
 * Requires administrator authentication.
 */

import { requireAdmin, setCorsAndSecurityHeaders } from '../../lib/admin-auth.js';
import { getAdminFirestore } from '../../lib/firebase-admin.js';
import { SHUTDOWN_AUDIT_COLLECTION } from '../../lib/shutdown-service.js';

export default async function handler(req, res) {
  setCorsAndSecurityHeaders(res, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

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
    console.error('[audit-logs] Error:', err);
    return res.status(500).json({ error: 'Failed to retrieve audit logs.' });
  }
}
