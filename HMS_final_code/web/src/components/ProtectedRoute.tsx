import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

interface ProtectedRouteProps {
    roles?: string[];
    children: React.ReactNode;
}

export function ProtectedRoute({ roles, children }: ProtectedRouteProps) {
    const { isAuthenticated, user, initializing } = useAuth();

    if (initializing) {
        return null;
    }

    if (!isAuthenticated) {
        return <Navigate to="/login" replace />;
    }

    if (roles && user && !roles.includes(user.role)) {
        return <Navigate to="/dashboard" replace />;
    }

    return <>{children}</>;
}


