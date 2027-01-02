import { useCallback, useEffect, useId, useRef, useState, cloneElement, isValidElement } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, X, XCircle } from 'lucide-react';
import { extractErrorMessage } from '../api/client';

const cx = (...parts) => parts.filter(Boolean).join(' ');

export function Wordmark() {
  return <span className="wordmark"><span>t</span>Resolv</span>;
}

/** Page frame: one title, one line of context, actions on the right. */
export function Page({ title, description, actions, narrow, documentTitle, children }) {
  useDocumentTitle(documentTitle || title);
  return (
    <div className={cx('page', narrow && 'is-narrow')}>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function useDocumentTitle(title) {
  useEffect(() => { if (title) document.title = `${title} · tResolv`; }, [title]);
}

export function Section({ title, description, action, children, id }) {
  return (
    <section className="section" id={id}>
      {(title || action) && (
        <div className="section-head">
          <div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Renders a button, or a link when given `to` / `href`. */
export function Button({ variant = 'secondary', size, loading, icon: Icon, to, href, children, className, disabled, type = 'button', ...rest }) {
  const cls = cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className);
  const content = (
    <>
      {loading ? <LoaderCircle size={15} className="spin" aria-hidden /> : Icon && <Icon size={15} aria-hidden />}
      {children}
    </>
  );
  if (to) return <Link to={to} className={cls} {...rest}>{content}</Link>;
  if (href) return <a href={href} className={cls} {...rest}>{content}</a>;
  return <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{content}</button>;
}

export function Status({ tone = 'neutral', children }) {
  return <span className={cx('status', `is-${tone}`)}>{children}</span>;
}

export function Tag({ tone, children, title }) {
  return <span className={cx('tag', tone && `is-${tone}`)} title={title}>{children}</span>;
}

const NOTICE_ICONS = { success: CheckCircle2, warning: AlertTriangle, danger: XCircle, info: Info, neutral: Info };

export function Notice({ tone = 'neutral', title, children, action, onDismiss }) {
  if (!children && !title) return null;
  const Icon = NOTICE_ICONS[tone];
  return (
    <div className={cx('notice', `is-${tone}`)} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden />
      <div className="grow">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
        {action && <div style={{ marginTop: 8 }}>{action}</div>}
      </div>
      {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss"><X size={15} /></button>}
    </div>
  );
}

/**
 * Outcome of an action as { tone, text }. Callers set the tone explicitly, so
 * an error can never be shown in green because of how it happened to be worded.
 */
export function Result({ value, onDismiss }) {
  if (!value?.text) return null;
  return <Notice tone={value.tone} onDismiss={onDismiss}>{value.text}</Notice>;
}
export const ok = (text) => ({ tone: 'success', text });
export const bad = (err, fallback) => ({ tone: 'danger', text: typeof err === 'string' ? err : extractErrorMessage(err, fallback) });

export function Field({ label, hint, error, children, className }) {
  const id = useId();
  const described = (hint || error) ? `${id}-d` : undefined;
  return (
    <div className={cx('field', className)}>
      {label && <label htmlFor={id}>{label}</label>}
      {isValidElement(children) ? cloneElement(children, { id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined }) : children}
      {error ? <div id={described} className="field-error">{error}</div> : hint && <div id={described} className="field-hint">{hint}</div>}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={!!checked} aria-label={label} disabled={disabled} className="switch" onClick={() => onChange(!checked)} />;
}

/** A labelled setting with a switch on the right. */
export function Toggle({ title, description, ...props }) {
  return (
    <div className="spread">
      <div><div className="list-title">{title}</div>{description && <div className="list-sub">{description}</div>}</div>
      <Switch label={title} {...props} />
    </div>
  );
}

export function Tabs({ items, value, onChange, label }) {
  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = items.findIndex((t) => t.id === value);
    const next = items[(i + step + items.length) % items.length];
    onChange(next.id);
    e.currentTarget.querySelector(`[data-tab="${next.id}"]`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((t) => (
        <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} className="tab" onClick={() => onChange(t.id)}>
          {t.label}{t.count != null && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented({ items, value, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {items.map((t) => <button key={t.id} type="button" aria-pressed={t.id === value} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

/** A compact choice that sits in a line of text or a toolbar. */
export function Picker({ items, value, onChange, label, quiet }) {
  const byId = (raw) => items.find((t) => String(t.id) === raw).id;
  return (
    <select className={cx('picker', quiet && 'is-quiet')} aria-label={label} value={value} onChange={(e) => onChange(byId(e.target.value))}>
      {items.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
    </select>
  );
}

/** One block of an overview: a title, what it covers, the content, and where it leads. */
export function Widget({ title, badge, sub, link, updatedAt, children, className }) {
  return (
    <section className={cx('widget', className)}>
      <header><h3>{title}{badge}</h3>{sub && <p>{sub}</p>}</header>
      <div className="widget-body">{children}</div>
      {(link || updatedAt > 0) && <footer>{link || <span />}{updatedAt > 0 && <span className="muted">Updated {new Date(updatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>}</footer>}
    </section>
  );
}

/** Luna appears where there is nothing else to look at, and nowhere else. */
export function Luna({ size = 112 }) {
  return <img src="/luna/luna.webp" alt="" width={size} height={Math.round(size * 0.764)} style={{ width: size }} />;
}

export function Empty({ title, children, action, luna }) {
  return (
    <div className="empty">
      {luna && <Luna />}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && <div className="row">{action}</div>}
    </div>
  );
}

export function LoadError({ title = "This didn't load", error, onRetry, retrying }) {
  return (
    <div className="empty" role="alert">
      <h3>{title}</h3>
      <p>{extractErrorMessage(error, 'Something went wrong on our side. Your data is safe.')}</p>
      {onRetry && <div className="row"><Button onClick={() => onRetry()} loading={retrying}>Try again</Button></div>}
    </div>
  );
}

export function SkeletonRows({ rows = 4, avatar }) {
  return (
    <div className="list" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i}>
          {avatar && <div className="skeleton" style={{ width: 32, height: 32, borderRadius: '50%' }} />}
          <div className="grow">
            <div className="skeleton" style={{ height: 12, width: `${34 + ((i * 17) % 28)}%`, marginBottom: 8 }} />
            <div className="skeleton" style={{ height: 11, width: `${55 + ((i * 23) % 35)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Runs the right state for a query: skeleton, error, empty, or content. */
export function QueryPanel({ query, rows, empty, isEmpty, errorTitle, children }) {
  const { data, error, isPending, refetch, isFetching } = query;
  let body;
  if (data !== undefined) body = isEmpty?.(data) ? empty : children(data);
  else if (error) body = <LoadError title={errorTitle} error={error} onRetry={refetch} retrying={isFetching} />;
  else if (isPending) body = <SkeletonRows rows={rows} />;
  return <div className="panel">{body}</div>;
}

export function Dialog({ title, children, footer, onClose, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className={cx(wide && 'is-wide')} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-body"><h2>{title}</h2>{children}</div>
      {footer && <div className="dialog-foot">{footer}</div>}
    </dialog>
  );
}

/**
 * const [confirm, confirmDialog] = useConfirm();
 * if (!(await confirm({ title, body, action, danger }))) return;
 */
export function useConfirm() {
  const [request, setRequest] = useState(null);
  const confirm = useCallback((options) => new Promise((resolve) => setRequest({ ...options, resolve })), []);
  const finish = (answer) => { request.resolve(answer); setRequest(null); };
  const element = request && (
    <Dialog
      title={request.title}
      onClose={() => finish(false)}
      footer={<>
        <Button onClick={() => finish(false)}>{request.cancel || 'Cancel'}</Button>
        <Button variant={request.danger ? 'danger-solid' : 'primary'} onClick={() => finish(true)}>{request.action || 'Continue'}</Button>
      </>}
    >
      {typeof request.body === 'string' ? <p>{request.body}</p> : request.body}
    </Dialog>
  );
  return [confirm, element];
}

export function CopyButton({ text, label = 'Copy' }) {
  const [state, setState] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState('Copied'); } catch { setState('Select and copy it'); }
    setTimeout(() => setState(''), 2000);
  };
  return <Button size="sm" onClick={copy}><span aria-live="polite">{state || label}</span></Button>;
}
