import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'An unexpected application error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F4F5EF] p-6 text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
          <div className="w-full max-w-md border border-[#111B20]/20 bg-white p-6 space-y-4 dark:border-[#75838A]/35 dark:bg-[#172329]">
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
              <h1 className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                Something went wrong
              </h1>
            </div>
            <p className="text-xs leading-relaxed text-[#5A6870] dark:text-[#75838A] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] transition-colors"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
