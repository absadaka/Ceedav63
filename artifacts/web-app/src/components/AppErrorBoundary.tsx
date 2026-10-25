import React, { Component, type ReactNode } from "react";

export function AppErrorFallback() {
  return (
    <main role="alert" className="min-h-screen bg-slate-50 flex items-center justify-center px-6 py-16">
      <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900">This page couldn’t be loaded</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          An unexpected error interrupted this page. Reload to try again.
          Any unsaved changes on this page may need to be entered again.
        </p>
        <button type="button" onClick={() => window.location.reload()}
          className="mt-6 rounded-md bg-[#161aff] px-5 py-2.5 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
          Reload page
        </button>
        <a href={import.meta.env?.BASE_URL || "/"} className="ml-4 text-sm font-medium text-blue-700 underline">Go to home</a>
      </div>
    </main>
  );
}

/** Catches rendering and rejected lazy imports; reloading also resets React.lazy's failed promise. */
export default class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // Do not log customer data, API responses, route IDs or signed URLs.
    console.error("An application view failed to render.");
  }

  render() {
    return this.state.failed ? <AppErrorFallback /> : this.props.children;
  }
}
