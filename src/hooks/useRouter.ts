import { useCallback, useEffect, useState } from 'react';

import type { UserRole } from '../../shared/types';

export type AppRoute =
  | '/'
  | '/login'
  | '/admin'
  | '/quiz-master'
  | '/participant'
  | '/upcoming-quizzes'
  | '/previous-quizzes'
  | '/team'
  | '/contact'
  | '/docs';

export function getRouteForRole(role: UserRole): AppRoute {
  switch (role) {
    case 'ADMIN':
      return '/admin';
    case 'QUIZ_MASTER':
      return '/quiz-master';
    case 'PARTICIPANT':
      return '/participant';
  }
}

function normalizePath(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (
    clean === '/login' ||
    clean === '/admin' ||
    clean === '/quiz-master' ||
    clean === '/participant' ||
    clean === '/upcoming-quizzes' ||
    clean === '/previous-quizzes' ||
    clean === '/team' ||
    clean === '/contact' ||
    clean === '/docs'
  ) {
    return clean;
  }
  return '/';
}

export function useRouter() {
  const [route, setRoute] = useState<AppRoute>(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextRoute: AppRoute) => {
    if (window.location.pathname !== nextRoute) {
      window.history.pushState({}, '', nextRoute);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return { route, navigate };
}
