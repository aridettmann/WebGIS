// Keeps one broken part of the page from blanking the whole page: shows a plain message instead.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearView } from '../state/persist';

interface Props {
  /** What broke, in plain words, e.g. "The map" or "This panel". */
  what: string;
  className?: string;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.what} stopped working`, error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={`error-box card ${this.props.className ?? ''}`} role="alert">
        <p className="error-box__title">{this.props.what} stopped working.</p>
        <p className="error-box__text">
          The rest of the app still works. If trying again does not help, reload the page. If it keeps happening, reset
          the map to its defaults (your layer choices, colours and map position are cleared; AOIs are not affected).
        </p>
        <div className="error-box__actions">
          <button className="button button--primary" onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
          <button className="button" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button
            className="button"
            onClick={() => {
              clearView();
              window.location.reload();
            }}
          >
            Reset to defaults
          </button>
        </div>
      </div>
    );
  }
}
