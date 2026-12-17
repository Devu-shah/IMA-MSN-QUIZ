import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { BRANDING_CONFIG } from '../../config/branding';
import { useAuth } from '../../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../../hooks/useRouter';

interface NavbarProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

export function Navbar({ currentRoute, onNavigate }: NavbarProps) {
  const { user, logout } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [logoSrc, setLogoSrc] = useState<string>(BRANDING_CONFIG.MSN_LOGO_URL);
  const [logoFailed, setLogoFailed] = useState(false);

  const hasLogoUrl = Boolean(logoSrc) && !logoFailed;

  const navItems: Array<{ label: string; route: AppRoute }> = !user
    ? [
        { label: 'Arena', route: '/' },
        { label: 'Sign In', route: '/login' },
      ]
    : user.role === 'ADMIN'
      ? [
          { label: 'Arena', route: '/' },
          { label: 'Admin Console', route: '/admin' },
          { label: 'Quiz Master', route: '/quiz-master' },
        ]
      : user.role === 'QUIZ_MASTER'
        ? [
            { label: 'Arena', route: '/' },
            { label: 'Quiz Master', route: '/quiz-master' },
          ]
        : [
            { label: 'Arena', route: '/' },
            { label: 'My Quizzes', route: '/participant' },
          ];

  const handleNav = (route: AppRoute) => {
    setDrawerOpen(false);
    onNavigate(route);
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#75838A]/25 bg-[#111B20]/94 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: Official IMA MSN Brand Lockup */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNav('/');
            }}
            className="group flex items-center gap-3 whitespace-nowrap shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#66D6CB]"
          >
            {hasLogoUrl ? (
              <span className="relative flex h-9 w-9 items-center justify-center border border-[#66D6CB]/45 bg-[#E8E8DE] p-0.5 transition-transform duration-200 group-hover:scale-105">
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
                  className="h-full w-full object-contain"
                />
              </span>
            ) : (
              <span
                aria-label="MSN logo placeholder"
                className="flex h-9 w-9 items-center justify-center border border-[#66D6CB]/50 bg-[#17242B] font-mono text-[11px] font-bold text-[#66D6CB] select-none"
              >
                MSN
              </span>
            )}
            <div className="leading-tight">
              <span className="block font-display text-lg font-bold tracking-wide text-[#E8E8DE] uppercase sm:text-xl">
                {BRANDING_CONFIG.eventTitle}
              </span>
              <span className="hidden sm:block font-mono text-[10px] tracking-[0.18em] text-[#75838A] uppercase">
                National Quiz Championship
              </span>
            </div>
          </a>

          {/* Zone 2: Desktop Primary Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-xs font-semibold tracking-[0.12em] uppercase text-[#75838A]"
          >
            {navItems.map((item) => {
              const active = currentRoute === item.route;
              return (
                <a
                  key={item.route}
                  href={item.route}
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav(item.route);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`relative whitespace-nowrap shrink-0 py-2 transition-colors ${
                    active ? 'text-[#66D6CB]' : 'text-[#E8E8DE]/75 hover:text-[#E8E8DE]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="navbar-active-underline"
                      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[#66D6CB]"
                    />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action + Mobile Hamburger */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <div className="hidden md:flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => handleNav(getRouteForRole(user.role))}
                  className="text-right leading-tight hover:opacity-85 transition-opacity"
                >
                  <span className="block text-xs font-semibold text-[#E8E8DE] max-w-[160px] truncate">
                    {user.fullName}
                  </span>
                  <span className="block font-mono text-[10px] tracking-[0.14em] uppercase text-[#B9D96B]">
                    {user.role.replace('_', ' ')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    handleNav('/login');
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center border border-[#75838A]/40 bg-transparent px-4 text-xs font-semibold tracking-wider uppercase text-[#E8E8DE] hover:border-[#66D6CB] hover:text-[#66D6CB] transition-colors whitespace-nowrap shrink-0"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('/login')}
                className="group hidden md:inline-flex min-h-[38px] items-center gap-2 bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.1em] uppercase text-[#111B20] hover:bg-[#66D6CB] active:scale-[0.98] transition-colors whitespace-nowrap shrink-0"
              >
                <span>Enter Portal</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="inline-flex md:hidden min-h-[44px] min-w-[44px] items-center justify-center border border-[#75838A]/35 text-[#E8E8DE] hover:border-[#66D6CB] hover:text-[#66D6CB] focus-visible:outline-2 focus-visible:outline-[#66D6CB]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <div
            className="fixed inset-0 z-50 md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-[#070C0E]/80 backdrop-blur-[2px]"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col border-l border-[#75838A]/30 bg-[#111B20] text-[#E8E8DE] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#75838A]/25 px-4 py-3.5">
                <span className="font-display text-lg font-bold tracking-wider uppercase text-[#E8E8DE]">
                  {BRANDING_CONFIG.shortTitle}
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#E8E8DE] hover:text-[#66D6CB]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {user && (
                <div className="border-b border-[#75838A]/25 bg-[#172329] px-4 py-3 text-xs">
                  <p className="font-semibold text-[#E8E8DE] truncate">{user.fullName}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#B9D96B]">
                    {user.role.replace('_', ' ')} {user.participantId ? `· ${user.participantId}` : ''}
                  </p>
                </div>
              )}

              <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5" aria-label="Mobile navigation">
                {navItems.map((item) => {
                  const active = currentRoute === item.route;
                  return (
                    <button
                      key={item.route}
                      type="button"
                      onClick={() => handleNav(item.route)}
                      className={`flex w-full min-h-[46px] items-center px-3.5 text-left text-xs font-semibold tracking-wider uppercase transition-colors ${
                        active
                          ? 'border-l-2 border-[#66D6CB] bg-[#172329] text-[#66D6CB]'
                          : 'text-[#E8E8DE]/80 hover:bg-[#172329]/70 hover:text-[#E8E8DE]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <div className="border-t border-[#75838A]/25 p-4">
                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      handleNav('/login');
                    }}
                    className="w-full min-h-[44px] border border-[#75838A]/40 px-4 text-xs font-semibold tracking-wider uppercase text-[#E8E8DE] hover:border-[#66D6CB]"
                  >
                    Sign Out
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleNav('/login')}
                    className="w-full min-h-[44px] bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.1em] uppercase text-[#111B20]"
                  >
                    Enter Quiz Arena
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
