import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Menu, Moon, Pencil, Sun, X } from 'lucide-react';
import { BRANDING_CONFIG } from '../../config/branding';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { getRouteForRole, type AppRoute } from '../../hooks/useRouter';
import { ParticipantProfileModal } from '../participant/ParticipantProfileModal';

interface NavbarProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

export function Navbar({ currentRoute, onNavigate }: NavbarProps) {
  const { user, participantProfile, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [logoSrc, setLogoSrc] = useState<string>(BRANDING_CONFIG.MSN_LOGO_URL);
  const [logoFailed, setLogoFailed] = useState(false);

  const hasLogoUrl = Boolean(logoSrc) && !logoFailed;
  const isParticipant = user?.role === 'PARTICIPANT';
  const displayName = isParticipant
    ? participantProfile?.fullName || user?.fullName || ''
    : user?.fullName || '';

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

  const handleUserIdentityClick = () => {
    if (!user) return;
    setDrawerOpen(false);
    if (user.role === 'PARTICIPANT') {
      setProfileModalOpen(true);
      return;
    }
    handleNav(getRouteForRole(user.role));
  };

  const themeToggleLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#111B20]/15 bg-[#F4F5EF]/94 backdrop-blur-md dark:border-[#75838A]/25 dark:bg-[#111B20]/94 transition-colors duration-200">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: Official IMA MSN Brand Lockup */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNav('/');
            }}
            className="group flex items-center gap-3 whitespace-nowrap shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] dark:focus-visible:outline-[#66D6CB]"
          >
            {hasLogoUrl ? (
              <span className="relative flex h-9 w-9 items-center justify-center border border-[#0F766E]/35 bg-white p-0.5 transition-transform duration-200 group-hover:scale-105 dark:border-[#66D6CB]/45 dark:bg-[#E8E8DE]">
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
                className="flex h-9 w-9 items-center justify-center border border-[#0F766E]/45 bg-[#EAECE4] font-mono text-[11px] font-bold text-[#0F766E] select-none dark:border-[#66D6CB]/50 dark:bg-[#17242B] dark:text-[#66D6CB]"
              >
                MSN
              </span>
            )}
            <div className="leading-tight">
              <span className="block font-display text-lg font-bold tracking-wide text-[#111B20] uppercase sm:text-xl dark:text-[#E8E8DE]">
                {BRANDING_CONFIG.eventTitle}
              </span>
              <span className="hidden sm:block font-mono text-[10px] tracking-[0.18em] text-[#5A6870] uppercase dark:text-[#75838A]">
                National Quiz Championship
              </span>
            </div>
          </a>

          {/* Zone 2: Desktop Primary Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-xs font-semibold tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]"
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
                    active
                      ? 'text-[#0F766E] dark:text-[#66D6CB]'
                      : 'text-[#111B20]/75 hover:text-[#111B20] dark:text-[#E8E8DE]/75 dark:hover:text-[#E8E8DE]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="navbar-active-underline"
                      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[#0F766E] dark:bg-[#66D6CB]"
                    />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle + Primary Action + Mobile Hamburger */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={themeToggleLabel}
              title={themeToggleLabel}
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors shrink-0 dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
            >
              {isDark ? (
                <Sun className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
              )}
            </button>

            {user ? (
              <div className="hidden md:flex items-center gap-4">
                <button
                  type="button"
                  data-tour={isParticipant ? 'participant-profile' : undefined}
                  onClick={handleUserIdentityClick}
                  title={isParticipant ? 'Edit participant profile & MSN ID' : `Open ${user.role.replace('_', ' ')} dashboard`}
                  className={`group text-right leading-tight transition-colors ${
                    isParticipant
                      ? 'rounded-sm border border-transparent px-2.5 py-1 hover:border-[#0F766E]/35 hover:bg-white dark:hover:border-[#66D6CB]/40 dark:hover:bg-[#172329]'
                      : 'hover:opacity-85'
                  }`}
                >
                  <span className="flex items-center justify-end gap-1.5 text-xs font-semibold text-[#111B20] max-w-[185px] dark:text-[#E8E8DE]">
                    <span className="truncate">{displayName}</span>
                    {isParticipant && (
                      <Pencil
                        className="h-3 w-3 shrink-0 text-[#0F766E] opacity-75 group-hover:opacity-100 dark:text-[#66D6CB]"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span className="block font-mono text-[10px] tracking-[0.14em] uppercase text-[#3F6212] dark:text-[#B9D96B]">
                    {isParticipant ? 'PARTICIPANT · EDIT PROFILE' : user.role.replace('_', ' ')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    handleNav('/login');
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center rounded-sm border border-[#111B20]/25 bg-transparent px-4 text-xs font-semibold tracking-wider uppercase text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors whitespace-nowrap shrink-0 dark:border-[#75838A]/40 dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('/login')}
                className="group hidden md:inline-flex min-h-[38px] items-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.1em] uppercase text-[#111B20] hover:bg-[#66D6CB] active:scale-[0.98] transition-colors whitespace-nowrap shrink-0"
              >
                <span>Enter Portal</span>
                <ArrowUpRight
                  className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="inline-flex md:hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-sm border border-[#111B20]/20 text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] dark:border-[#75838A]/35 dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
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
              className="fixed inset-0 bg-[#111B20]/50 dark:bg-[#070C0E]/80 backdrop-blur-[2px]"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col border-l border-[#111B20]/20 bg-[#F4F5EF] text-[#111B20] shadow-2xl dark:border-[#75838A]/30 dark:bg-[#111B20] dark:text-[#E8E8DE]"
            >
              <div className="flex items-center justify-between border-b border-[#111B20]/15 px-4 py-3.5 dark:border-[#75838A]/25">
                <span className="font-display text-lg font-bold tracking-wider uppercase text-[#111B20] dark:text-[#E8E8DE]">
                  {BRANDING_CONFIG.shortTitle}
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#111B20] hover:text-[#0F766E] dark:text-[#E8E8DE] dark:hover:text-[#66D6CB]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {user && (
                <button
                  type="button"
                  onClick={handleUserIdentityClick}
                  className="w-full border-b border-[#111B20]/15 bg-[#EAECE4] px-4 py-3 text-left text-xs transition-colors hover:bg-white dark:border-[#75838A]/25 dark:bg-[#172329] dark:hover:bg-[#1D2B33]"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#111B20] truncate dark:text-[#E8E8DE]">
                      {displayName}
                    </span>
                    {isParticipant && (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB]">
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        Edit
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block font-mono text-[11px] text-[#3F6212] dark:text-[#B9D96B]">
                    {user.role.replace('_', ' ')} {user.participantId ? `· ${user.participantId}` : ''}
                  </span>
                </button>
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
                          ? 'border-l-2 border-[#0F766E] bg-white text-[#0F766E] dark:border-[#66D6CB] dark:bg-[#172329] dark:text-[#66D6CB]'
                          : 'text-[#111B20]/80 hover:bg-white/80 hover:text-[#111B20] dark:text-[#E8E8DE]/80 dark:hover:bg-[#172329]/70 dark:hover:text-[#E8E8DE]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <div className="border-t border-[#111B20]/15 p-4 space-y-2.5 dark:border-[#75838A]/25">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="flex w-full min-h-[42px] items-center justify-between rounded-sm border border-[#111B20]/20 bg-white px-3.5 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                >
                  <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
                  {isDark ? (
                    <Sun className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
                  ) : (
                    <Moon className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                  )}
                </button>

                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      handleNav('/login');
                    }}
                    className="w-full min-h-[44px] rounded-sm border border-[#111B20]/25 px-4 text-xs font-semibold tracking-wider uppercase text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                  >
                    Sign Out
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleNav('/login')}
                    className="w-full min-h-[44px] rounded-sm bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.1em] uppercase text-[#111B20]"
                  >
                    Enter Quiz Arena
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Participant Profile Modal (triggered from Navbar name click) */}
      <ParticipantProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
      />
    </>
  );
}
