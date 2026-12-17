import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { BRANDING_CONFIG } from '../../config/branding';
import { useAuth } from '../../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../../hooks/useRouter';

interface FooterProps {
  onNavigate: (route: AppRoute) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  const { user } = useAuth();

  return (
    <footer className="mt-auto border-t border-[#75838A]/25 bg-[#0C1317] text-[#E8E8DE]">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:items-end">
          {/* Institutional Editorial Lockup */}
          <div className="space-y-2 md:col-span-6">
            <p className="font-mono text-[11px] font-semibold tracking-[0.2em] text-[#66D6CB] uppercase">
              05 / Official Institutional Record
            </p>
            <p className="font-display text-2xl font-bold tracking-wide text-[#E8E8DE] uppercase sm:text-3xl">
              {BRANDING_CONFIG.organizationFull}
            </p>
            <p className="max-w-lg text-xs leading-relaxed text-[#75838A]">
              {BRANDING_CONFIG.eventTitle} — Official Quiz and Examination Platform.
            </p>
          </div>

          {/* Aligned Navigation Cluster */}
          <nav
            aria-label="Footer navigation"
            className="grid grid-cols-2 gap-x-6 gap-y-2 sm:flex sm:flex-wrap sm:items-center sm:gap-x-7 md:col-span-6 md:justify-end"
          >
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex min-h-[44px] items-center justify-start text-xs font-semibold tracking-wider uppercase text-[#66D6CB] underline-offset-4 hover:text-[#E8E8DE] hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              Championship Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate(user ? getRouteForRole(user.role) : '/login')}
              className="inline-flex min-h-[44px] items-center justify-start text-xs font-semibold tracking-wider uppercase text-[#66D6CB] underline-offset-4 hover:text-[#E8E8DE] hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              My Dashboard
            </button>
            <a
              href="https://ima-india.org/msn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-start gap-1 text-xs font-semibold tracking-wider uppercase text-[#B9D96B] underline-offset-4 hover:text-[#E8E8DE] hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Become a member</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#B9D96B]" aria-hidden="true" />
            </a>
            <a
              href="https://ima-india.org/msn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-start gap-1 text-xs font-semibold tracking-wider uppercase text-[#66D6CB] underline-offset-4 hover:text-[#E8E8DE] hover:underline whitespace-nowrap shrink-0 transition-colors"
            >
              <span>IMA MSN Website</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#66D6CB]" aria-hidden="true" />
            </a>
          </nav>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-[#75838A]/20 pt-5 text-xs text-[#75838A] sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 Indian Medical Association — Medical Students Network (IMA MSN).</p>
          <p className="font-mono text-[11px] font-medium text-[#E8E8DE]/80">
            Created by : Devansh Shah
          </p>
        </div>
      </div>
    </footer>
  );
}
