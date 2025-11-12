import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

export function SignupPage() {
	const navigate = useNavigate();
	const { login } = useAuth();
	const [name, setName] = useState('');
	const [phone, setPhone] = useState('');
	const [email, setEmail] = useState('');
	const [password, setPassword] = useState('');
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function onSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		setLoading(true);
		try {
			await apiClient.post('/auth/register', { name, phone, email, password });
			// Auto-login after successful signup
			await login({ email, password });
			navigate('/dashboard', { replace: true });
		} catch (err: any) {
			const msg =
				err?.response?.data?.error ||
				(err?.response?.data?.issues && Array.isArray(err.response.data.issues) && err.response.data.issues[0]?.message) ||
				'Sign up failed. Check your details.';
			setError(msg);
		} finally {
			setLoading(false);
		}
	}

	return (
		<div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', fontFamily: 'system-ui, sans-serif' }}>
			<form onSubmit={onSubmit} style={{ width: 420, padding: 24, border: '1px solid #eee', borderRadius: 12 }}>
				<h1 style={{ margin: 0, marginBottom: 16, fontSize: 22 }}>Create patient account</h1>
				<div style={{ display: 'grid', gap: 12 }}>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12, color: '#444' }}>Full name</span>
						<input value={name} onChange={(e) => setName(e.target.value)} placeholder="John Doe" required style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12, color: '#444' }}>Phone</span>
						<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 012-3456" style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12, color: '#444' }}>Email</span>
						<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12, color: '#444' }}>Password</span>
						<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={6} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					{error && <div style={{ color: '#b91c1c', fontSize: 13 }}>{error}</div>}
					<button type="submit" disabled={loading} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #10b981', background: '#10b981', color: '#fff', cursor: 'pointer' }}>
						{loading ? 'Creating…' : 'Create account'}
					</button>
					<button type="button" onClick={() => navigate('/login')} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', cursor: 'pointer' }}>
						Back to sign in
					</button>
				</div>
			</form>
		</div>
	);
}


