import type { ReactNode } from 'react';

export function FullPageLoader({ label }: { label: string }) {
  return (
    <div className="full-page-state" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function FullPageMessage({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="full-page-state">
      <h1 className="state-title">{title}</h1>
      <p>{body}</p>
      {action}
    </div>
  );
}
