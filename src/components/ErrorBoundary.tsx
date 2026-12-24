import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMsg: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; fallbackTitle?: string },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode; fallbackTitle?: string }) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return { hasError: true, errorMsg: err?.message || 'Unexpected UI error' };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: 20,
            background: 'var(--oled-bg)',
            color: 'var(--ink-0)',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            justifyContent: 'center',
            alignItems: 'flex-start',
          }}
        >
          <div style={{ fontWeight: 700, color: 'var(--logic-x)', fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {this.props.fallbackTitle ?? 'Recovered from a UI rendering error'}
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>
            {this.state.errorMsg}
          </div>
          <button
            className="btn btn-primary btn-xs"
            onClick={() => this.setState({ hasError: false, errorMsg: '' })}
          >
            Recover View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
