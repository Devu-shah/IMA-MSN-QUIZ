import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';

export function AdminAuthGate() {
  const { login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({ email, password, expectedRole: 'ADMIN' });
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Authentication failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
      <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-2.5 text-[#0F766E] dark:text-[#66D6CB]">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          <span className="font-mono text-xs font-semibold uppercase tracking-wider">
            Administrator Console
          </span>
        </div>

        <h1 className="mt-3 font-display text-2xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
          Administrator Sign In
        </h1>
        <p className="mt-1.5 text-sm text-[#3E4D54] dark:text-[#A6B1B6]">
          Sign in with your authorized IMA MSN National Council 2026 Administrator credentials.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-sm border border-rose-500/40 bg-rose-50 dark:border-rose-400/50 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-200"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="admin-email"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
            >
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
              className="mt-1.5 w-full min-h-[44px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
            >
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              minLength={8}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold uppercase tracking-[0.12em] text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
          >
            {submitting ? 'Verifying...' : 'Sign In to Administrator Console'}
          </button>
        </form>
      </div>
    </main>
  );
}
