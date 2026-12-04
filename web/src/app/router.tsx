import { createBrowserRouter } from 'react-router';
import { PublicOnly, RequireArea, RequireAuth, RootRedirect } from '../auth/guards';
import { AppShell } from './AppShell';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { HomePage } from '../pages/HomePage';
import { LoginPage } from '../pages/LoginPage';
import { NotFoundInShell, NotFoundPage } from '../pages/NotFoundPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { RouteErrorPage } from '../pages/RouteErrorPage';
import { CondominiumsPage } from '../admin/CondominiumsPage';
import { CondominiumDetailPage } from '../admin/CondominiumDetailPage';
import { TeamPage } from '../admin/TeamPage';
import { StaffInvitePage } from '../admin/StaffInvitePage';
import { StaffDetailPage } from '../admin/StaffDetailPage';
import { TemplatesPage } from '../admin/TemplatesPage';
import { TemplateEditorPage } from '../admin/TemplateEditorPage';
import { QrCodesPage } from '../admin/QrCodesPage';
import { QrCodeDetailPage } from '../admin/QrCodeDetailPage';

/** Administration pages (Phase 03). Each is wrapped in RequireArea('admin'). */
const ADMIN_PAGES = [
  { path: 'condominiums', element: <CondominiumsPage /> },
  { path: 'condominiums/:id', element: <CondominiumDetailPage /> },
  { path: 'team', element: <TeamPage /> },
  { path: 'team/new', element: <StaffInvitePage /> },
  { path: 'team/:id', element: <StaffDetailPage /> },
  { path: 'templates', element: <TemplatesPage /> },
  { path: 'templates/:id', element: <TemplateEditorPage /> },
  { path: 'qr-codes', element: <QrCodesPage /> },
  { path: 'qr-codes/:id', element: <QrCodeDetailPage /> },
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
      {
        path: '/login',
        element: (
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        ),
      },
      {
        path: '/forgot-password',
        element: (
          <PublicOnly>
            <ForgotPasswordPage />
          </PublicOnly>
        ),
      },
      { path: '/reset-password', element: <ResetPasswordPage /> },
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
          ...ADMIN_PAGES.map(({ path, element }) => ({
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
          { path: '*', element: <NotFoundInShell /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
