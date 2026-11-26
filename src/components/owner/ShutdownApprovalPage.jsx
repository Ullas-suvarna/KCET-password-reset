import React, { useState, useEffect } from 'react';
import { useSearchParams, Link } from 'react-router-dom';

export default function ShutdownApprovalPage() {
  const [searchParams] = useSearchParams();
  const requestId = searchParams.get('requestId') || '';
  const token = searchParams.get('token') || '';

  // State
  const [loading, setLoading] = useState(true);
  const [initialError, setInitialError] = useState(null);
  const [requestData, setRequestData] = useState(null);
  const [alreadyStatus, setAlreadyStatus] = useState(null); // 'approved' | 'rejected' | 'expired'

  // Step 4 vs Step 5
  const [step, setStep] = useState(4); // 4 = confirmation, 5 = security key
  const [securityKey, setSecurityKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [remainingAttempts, setRemainingAttempts] = useState(null);
  const [lockRemaining, setLockRemaining] = useState(0);

  // Success states
  const [approvedSuccess, setApprovedSuccess] = useState(false);
  const [rejectedSuccess, setRejectedSuccess] = useState(false);

  // Validate token on mount
  useEffect(() => {
    if (!requestId || !token) {
      setInitialError('Missing approval request parameters (requestId or token). Please check the link in your email.');
      setLoading(false);
      return;
    }

    async function validate() {
      try {
        const res = await fetch(`/api/shutdown/validate-token?requestId=${encodeURIComponent(requestId)}&token=${encodeURIComponent(token)}`);
        const json = await res.json();

        if (!res.ok) {
          if (json.status === 'expired') {
            setAlreadyStatus('expired');
          } else {
            setInitialError(json.error || 'Failed to validate approval link.');
          }
        } else {
          if (json.valid && json.status === 'pending') {
            setRequestData(json.request);
            if (json.isLocked) {
              setLockRemaining(json.lockRemainingSeconds || 900);
            }
          } else if (json.status) {
            setAlreadyStatus(json.status);
            if (json.request) setRequestData(json.request);
          }
        }
      } catch (err) {
        setInitialError('Network error connecting to approval server.');
      } finally {
        setLoading(false);
      }
    }

    validate();
  }, [requestId, token]);

  // Countdown timer if locked
  useEffect(() => {
    if (lockRemaining <= 0) return;
    const interval = setInterval(() => {
      setLockRemaining((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [lockRemaining]);

  // Handle Reject
  const handleReject = async () => {
    if (!window.confirm('Are you sure you want to REJECT this shutdown request? The portals will remain fully operational.')) {
      return;
    }

    setActionLoading(true);
    setActionError(null);

    try {
      const res = await fetch('/api/shutdown/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, token, rejectionReason: 'Rejected by application owner' }),
      });
      const data = await res.json();

      if (!res.ok) {
        setActionError(data.error || 'Failed to reject request.');
      } else {
        setRejectedSuccess(true);
      }
    } catch (err) {
      setActionError('Network error while processing rejection.');
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Security Key Verification & Activation
  const handleVerifyAndActivate = async (e) => {
    e.preventDefault();
    if (!securityKey.trim()) {
      setActionError('Please enter your application security key.');
      return;
    }

    setActionLoading(true);
    setActionError(null);

    try {
      const res = await fetch('/api/shutdown/verify-and-activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, token, securityKey: securityKey.trim() }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.locked) {
          setLockRemaining(data.lockRemainingSeconds || 900);
          setActionError(data.error || 'Too many failed attempts. Verification locked.');
        } else {
          setActionError(data.error || 'Incorrect security key.');
          if (data.attemptsRemaining !== undefined) {
            setRemainingAttempts(data.attemptsRemaining);
          }
        }
      } else {
        setApprovedSuccess(true);
      }
    } catch (err) {
      setActionError('Network error connecting to verification service.');
    } finally {
      setActionLoading(false);
    }
  };

  // Format timestamp helper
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

  // ─── RENDER: Loading ────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="w-full max-w-lg bg-white/95 rounded-2xl shadow-xl border border-slate-200/80 p-8 text-center backdrop-blur-md">
        <div className="w-12 h-12 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-bold text-slate-800">Verifying Approval Request</h2>
        <p className="text-sm text-slate-500 mt-1">Checking cryptographic authorization token...</p>
      </div>
    );
  }

  // ─── RENDER: Initial Error ──────────────────────────────────────────────────
  if (initialError) {
    return (
      <div className="w-full max-w-lg bg-white/95 rounded-2xl shadow-xl border border-red-200 p-8 text-center backdrop-blur-md">
        <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-200">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-slate-900">Invalid Approval Link</h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">{initialError}</p>
        <div className="mt-6">
          <Link
            to="/owner/shutdown-status"
            className="inline-flex items-center text-xs font-semibold text-blue-600 hover:text-blue-800 underline underline-offset-4"
          >
            Check Live Portal Status →
          </Link>
        </div>
      </div>
    );
  }

  // ─── RENDER: Already Processed / Expired ─────────────────────────────────────
  if (alreadyStatus && !approvedSuccess && !rejectedSuccess) {
    const isExpired = alreadyStatus === 'expired';
    const isApproved = alreadyStatus === 'approved';
    return (
      <div className="w-full max-w-lg bg-white/95 rounded-2xl shadow-xl border border-slate-200/80 p-8 text-center backdrop-blur-md">
        <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4 border ${isExpired ? 'bg-amber-50 text-amber-600 border-amber-200' : isApproved ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
          {isExpired ? (
            <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          ) : isApproved ? (
            <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
            </svg>
          ) : (
            <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          )}
        </div>
        <h2 className="text-xl font-bold text-slate-900 capitalize">
          Request {alreadyStatus}
        </h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">
          {isExpired
            ? 'This single-use shutdown approval token has expired. An administrator must generate a new request if maintenance is required.'
            : isApproved
            ? 'This shutdown request was already approved and executed.'
            : 'This shutdown request was previously rejected.'}
        </p>

        <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            to="/owner/shutdown-status"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
          >
            View Portal Status
          </Link>
          <Link
            to="/owner/shutdown-recovery"
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            Portal Recovery / Restore
          </Link>
        </div>
      </div>
    );
  }

  // ─── RENDER: Success - Rejection ────────────────────────────────────────────
  if (rejectedSuccess) {
    return (
      <div className="w-full max-w-lg bg-white/95 rounded-2xl shadow-xl border border-slate-200/80 p-8 text-center backdrop-blur-md">
        <div className="w-14 h-14 bg-slate-100 text-slate-700 rounded-full flex items-center justify-center mx-auto mb-4 border border-slate-300">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-slate-900">Shutdown Request Rejected</h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">
          You have rejected the shutdown request. All KCET GenZ Student and Mentor portals will remain completely online and accessible.
        </p>
        <div className="mt-6">
          <Link
            to="/owner/shutdown-status"
            className="inline-flex items-center px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
          >
            View Live Portal Status →
          </Link>
        </div>
      </div>
    );
  }

  // ─── RENDER: Success - Activated ────────────────────────────────────────────
  if (approvedSuccess) {
    return (
      <div className="w-full max-w-lg bg-white/95 rounded-2xl shadow-xl border border-amber-200 p-8 text-center backdrop-blur-md">
        <div className="w-14 h-14 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto mb-4 border border-amber-200">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-slate-900">Shutdown Activated Successfully</h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">
          The shutdown has been verified and applied to KCET GenZ.
        </p>

        <div className="mt-6 bg-slate-50 rounded-xl p-4 text-left border border-slate-200 text-xs space-y-2">
          <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
            <span className="text-slate-500 font-medium">Student Portal</span>
            <span className="px-2 py-0.5 rounded font-bold bg-red-100 text-red-700">SHUTDOWN</span>
          </div>
          <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
            <span className="text-slate-500 font-medium">Mentor Portal</span>
            <span className="px-2 py-0.5 rounded font-bold bg-red-100 text-red-700">SHUTDOWN</span>
          </div>
          <div className="flex justify-between items-center py-1">
            <span className="text-slate-500 font-medium">Admin Portal</span>
            <span className="px-2 py-0.5 rounded font-bold bg-emerald-100 text-emerald-700">ONLINE</span>
          </div>
        </div>

        <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            to="/owner/shutdown-status"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
          >
            Portal Status Dashboard
          </Link>
          <Link
            to="/owner/shutdown-recovery"
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            Reactivate Portals
          </Link>
        </div>
      </div>
    );
  }

  // ─── RENDER: Step 4 & Step 5 Card ──────────────────────────────────────────
  return (
    <div className="w-full max-w-xl bg-white/95 rounded-2xl shadow-xl border border-slate-200/80 overflow-hidden backdrop-blur-md">
      {/* Top Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-6 py-5 border-b border-slate-800">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl overflow-hidden p-[1px] bg-gradient-to-tr from-sky-400 to-indigo-500">
              <img src="/app-logo.png" alt="KCET GenZ" className="w-full h-full object-cover rounded-[10px]" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight">KCET GenZ</h1>
              <span className="text-[11px] text-slate-300 font-medium">Owner Shutdown Verification</span>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-wider uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40">
            {step === 4 ? 'Step 1 of 2' : 'Step 2 of 2'}
          </span>
        </div>
      </div>

      <div className="p-6 sm:p-7">
        {step === 4 ? (
          // ── STEP 4: OWNER CONFIRMATION ──
          <div>
            <div className="mb-5 pb-5 border-b border-slate-100">
              <h2 className="text-lg font-bold text-slate-900">Request Application Shutdown</h2>
              <p className="text-xs text-slate-500 mt-1">
                Please carefully review the administrator request details below.
              </p>
            </div>

            {/* Request Details Box */}
            <div className="bg-slate-50/80 rounded-xl p-4 border border-slate-200/80 mb-5 text-xs space-y-2.5">
              <div className="flex justify-between items-center py-1 border-b border-slate-200/50">
                <span className="text-slate-500 font-medium">Application</span>
                <span className="font-semibold text-slate-800">KCET GenZ</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200/50">
                <span className="text-slate-500 font-medium">Requested By</span>
                <span className="font-semibold text-slate-800">
                  {requestData?.adminName || 'Admin'} ({requestData?.adminEmail || 'N/A'})
                </span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200/50">
                <span className="text-slate-500 font-medium">Request Time</span>
                <span className="font-mono text-slate-700">{formatTime(requestData?.createdAt)}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200/50">
                <span className="text-slate-500 font-medium">Shutdown Mode</span>
                <span className="px-2 py-0.5 rounded font-semibold text-[11px] bg-indigo-100 text-indigo-700 capitalize">
                  {requestData?.shutdownMode || 'Temporary'}
                </span>
              </div>
              {requestData?.reason && (
                <div className="py-1">
                  <span className="text-slate-500 font-medium block mb-1">Reason</span>
                  <span className="text-slate-700 italic bg-white p-2 rounded border border-slate-200 block">
                    "{requestData.reason}"
                  </span>
                </div>
              )}
            </div>

            {/* Mandatory Scope Explanation */}
            <div className="p-4 rounded-xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs mb-6 leading-relaxed">
              <div className="flex items-start space-x-2.5">
                <svg className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <div>
                  <p className="font-semibold mb-1">Notice & Protection Guarantee:</p>
                  <p>
                    An administrator has requested shutdown of the KCET GenZ <strong>Student and Mentor Portals</strong>.
                    The <strong>Admin Portal will remain accessible</strong>.
                    All student data, mentor accounts, Firestore records, and Firebase Authentication are strictly preserved.
                  </p>
                </div>
              </div>
            </div>

            {actionError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                {actionError}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={handleReject}
                disabled={actionLoading}
                className="w-full sm:w-1/2 px-4 py-2.5 text-xs font-semibold rounded-xl border border-red-200 bg-red-50/60 text-red-700 hover:bg-red-100 hover:border-red-300 transition-colors cursor-pointer disabled:opacity-50"
              >
                {actionLoading ? 'Processing...' : 'Reject Request'}
              </button>

              <button
                type="button"
                onClick={() => setStep(5)}
                disabled={actionLoading}
                className="w-full sm:w-1/2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700 shadow-md transition-all cursor-pointer flex items-center justify-center space-x-1"
              >
                <span>Continue to Security Verification</span>
                <span>→</span>
              </button>
            </div>
          </div>
        ) : (
          // ── STEP 5: SECURITY KEY VERIFICATION ──
          <form onSubmit={handleVerifyAndActivate}>
            <div className="mb-5 pb-5 border-b border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setStep(4);
                  setActionError(null);
                }}
                className="text-xs text-blue-600 hover:text-blue-800 font-medium mb-2 inline-flex items-center space-x-1 cursor-pointer"
              >
                <span>← Back to details</span>
              </button>
              <h2 className="text-lg font-bold text-slate-900">Security Key Verification</h2>
              <p className="text-xs text-slate-500 mt-1">
                Enter your authorized application security key to verify owner authorization.
              </p>
            </div>

            {lockRemaining > 0 ? (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs mb-5">
                <p className="font-semibold mb-1">Temporary Security Lockout Active</p>
                <p>
                  Verification is temporarily paused due to multiple incorrect attempts. Please retry in{' '}
                  <strong className="font-mono text-sm">{Math.floor(lockRemaining / 60)}m {lockRemaining % 60}s</strong>.
                </p>
              </div>
            ) : (
              <>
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
                        setActionError(null);
                      }}
                      placeholder="Enter security key"
                      className="w-full px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-all pr-12"
                      autoFocus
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
                  {remainingAttempts !== null && (
                    <span className="text-[11px] text-amber-600 font-medium mt-1.5 block">
                      Warning: {remainingAttempts} attempt(s) remaining before security lockout.
                    </span>
                  )}
                </div>

                {actionError && (
                  <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                    {actionError}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={actionLoading || !securityKey.trim()}
                    className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center space-x-2"
                  >
                    {actionLoading ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Verifying Security Key...</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                        </svg>
                        <span>Verify & Activate Shutdown</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </div>

      {/* Card Footer */}
      <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 text-center">
        <span className="text-[11px] text-slate-400 font-medium">
          Owner Security Verification • KCET GenZ
        </span>
      </div>
    </div>
  );
}
