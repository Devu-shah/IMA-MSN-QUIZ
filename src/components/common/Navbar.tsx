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
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/88 backdrop-blur-lg">
        {/* Crisp top championship spectrum bar */}
        <div
          className="h-[3px] w-full bg-gradient-to-r from-teal-500 via-sky-500 to-amber-500"
          aria-hidden="true"
        />

        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: MSN Logo + Single-line Brand Title */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNav('/');
            }}
            className="group flex items-center gap-3 whitespace-nowrap shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            {hasLogoUrl ? (
              <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-tr from-teal-500 via-sky-500 to-amber-400 p-[2px] shadow-xs transition-transform duration-200 group-hover:scale-105">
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
                  className="h-full w-full rounded-full object-contain bg-white p-0.5"
                />
              </span>
            ) : (
              <span
                aria-label="MSN logo placeholder"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-tr from-teal-600 to-sky-600 font-mono text-[11px] font-bold text-white select-none"
              >
                MSN
              </span>
            )}
            <span className="font-display text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              {BRANDING_CONFIG.eventTitle}
            </span>
          </a>

          {/* Zone 2: Desktop Primary Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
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
                  className={`relative whitespace-nowrap shrink-0 py-1.5 transition-colors ${
                    active ? 'text-teal-700 font-semibold' : 'hover:text-slate-950'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="navbar-active-underline"
                      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-gradient-to-r from-teal-600 to-sky-600"
                    />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action + Mobile Hamburger */}
          <div className="flex items-center gap-2.5 shrink-0">
            {user ? (
              <div className="hidden md:flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleNav(getRouteForRole(user.role))}
                  className="text-right leading-tight hover:opacity-80 transition-opacity"
                >
                  <span className="block text-xs font-semibold text-slate-900 max-w-[160px] truncate">
                    {user.fullName}
                  </span>
                  <span className="block text-[11px] font-medium text-teal-700">
                    {user.role.replace('_', ' ')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    handleNav('/login');
                  }}
                  className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-400 transition-colors whitespace-nowrap shrink-0"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('/login')}
                className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-cyan-600 px-4 py-2 text-xs font-bold text-white shadow-sm shadow-teal-600/20 hover:brightness-105 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
              >
                <span>Enter Portal</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="inline-flex md:hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-700"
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
              className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px]"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-2xl border-l border-slate-200"
            >
              <div className="flex items-center justify-between border-b border-slate-200 bg-[#06141f] px-4 py-3.5 text-white">
                <span className="font-display text-sm font-bold">
                  {BRANDING_CONFIG.shortTitle}
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-200 hover:bg-white/10"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {user && (
                <div className="border-b border-slate-100 bg-gradient-to-r from-teal-50 to-sky-50 px-4 py-3 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900 truncate">{user.fullName}</p>
                  <p className="mt-0.5 text-teal-800 font-medium">
                    {user.role.replace('_', ' ')} {user.participantId ? `· ${user.participantId}` : ''}
                  </p>
                </div>
              )}

              <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Mobile navigation">
                {navItems.map((item) => {
                  const active = currentRoute === item.route;
                  return (
                    <button
                      key={item.route}
                      type="button"
                      onClick={() => handleNav(item.route)}
                      className={`flex w-full min-h-[44px] items-center rounded-xl px-3.5 text-left text-sm font-medium transition-colors ${
                        active
                          ? 'bg-gradient-to-r from-teal-50 to-sky-50 text-teal-900 font-semibold border border-teal-200'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <div className="border-t border-slate-200 p-4">
                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      handleNav('/login');
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Sign Out
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleNav('/login')}
                    className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 px-4 text-sm font-bold text-white shadow-sm"
                  >
                    Sign In to Portal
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
