import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';

export function AdminAuthGate() {
  const { platformStatus, login, bootstrapAdmin } = useAuth();
  const needsSetup = platformStatus ? !platformStatus.adminInitialized : false;
  const requiresPasscode = Boolean(platformStatus?.adminEnvPasscodeConfigured);

  const [fullName, setFullName] = useState('');
  const [designation, setDesignation] = useState('National Council Administrator');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsSetup) {
        await bootstrapAdmin({
          fullName,
          email,
          password,
          designation,
          bootstrapPasscode: requiresPasscode ? bootstrapPasscode : undefined,
        });
      } else {
        await login({ email, password, expectedRole: 'ADMIN' });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex items-center gap-2.5 text-teal-900">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold">Administrator Console</span>
        </div>

        <h1 className="mt-3 font-display text-2xl font-bold text-slate-900">
          {needsSetup ? 'Initialize Institutional Administrator' : 'Administrator Sign In'}
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          {needsSetup
            ? 'No administrator account exists in the database yet. Claim the initial institutional Administrator account below. This one-time setup locks automatically once completed.'
            : 'Sign in with your authorized IMA MSN National Council 2026 Administrator credentials.'}
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {needsSetup && (
            <>
              <div>
                <label htmlFor="admin-name" className="block text-xs font-semibold text-slate-700">
                  Full Name
                </label>
                <input
                  id="admin-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Dr. Full Name"
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
                />
              </div>
              <div>
                <label
                  htmlFor="admin-designation"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Committee Designation
                </label>
                <input
                  id="admin-designation"
                  type="text"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-700">
              Institutional Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@imamsn.org"
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700">
              Password {needsSetup ? '(minimum 8 characters)' : ''}
            </label>
            <input
              id="admin-password"
              type="password"
              required
              minLength={8}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
            />
          </div>

          {needsSetup && requiresPasscode && (
            <div>
              <label
                htmlFor="admin-passcode"
                className="block text-xs font-semibold text-slate-700"
              >
                Server Bootstrap Passcode
              </label>
              <input
                id="admin-passcode"
                type="password"
                required
                value={bootstrapPasscode}
                onChange={(e) => setBootstrapPasscode(e.target.value)}
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-lg bg-teal-900 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
          >
            {submitting
              ? 'Verifying...'
              : needsSetup
                ? 'Claim Administrator Account'
                : 'Sign In to Administrator Console'}
          </button>
        </form>
      </div>
    </main>
  );
}
