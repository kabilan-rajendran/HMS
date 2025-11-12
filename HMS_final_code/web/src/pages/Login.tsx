import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

export function LoginPage() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login({ email, password });
      navigate('/dashboard', { replace: true });
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Login failed. Check your credentials.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', fontFamily: 'system-ui, sans-serif' }}>
      <form onSubmit={onSubmit} style={{ width: 380, padding: 24, border: '1px solid #eee', borderRadius: 12 }}>
        <h1 style={{ margin: 0, marginBottom: 16, fontSize: 22 }}>HMS Login</h1>
        <div style={{ display: 'grid', gap: 12 }}>
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 12, color: '#444' }}>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd' }}
              required
            />
          </label>
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 12, color: '#444' }}>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd' }}
              required
            />
          </label>
          {error && <div style={{ color: '#b91c1c', fontSize: 13 }}>{error}</div>}
          <button
            type="submit"
            disabled={loading}
            style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #3b82f6', background: '#3b82f6', color: '#fff', cursor: 'pointer' }}
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/signup')}
            style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #10b981', background: '#fff', color: '#10b981', cursor: 'pointer' }}
          >
            Sign up
          </button>
        </div>
      </form>
    </div>
  );
}






