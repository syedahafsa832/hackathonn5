import { Component } from 'react';
import HelpContactLink from './HelpContactLink';
import { Button } from './ui';

// Last line of defence: one page failing to render must not blank the app.
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary] Caught render error:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" role="alert" style={{ paddingTop: 96 }}>
        <h3>This page ran into a problem</h3>
        <p>Your data is safe. Reloading usually fixes it.</p>
        <div className="row"><Button variant="primary" onClick={() => window.location.reload()}>Reload the page</Button></div>
        <p className="small" style={{ marginTop: 12 }}>
          Still stuck? <HelpContactLink context="App render error" label="Email us" />
        </p>
      </div>
    );
  }
}
