import React, { useState } from 'react';
import { Link } from 'react-router-dom';

export default function ShutdownRecoveryPage() {
  const [securityKey, setSecurityKey] = useState('');
  const [reason, setReason] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  const handleReactivate = async (e) => {
    e.preventDefault();
    if (!securityKey.trim()) {
      setError('Please enter the application security key.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/shutdown/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          securityKey: securityKey.trim(),
          reason: reason.trim() || 'Owner Portal Reactivation',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to reactivate portals.');
      } else {
        setSuccess(true);
      }
    } catch (err) {
      setError('Network error while processing reactivation.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-xl bg-white/95 rounded-2xl shadow-xl border border-slate-200/80 overflow-hidden backdrop-blur-md">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-6 py-5 border-b border-slate-800">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-xl overflow-hidden p-[1px] bg-gradient-to-tr from-sky-400 to-indigo-500">
            <img src="/app-logo.png" alt="KCET GenZ" className="w-full h-full object-cover rounded-[10px]" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight">KCET GenZ</h1>
            <span className="text-[11px] text-slate-300 font-medium">Owner Portal Recovery & Reactivation</span>
          </div>
        </div>
      </div>

      <div className="p-6 sm:p-7">
        {success ? (
          <div className="text-center py-4">
            <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4 border border-emerald-200">
              <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-slate-900">Portals Reactivated Successfully</h2>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Student and Mentor Portals are now back online. All users can access their accounts normally.
            </p>
            <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
              <Link
                to="/owner/shutdown-status"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
              >
                View Live Status →
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleReactivate}>
            <div className="mb-5 pb-4 border-b border-slate-100">
              <h2 className="text-lg font-bold text-slate-900">Reactivate Student & Mentor Portals</h2>
              <p className="text-xs text-slate-500 mt-1">
                Restore full service access after temporary or emergency maintenance. Enter the owner security key to authorize.
              </p>
            </div>

            <div className="mb-4">
              <label className="block text-xs font-bold text-slate-700 mb-2 uppercase tracking-wider">
                Application Security Key
              </label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={securityKey}
                  onChange={(e) => {
                    setSecurityKey(e.target.value);
                    setError(null);
                  }}
                  placeholder="Enter security key"
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-all pr-12"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                  tabIndex={-1}
                >
                  {showKey ? (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-xs font-bold text-slate-700 mb-2 uppercase tracking-wider">
                Reactivation Reason / Note (Optional)
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Maintenance complete, restoring portals"
                className="w-full px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
              />
            </div>

            {error && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <div className="pt-2">
              <button
                type="submit"
                disabled={loading || !securityKey.trim()}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Reactivating Portals...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>Reactivate All Portals Now</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 text-center">
        <Link to="/owner/shutdown-status" className="text-[11px] text-blue-600 hover:text-blue-800 font-medium">
          ← Check Live Portal Status
        </Link>
      </div>
    </div>
  );
}
