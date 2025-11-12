import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

interface LayoutProps {
  children: React.ReactNode;
}

type NavItem = {
  to: string;
  label: string;
  roles?: string[];
};

const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', roles: ['ADMIN', 'PHARMACY', 'PATIENT'] },
  { to: '/patients', label: 'Patients', roles: ['ADMIN', 'DOCTOR', 'BILLING'] },
  { to: '/doctors', label: 'Doctors', roles: ['ADMIN'] },
  { to: '/appointments', label: 'Appointments', roles: ['ADMIN', 'DOCTOR', 'PATIENT'] },
  { to: '/prescriptions', label: 'Prescriptions/Pharmacy', roles: ['DOCTOR', 'PHARMACY'] },
  { to: '/inventory', label: 'Inventory', roles: ['PHARMACY', 'ADMIN'] },
  { to: '/billing', label: 'Billing', roles: ['BILLING', 'ADMIN'] },
  { to: '/notifications', label: 'Notifications', roles: ['ADMIN'] },
];

export function Layout({ children }: LayoutProps) {
  const { user, logout } = useAuth();
  const role = user?.role;

  const items = NAV_ITEMS.filter((item) => {
    if (!item.roles || item.roles.length === 0) return true;
    if (!role) return false;
    return item.roles.includes(role);
  });

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', minHeight: '100vh', fontFamily: 'system-ui, sans-serif' }}>
      <aside style={{ borderRight: '1px solid #eee', padding: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 18, marginBottom: 16 }}>HMS</div>
        <nav style={{ display: 'grid', gap: 8 }}>
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              style={({ isActive }) => ({
                padding: '10px 12px',
                borderRadius: 8,
                textDecoration: 'none',
                color: isActive ? '#fff' : '#111',
                background: isActive ? '#3b82f6' : 'transparent',
              })}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main style={{ display: 'grid', gridTemplateRows: '56px 1fr' }}>
        <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', borderBottom: '1px solid #eee' }}>
          <div style={{ fontSize: 16, color: '#444' }}>Hospital Management System</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ color: '#666' }}>
              {user?.name || user?.email} {user?.role ? `· ${user.role}` : ''}
            </div>
            <button
              onClick={logout}
              style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', cursor: 'pointer' }}
            >
              Logout
            </button>
          </div>
        </header>
        <section style={{ padding: 16 }}>
          {children}
        </section>
      </main>
    </div>
  );
}


