import React, { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ERP ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-md p-6">
            <h2 className="text-[16px] font-semibold text-[#0F1F2E]">
              Application Error
            </h2>
            <p className="text-[13px] text-slate-600 mt-2">
              Something went wrong while rendering this screen. Please reload or return to the dashboard.
            </p>
            <pre className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded text-[11.5px] font-mono text-red-700 overflow-x-auto whitespace-pre-wrap">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 px-4 py-2 text-[12.5px] font-medium text-white bg-[#0B5D6B] rounded-md hover:bg-[#084853]"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
