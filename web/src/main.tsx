import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import { applyTheme, readTheme } from './theme/theme';
import { ErrorBoundary } from './monitoring/ErrorBoundary';
import { startMonitoring } from './monitoring/reporter';

// Before the first render, so a saved Light/Dark choice never flashes the other theme.
applyTheme(readTheme());
startMonitoring();

// The resident QR form (/q/<token>) loads its own small bundle, without the staff app,
// its authentication or the Supabase client (docs/QR_CODE_SYSTEM.md § 5).
const path = window.location.pathname;
const isPublicForm = path.startsWith('/q/');

const Root = isPublicForm
  ? lazy(() =>
      import('./public/PublicApp').then((m) => ({ default: () => <m.PublicApp path={path} /> })),
    )
  : lazy(() => import('./App').then((m) => ({ default: m.App })));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={null}>
        <Root />
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
