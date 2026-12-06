import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { DirectorDashboard } from './DirectorDashboard';
import { PrincipalDashboard } from './PrincipalDashboard';
import { StudentDashboard } from './StudentDashboard';
import { TeacherDashboard } from './TeacherDashboard';

export function PortalRouterPage() {
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }

  if (user.role === 'director') {
    return <DirectorDashboard />;
  }

  if (user.role === 'principal') {
    return <PrincipalDashboard />;
  }

  if (user.role === 'teacher') {
    return <TeacherDashboard />;
  }

  if (user.role === 'student') {
    return <StudentDashboard />;
  }

  return <Navigate to="/login" replace />;
}
