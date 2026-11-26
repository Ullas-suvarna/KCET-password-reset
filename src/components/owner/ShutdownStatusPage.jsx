import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function ShutdownStatusPage() {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  const fetchStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/shutdown/status');
      if (!res.ok) throw new Error('Failed to fetch status');
      const data = await res.json();
      setStatus(data);
    } catch (err) {
      setError('Failed to load portal status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  const formatTime = (ts) => {
    if (!ts) return 'N/A';
    try {
      return new Date(ts).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'medium',
      });
    } catch (e) {
      return String(ts);
    }
  };

  return (
    <div className="w-full max-w-xl bg-white/95 rounded-2xl shadow-xl border border-slate-200/80 overflow-hidden backdrop-blur-md">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-6 py-5 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-xl overflow-hidden p-[1px] bg-gradient-to-tr from-sky-400 to-indigo-500">
            <img src="/app-logo.png" alt="KCET GenZ" className="w-full h-full object-cover rounded-[10px]" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight">KCET GenZ</h1>
            <span className="text-[11px] text-slate-300 font-medium">Live Portal Operational Status</span>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchStatus}
          disabled={loading}
          className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition cursor-pointer"
          title="Refresh Status"
        >
          <svg className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
      </div>

      <div className="p-6">
        {loading && !status ? (
          <div className="py-12 text-center">
            <div className="w-10 h-10 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs text-slate-500">Loading system status...</p>
          </div>
        ) : error ? (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-center text-xs text-red-700">
            {error}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Overall System Banner */}
            <div className={`p-4 rounded-xl border flex items-center justify-between ${status?.isShutdown ? 'bg-amber-50/80 border-amber-200' : 'bg-emerald-50/80 border-emerald-200'}`}>
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 block">
                  Overall System State
                </span>
                <span className={`text-base font-bold ${status?.isShutdown ? 'text-amber-800' : 'text-emerald-800'}`}>
                  {status?.isShutdown ? `Shutdown Active (${status?.shutdownMode || 'temporary'})` : 'All Portals Fully Operational'}
                </span>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${status?.isShutdown ? 'bg-amber-200 text-amber-900' : 'bg-emerald-200 text-emerald-900'}`}>
                {status?.isShutdown ? 'MAINTENANCE' : 'NORMAL'}
              </span>
            </div>

            {/* Portal Cards */}
            {(() => {
              const isStudentOffline = Boolean(status?.isShutdown && status?.isStudentShutdown);
              const isMentorOffline = Boolean(status?.isShutdown && status?.isMentorShutdown);

              return (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Student Portal */}
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-slate-700">Student Portal</span>
                      <span className={`w-2 h-2 rounded-full ${isStudentOffline ? 'bg-red-500' : 'bg-emerald-500'}`} />
                    </div>
                    <span className={`text-xs font-bold ${isStudentOffline ? 'text-red-600' : 'text-emerald-600'}`}>
                      {isStudentOffline ? 'Offline' : 'Online'}
                    </span>
                  </div>

                  {/* Mentor Portal */}
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-slate-700">Mentor Portal</span>
                      <span className={`w-2 h-2 rounded-full ${isMentorOffline ? 'bg-red-500' : 'bg-emerald-500'}`} />
                    </div>
                    <span className={`text-xs font-bold ${isMentorOffline ? 'text-red-600' : 'text-emerald-600'}`}>
                      {isMentorOffline ? 'Offline' : 'Online'}
                    </span>
                  </div>

                  {/* Admin Portal */}
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-slate-700">Admin Portal</span>
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    </div>
                    <span className="text-xs font-bold text-emerald-600">
                      Online (Always)
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Metadata */}
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-[11px] text-slate-500 space-y-1">
              <div className="flex justify-between">
                <span>Last Updated:</span>
                <span className="font-mono text-slate-700">{formatTime(status?.updatedAtMillis)}</span>
              </div>
              <div className="flex justify-between">
                <span>Updated By:</span>
                <span className="font-mono text-slate-700">{status?.updatedBy || 'N/A'}</span>
              </div>
            </div>

            {/* Latest Request Lifecycle Tracker */}
            {status?.latestRequest && (
              <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 text-xs space-y-2">
                <div className="flex items-center justify-between border-b border-slate-200/60 pb-1.5">
                  <span className="font-bold text-slate-700">Latest Shutdown Request</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                    status.latestRequest.status === 'approved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : status.latestRequest.status === 'rejected'
                      ? 'bg-rose-100 text-rose-800'
                      : status.latestRequest.isSeen
                      ? 'bg-sky-100 text-sky-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}>
                    {status.latestRequest.status === 'approved'
                      ? 'Approved'
                      : status.latestRequest.status === 'rejected'
                      ? 'Rejected'
                      : status.latestRequest.isSeen
                      ? 'Seen by Owner 👁️'
                      : 'Sent (Pending Review) ✉️'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 space-y-1">
                  <div className="flex justify-between">
                    <span>Requested By:</span>
                    <span className="font-semibold text-slate-700">{status.latestRequest.adminName || status.latestRequest.adminEmail || 'Admin'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Request Time:</span>
                    <span className="font-mono text-slate-700">{formatTime(status.latestRequest.createdAt)}</span>
                  </div>
                  {status.latestRequest.seenAt && (
                    <div className="flex justify-between text-sky-700">
                      <span>Seen by Owner at:</span>
                      <span className="font-mono font-medium">{formatTime(status.latestRequest.seenAt)}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Actions & Contact Owner */}
            <div className="pt-2 flex flex-col gap-2.5">
              <Link
                to="/owner/shutdown-recovery"
                className="w-full text-center px-4 py-2.5 text-xs font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700 shadow-sm transition"
              >
                Go to Portal Recovery & Reactivation →
              </Link>
              <a
                href="mailto:ullassuvarna67@gmail.com?subject=KCET%20GenZ%20Application%20Shutdown%20Request&body=Hello%20Owner,%0A%0AAn%20administrator%20has%20requested%20shutdown%20for%20KCET%20GenZ%20Student%20and%20Mentor%20portals.%20Please%20review%20and%20approve%20the%20pending%20request%20via%20your%20approval%20email."
                className="w-full text-center px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 transition"
              >
                ✉️ Contact Application Owner (ullassuvarna67@gmail.com)
              </a>
            </div>
          </div>
        )}
      </div>

      <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 text-center">
        <span className="text-[11px] text-slate-400 font-medium">
          KCET GenZ System Control Monitor
        </span>
      </div>
    </div>
  );
}
