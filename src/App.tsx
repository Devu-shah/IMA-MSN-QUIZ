/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { useRouter } from './hooks/useRouter';
import { Navbar } from './components/common/Navbar';
import { Footer } from './components/common/Footer';
import { AppBootSplash } from './components/common/AppLoader';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { AdminDashboard } from './pages/AdminDashboard';
import { QuizMasterDashboard } from './pages/QuizMasterDashboard';
import { ParticipantPortal } from './pages/ParticipantPortal';
import { UpcomingQuizzesPage } from './pages/UpcomingQuizzesPage';
import { PreviousQuizzesPage } from './pages/PreviousQuizzesPage';
import { TeamPage } from './pages/TeamPage';
import { ContactPage } from './pages/ContactPage';
import { DocsPage } from './pages/DocsPage';
import { ScrollDownArrow } from './components/common/ScrollDownArrow';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function AppShell() {
  const { user, loadingStatus } = useAuth();
  const { route, navigate } = useRouter();
  const [isExamActive, setIsExamActive] = useState(false);
  const [minSplashElapsed, setMinSplashElapsed] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMinSplashElapsed(true);
    }, 620);
    return () => window.clearTimeout(timer);
  }, []);

  // Global anti-copy/anti-drag protection across text and images.
  // Intentionally omits stopPropagation() so useIntegrityMonitor still observes exam events.
  useEffect(() => {
    const preventCopyAction = (e: Event) => {
      if (isEditableElement(e.target)) return;
      e.preventDefault();
    };
    const preventImageDrag = (e: DragEvent) => {
      if (isEditableElement(e.target)) return;
      e.preventDefault();
    };
    const preventContextMenu = (e: MouseEvent) => {
      if (isEditableElement(e.target)) return;
      e.preventDefault();
    };

    document.addEventListener('copy', preventCopyAction);
    document.addEventListener('cut', preventCopyAction);
    document.addEventListener('dragstart', preventImageDrag);
    document.addEventListener('contextmenu', preventContextMenu);
    return () => {
      document.removeEventListener('copy', preventCopyAction);
      document.removeEventListener('cut', preventCopyAction);
      document.removeEventListener('dragstart', preventImageDrag);
      document.removeEventListener('contextmenu', preventContextMenu);
    };
  }, []);

  const showBootSplash = !minSplashElapsed || loadingStatus;

  const renderPage = () => {
    if (route === '/') return <HomePage onNavigate={navigate} />;
    if (route === '/login') return <LoginPage onNavigate={navigate} />;
    if (route === '/admin') {
      return user ? <AdminDashboard onNavigate={navigate} /> : <LoginPage onNavigate={navigate} />;
    }
    if (route === '/quiz-master') {
      return user ? (
        <QuizMasterDashboard onNavigate={navigate} />
      ) : (
        <LoginPage onNavigate={navigate} />
      );
    }
    if (route === '/participant') {
      return user ? (
        <ParticipantPortal onExamActiveChange={setIsExamActive} onNavigate={navigate} />
      ) : (
        <LoginPage onNavigate={navigate} />
      );
    }
    if (route === '/upcoming-quizzes') {
      return <UpcomingQuizzesPage onNavigate={navigate} />;
    }
    if (route === '/previous-quizzes') {
      return <PreviousQuizzesPage onNavigate={navigate} />;
    }
    if (route === '/team') {
      return <TeamPage onNavigate={navigate} />;
    }
    if (route === '/contact') {
      return <ContactPage onNavigate={navigate} />;
    }
    if (route === '/docs') {
      if (user?.role === 'ADMIN') return <DocsPage />;
      if (user) return <HomePage onNavigate={navigate} />;
      return <LoginPage onNavigate={navigate} />;
    }
    return <HomePage onNavigate={navigate} />;
  };

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {showBootSplash && <AppBootSplash key="app-boot-splash" visible />}
      </AnimatePresence>

      <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-[#F4F5EF] text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE] transition-colors duration-200">
        {/* Hide ordinary navigation during an active distraction-free examination */}
        {isExamActive ? null : <Navbar currentRoute={route} onNavigate={navigate} />}

        <AnimatePresence mode="wait">
          <motion.div
            key={route}
            initial={isExamActive ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={isExamActive ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: isExamActive ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-1 flex-col min-w-0"
          >
            {renderPage()}
          </motion.div>
        </AnimatePresence>

        {isExamActive ? null : <Footer onNavigate={navigate} />}
        <ScrollDownArrow hidden={isExamActive || showBootSplash} />
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <AppShell />
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
