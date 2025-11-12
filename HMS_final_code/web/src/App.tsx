import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { PatientsPage } from './pages/Patients';
import { DoctorsPage } from './pages/Doctors';
import { AppointmentsPage } from './pages/Appointments';
import { PrescriptionsPage } from './pages/Prescriptions';
import { InventoryPage } from './pages/Inventory';
import { BillingPage } from './pages/Billing';
import { NotificationsPage } from './pages/Notifications';
import { SignupPage } from './pages/Signup';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />

      <Route element={<ProtectedRoute><Shell /></ProtectedRoute>}>
        <Route index element={<Navigate to="/appointments" replace />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute roles={['ADMIN', 'PHARMACY', 'PATIENT']}>
              <DashboardPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/patients"
          element={
            <ProtectedRoute roles={['ADMIN', 'DOCTOR', 'BILLING']}>
              <PatientsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/doctors"
          element={
            <ProtectedRoute roles={['ADMIN']}>
              <DoctorsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/appointments"
          element={
            <ProtectedRoute roles={['ADMIN', 'DOCTOR', 'PATIENT']}>
              <AppointmentsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/prescriptions"
          element={
            <ProtectedRoute roles={['DOCTOR', 'PHARMACY']}>
              <PrescriptionsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/inventory"
          element={
            <ProtectedRoute roles={['PHARMACY', 'ADMIN']}>
              <InventoryPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/billing"
          element={
            <ProtectedRoute roles={['BILLING', 'ADMIN']}>
              <BillingPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/notifications"
          element={
            <ProtectedRoute roles={['ADMIN']}>
              <NotificationsPage />
            </ProtectedRoute>
          }
        />
      </Route>

      <Route path="*" element={<Navigate to="/appointments" replace />} />
    </Routes>
  );
}

function Shell() {
  return (
    <Layout>
      <Outlet />
    </Layout>
  );
}
