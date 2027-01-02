import { Link } from 'react-router-dom';
import { useDocumentTitle, Wordmark } from './ui';

/** Shared frame for every signed-out page. */
export default function AuthShell({ title, subtitle, documentTitle, footer, children }) {
  useDocumentTitle(documentTitle || title);
  return (
    <main className="auth">
      <div className="auth-box">
        <Wordmark />
        <h1>{title}</h1>
        <p>{subtitle}</p>
        {children}
        <div className="small muted" style={{ marginTop: 22 }}>{footer || <Link to="/login">Back to sign in</Link>}</div>
      </div>
    </main>
  );
}
