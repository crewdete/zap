import { createBrowserRouter } from 'react-router';
import { PublicOnly, RequireArea, RequireAuth, RootRedirect } from '../auth/guards';
import { AppShell } from './AppShell';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { HomePage } from '../pages/HomePage';
import { LoginPage } from '../pages/LoginPage';
import { NotFoundInShell, NotFoundPage } from '../pages/NotFoundPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { RouteErrorPage } from '../pages/RouteErrorPage';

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
