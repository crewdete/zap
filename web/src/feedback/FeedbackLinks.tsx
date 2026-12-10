import { Navigate, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { areaBase } from '../lib/occurrences';

/** /feedback/:id (push notification links) → the record in the user's own area. */
export function FeedbackLinkRedirect() {
  const { id = '' } = useParams();
  const { profile } = useAuth();
  if (!profile) return null;
  return <Navigate to={`${areaBase(profile.role)}/feedback/${encodeURIComponent(id)}`} replace />;
}

/** 1.3.0 addresses (Elogios) → Elogios e Sugestões. */
export function ComplimentsRedirect() {
  const { id } = useParams();
  const { profile } = useAuth();
  if (!profile) return null;
  const base = `${areaBase(profile.role)}/feedback`;
  return <Navigate to={id ? `${base}/${encodeURIComponent(id)}` : base} replace />;
}
