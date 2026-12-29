import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function extractFriendlyMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed.operationType && parsed.error) {
      if (parsed.error.toLowerCase().includes('permission')) {
        return `Permission denied while trying to ${parsed.operationType} data${parsed.path ? ` (${parsed.path})` : ''}. Please sign in again with Google.`;
      }
      return `Unable to ${parsed.operationType} cloud data: ${parsed.error}`;
    }
  } catch {
    // Plain error message
  }
  return raw || 'An unexpected error occurred while loading the app.';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: extractFriendlyMessage(error.message),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-screen bg-[var(--e6-table)] text-[var(--e6-ink)] flex items-center justify-center p-6">
        <div className="w-full max-w-md e6-slab p-6 space-y-4 text-center">
          <div className="w-11 h-11 mx-auto rounded-full bg-[var(--si-neg-soft)] text-[var(--si-neg)] flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-bold">Something went wrong</h1>
            <p className="text-xs text-[var(--e6-muted)] leading-relaxed">{this.state.message}</p>
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="min-h-[42px] px-4 inline-flex items-center justify-center gap-2 text-sm e6-key"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Reload App</span>
          </button>
        </div>
      </div>
    );
  }
}
