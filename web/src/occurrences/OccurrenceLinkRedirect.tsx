import { Navigate, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { areaBase } from '../lib/occurrences';

/** /occurrences/:id (push notification links) → the occurrence in the user's own area. */
export function OccurrenceLinkRedirect() {
  const { id = '' } = useParams();
  const { profile } = useAuth();
  if (!profile) return null;
  return (
    <Navigate to={`${areaBase(profile.role)}/occurrences/${encodeURIComponent(id)}`} replace />
  );
}
