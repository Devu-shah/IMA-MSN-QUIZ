import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { BRANDING_CONFIG } from '../../config/branding';
import { useAuth } from '../../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../../hooks/useRouter';

interface FooterProps {
  onNavigate: (route: AppRoute) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  const { user } = useAuth();
  const [logoSrc, setLogoSrc] = useState<string>(BRANDING_CONFIG.MSN_LOGO_URL);
  const [logoFailed, setLogoFailed] = useState(false);

  const hasLogoUrl = Boolean(logoSrc) && !logoFailed;

  return (
    <footer className="mt-auto bg-[#06141f] text-slate-300">
      <div
        className="h-[2px] w-full bg-gradient-to-r from-teal-500/80 via-sky-500/80 to-amber-500/80"
        aria-hidden="true"
      />

      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:items-center">
          {/* Brand Lockup */}
          <div className="flex items-start gap-3.5 md:col-span-7 lg:col-span-6">
            {hasLogoUrl ? (
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-teal-500 via-sky-500 to-amber-400 p-[2px]">
                <img
                  src={logoSrc}
                  alt="IMA MSN Official Logo"
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (logoSrc !== BRANDING_CONFIG.MSN_LOGO_FALLBACK_URL) {
                      setLogoSrc(BRANDING_CONFIG.MSN_LOGO_FALLBACK_URL);
                    } else {
                      setLogoFailed(true);
                    }
                  }}
                  className="h-full w-full rounded-full bg-white object-contain p-0.5"
                />
              </span>
            ) : (
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-teal-600 to-sky-600 font-mono text-[11px] font-bold text-white"
              >
                MSN
              </span>
            )}

            <div className="space-y-1">
              <p className="font-display text-base font-bold tracking-tight text-white">
                {BRANDING_CONFIG.organizationFull}
              </p>
              <p className="max-w-lg text-xs leading-relaxed text-slate-400">
                {BRANDING_CONFIG.eventTitle} — Official Quiz and Examination Platform.
              </p>
            </div>
          </div>

          {/* Aligned Navigation Cluster */}
          <nav
            aria-label="Footer navigation"
            className="grid grid-cols-2 gap-x-6 gap-y-1 sm:flex sm:flex-wrap sm:items-center sm:gap-x-7 md:col-span-5 md:grid md:grid-cols-2 md:gap-x-6 md:gap-y-1 md:justify-self-end lg:col-span-6 lg:flex lg:flex-nowrap lg:items-center lg:justify-end lg:gap-x-7"
          >
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex min-h-[40px] items-center justify-start text-xs font-semibold text-teal-300 underline-offset-4 hover:text-white hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              Championship Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate(user ? getRouteForRole(user.role) : '/login')}
              className="inline-flex min-h-[40px] items-center justify-start text-xs font-semibold text-teal-300 underline-offset-4 hover:text-white hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              My Dashboard
            </button>
            <a
              href="https://ima-india.org/msn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center justify-start gap-1 text-xs font-semibold text-teal-300 underline-offset-4 hover:text-white hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Become a member</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-teal-400/80" aria-hidden="true" />
            </a>
            <a
              href="https://ima-india.org/msn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center justify-start gap-1 text-xs font-semibold text-teal-300 underline-offset-4 hover:text-white hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              <span>IMA MSN Website</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-teal-400/80" aria-hidden="true" />
            </a>
          </nav>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-white/10 pt-5 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 Indian Medical Association — Medical Students Network (IMA MSN).</p>
          <p className="font-medium text-slate-300">Created by : Devansh Shah</p>
        </div>
      </div>
    </footer>
  );
}
