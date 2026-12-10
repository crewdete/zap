import { lazy, Suspense } from 'react';
import { createBrowserRouter } from 'react-router';
import { PublicOnly, RequireArea, RequireAuth, RootRedirect } from '../auth/guards';
import { AppShell } from './AppShell';
import { HomePage } from '../pages/HomePage';
import { LoginPage } from '../pages/LoginPage';
import { NotFoundInShell, NotFoundPage } from '../pages/NotFoundPage';
import { RouteErrorPage } from '../pages/RouteErrorPage';
import { CondominiumsPage } from '../admin/CondominiumsPage';
import { CondominiumDetailPage } from '../admin/CondominiumDetailPage';
import { TeamPage } from '../admin/TeamPage';
import { StaffCreatePage } from '../admin/StaffCreatePage';
import { StaffDetailPage } from '../admin/StaffDetailPage';
import { QrCodesPage } from '../admin/QrCodesPage';
import { QrCodeDetailPage } from '../admin/QrCodeDetailPage';
import { SettingsPage } from '../settings/SettingsPage';
import { OccurrenceCondominiumsPage } from '../occurrences/OccurrenceCondominiumsPage';
import { OccurrenceListPage } from '../occurrences/OccurrenceListPage';
import { OccurrenceDetailPage } from '../occurrences/OccurrenceDetailPage';
import { OccurrenceLinkRedirect } from '../occurrences/OccurrenceLinkRedirect';
import { FeedbackCondominiumsPage } from '../feedback/FeedbackCondominiumsPage';
import { FeedbackListPage } from '../feedback/FeedbackListPage';
import { FeedbackDetailPage } from '../feedback/FeedbackDetailPage';
import { ComplimentsRedirect, FeedbackLinkRedirect } from '../feedback/FeedbackLinks';
import { QrCondominiumPage } from '../admin/QrCondominiumPage';
import { LogsPage } from '../admin/LogsPage';
import { LoadingBlock } from '../components/AdminUi';
import { isDemoMode } from '../demo/config';

// Demo builds only (VITE_DEMO_MODE=true): role selection page. In a normal build DEMO_BUILD is
// the constant false and this chunk is not produced (docs/DEMO_ENVIRONMENT.md).
const LazyDemoPage = __DEMO_BUILD__
  ? lazy(() => import('../demo/DemoPage').then((m) => ({ default: m.DemoPage })))
  : null;
const demoRoutes = LazyDemoPage
  ? [
      {
        path: '/demo',
        element: (
          <Suspense fallback={null}>
            <LazyDemoPage />
          </Suspense>
        ),
      },
    ]
  : [];
// Account management (invitations, suspension, roles, assignments) is not part of the demo.
// In a normal build the component is not even part of the bundle.
const LazyDemoUnavailable = __DEMO_BUILD__
  ? lazy(() => import('../demo/DemoUnavailable').then((m) => ({ default: m.DemoUnavailable })))
  : null;
const demoUnavailable =
  LazyDemoUnavailable && isDemoMode() ? (
    <Suspense fallback={<LoadingBlock />}>
      <LazyDemoUnavailable />
    </Suspense>
  ) : null;

// The supervision dashboard is used by few people (ADM, coordinators with TODOS): loaded on
// demand so encarregados never download it.
const LazyDashboard = lazy(() =>
  import('../dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const dashboard = (
  <Suspense fallback={<LoadingBlock />}>
    <LazyDashboard />
  </Suspense>
);

/** Administration pages (Phase 03). Each is wrapped in RequireArea('admin'). */
const ADMIN_PAGES = [
  { path: 'condominiums', element: <CondominiumsPage /> },
  { path: 'condominiums/:id', element: <CondominiumDetailPage /> },
  { path: 'team', element: <TeamPage /> },
  { path: 'team/new', element: demoUnavailable ?? <StaffCreatePage /> },
  { path: 'team/:id', element: demoUnavailable ?? <StaffDetailPage /> },
  { path: 'qr-codes', element: <QrCodesPage /> },
  { path: 'qr-codes/c/:condominiumId', element: <QrCondominiumPage /> },
  { path: 'qr-codes/:id', element: <QrCodeDetailPage /> },
  // System logs (BR-111): /admin only (RequireArea admin); the database refuses other roles.
  { path: 'logs', element: <LogsPage /> },
  { path: 'dashboard', element: dashboard },
  { path: 'settings', element: <SettingsPage /> },
];

/** Occurrence pages (Phase 05), the same in both areas; the database scopes the data. */
const OCCURRENCE_PAGES = [
  { path: 'occurrences', element: <OccurrenceCondominiumsPage /> },
  { path: 'occurrences/c/:condominiumId', element: <OccurrenceListPage /> },
  { path: 'occurrences/:id', element: <OccurrenceDetailPage /> },
  // Elogios (BR-107): read-only, every role; the database scopes the data.
  // Elogios e Sugestões (BR-109): condominium cards → records of one condominium → record.
  { path: 'feedback', element: <FeedbackCondominiumsPage /> },
  { path: 'feedback/c/:condominiumId', element: <FeedbackListPage /> },
  { path: 'feedback/:id', element: <FeedbackDetailPage /> },
  // 1.3.0 addresses of the former Elogios section.
  { path: 'compliments', element: <ComplimentsRedirect /> },
  { path: 'compliments/:id', element: <ComplimentsRedirect /> },
];

/**
 * Routes. There is intentionally NO sign-up route: accounts are created only by
 * administrators (server-side). Guards are UX; the database enforces permissions.
 */
export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/', element: <RootRedirect /> },
      ...demoRoutes,
      {
        path: '/login',
        element: (
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        ),
      },
      // Notification deep links (push and shared links): routed to the user's own area after login.
      {
        path: '/occurrences/:id',
        element: (
          <RequireAuth>
            <OccurrenceLinkRedirect />
          </RequireAuth>
        ),
      },
      {
        path: '/feedback/:id',
        element: (
          <RequireAuth>
            <FeedbackLinkRedirect />
          </RequireAuth>
        ),
      },
      {
        path: '/admin',
        element: (
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        ),
        children: [
          {
            index: true,
            element: (
              <RequireArea area="admin">
                <HomePage area="admin" />
              </RequireArea>
            ),
          },
          ...[...ADMIN_PAGES, ...OCCURRENCE_PAGES].map(({ path, element }) => ({
            path,
            element: <RequireArea area="admin">{element}</RequireArea>,
          })),
          {
            path: '*',
            element: (
              <RequireArea area="admin">
                <NotFoundInShell />
              </RequireArea>
            ),
          },
        ],
      },
      {
        path: '/app',
        element: (
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        ),
        children: [
          {
            index: true,
            element: (
              <RequireArea area="operations">
                <HomePage area="operations" />
              </RequireArea>
            ),
          },
          // Supervision dashboard (Phase 06): the page and the database admit only coordinators
          // with TODOS here; restricted coordinators and encarregados see a refusal.
          ...[
            ...OCCURRENCE_PAGES,
            { path: 'dashboard', element: dashboard },
            { path: 'settings', element: <SettingsPage /> },
          ].map(({ path, element }) => ({
            path,
            element: <RequireArea area="operations">{element}</RequireArea>,
          })),
          { path: '*', element: <NotFoundInShell /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
