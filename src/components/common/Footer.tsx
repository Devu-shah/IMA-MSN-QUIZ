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
    <footer className="mt-auto border-t border-[#111B20]/15 bg-[#EAECE4] text-[#111B20] dark:border-[#75838A]/25 dark:bg-[#0C1317] dark:text-[#E8E8DE] transition-colors duration-200">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:items-end">
          {/* Institutional Editorial Lockup */}
          <div className="space-y-3 md:col-span-6">
            <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
              Official Institutional Record
            </p>
            <p className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
              {BRANDING_CONFIG.organizationFull}
            </p>
            <p className="max-w-lg text-sm leading-relaxed text-[#3E4D54] dark:text-[#93A0A6]">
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
              className="inline-flex min-h-[44px] items-center justify-start text-sm font-semibold text-[#0F766E] underline-offset-4 hover:text-[#111B20] hover:underline whitespace-nowrap shrink-0 transition-colors dark:text-[#66D6CB] dark:hover:text-[#E8E8DE]"
            >
              Championship Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate(user ? getRouteForRole(user.role) : '/login')}
              className="inline-flex min-h-[44px] items-center justify-start text-sm font-semibold text-[#0F766E] underline-offset-4 hover:text-[#111B20] hover:underline whitespace-nowrap shrink-0 transition-colors dark:text-[#66D6CB] dark:hover:text-[#E8E8DE]"
            >
              My Dashboard
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/team')}
              className="inline-flex min-h-[44px] items-center justify-start text-sm font-semibold text-[#0F766E] underline-offset-4 hover:text-[#111B20] hover:underline whitespace-nowrap shrink-0 transition-colors dark:text-[#66D6CB] dark:hover:text-[#E8E8DE]"
            >
              IMA &amp; MSN Team
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/contact')}
              className="inline-flex min-h-[44px] items-center justify-start text-sm font-semibold text-[#0F766E] underline-offset-4 hover:text-[#111B20] hover:underline whitespace-nowrap shrink-0 transition-colors dark:text-[#66D6CB] dark:hover:text-[#E8E8DE]"
            >
              Contact Us
            </button>
            <a
              href="https://ima-india.org/msn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-start gap-1 text-sm font-semibold text-[#3F6212] underline-offset-4 hover:text-[#111B20] hover:underline whitespace-nowrap shrink-0 transition-colors dark:text-[#B9D96B] dark:hover:text-[#E8E8DE]"
            >
              <span>Become a member</span>
              <ArrowUpRight className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
            </a>
            <a
              href="https://ima-india.org/msn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-start gap-1 text-sm font-semibold text-[#0F766E] underline-offset-4 hover:text-[#111B20] hover:underline whitespace-nowrap shrink-0 transition-colors dark:text-[#66D6CB] dark:hover:text-[#E8E8DE]"
            >
              <span>IMA MSN Website</span>
              <ArrowUpRight className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
            </a>
          </nav>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-[#111B20]/12 pt-6 text-sm text-[#5A6870] sm:flex-row sm:items-center sm:justify-between dark:border-[#75838A]/20 dark:text-[#93A0A6]">
          <p>© 2026 Indian Medical Association — Medical Students Network (IMA MSN).</p>
          <p className="text-xs font-medium text-[#111B20]/80 dark:text-[#E8E8DE]/80">
            Created by Devansh Shah
          </p>
        </div>
      </div>
    </footer>
  );
}
