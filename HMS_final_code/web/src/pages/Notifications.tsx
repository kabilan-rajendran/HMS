import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type NotificationRow = {
	id: number;
	type: string;
	payloadJson: string;
	delivered: boolean;
	createdAt: string;
};

type ListResponse<T> = { data: T[]; meta?: any };

function useNotifications(type?: string) {
	return useQuery({
		queryKey: ['notifications', { type: type || '' }],
		queryFn: async (): Promise<ListResponse<NotificationRow>> => {
			const res = await apiClient.get('/notifications', { params: { ...(type ? { type } : {}) } });
			return res.data as ListResponse<NotificationRow>;
		},
	});
}

export function NotificationsPage() {
	const { user } = useAuth();
	const role = user?.role;
	const queryClient = useQueryClient();
	const canManage = role === 'ADMIN' || role === 'DOCTOR';

	const [typeFilter, setTypeFilter] = useState<string>('');
	const listQuery = useNotifications(role === 'ADMIN' ? undefined : (typeFilter || undefined));

	const [appointmentId, setAppointmentId] = useState<string>('');
	const [sendError, setSendError] = useState<string | null>(null);
	const sendMutation = useMutation({
		mutationFn: async (apptId: number) => {
			const res = await apiClient.post(`/notifications/reminder/appointment/${apptId}`, {});
			return res.data as NotificationRow;
		},
		onSuccess: async () => {
			setSendError(null);
			await queryClient.invalidateQueries({ queryKey: ['notifications'] });
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to send reminder';
			setSendError(msg);
		},
	});

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Notifications</h2>

			{canManage ? (
				<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16 }}>
					<h3 style={{ marginTop: 0, fontSize: 18 }}>Send appointment reminder</h3>
					<label style={{ display: 'grid', gap: 6, maxWidth: 240 }}>
						<span style={{ fontSize: 12 }}>Appointment ID</span>
						<input
							value={appointmentId}
							onChange={(e) => setAppointmentId(e.target.value)}
							placeholder="Enter appointment id"
							style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
						/>
					</label>
					<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
						<button
							onClick={() => {
								setSendError(null);
								const id = Number(appointmentId);
								if (!id) {
									setSendError('Provide a valid appointment id');
									return;
								}
								sendMutation.mutate(id);
							}}
							disabled={sendMutation.isPending}
							style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #3b82f6', background: '#3b82f6', color: '#fff', cursor: 'pointer' }}
						>
							{sendMutation.isPending ? 'Sending…' : 'Send reminder'}
						</button>
						{sendError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{sendError}</div>}
					</div>
				</div>
			) : (
				<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16, color: '#6b7280' }}>
					Only ADMIN and DOCTOR can send reminders or list notifications.
				</div>
			)}

			{canManage && (
				<div>
					<h3 style={{ marginTop: 0, fontSize: 18 }}>Recent notifications</h3>
					{role === 'ADMIN' ? null : (
						<label style={{ display: 'grid', gap: 6, maxWidth: 260, marginBottom: 10 }}>
							<span style={{ fontSize: 12 }}>Type filter (optional)</span>
							<input
								value={typeFilter}
								onChange={(e) => setTypeFilter(e.target.value)}
								placeholder="e.g. APPOINTMENT_REMINDER"
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
							/>
						</label>
					)}
					{listQuery.isLoading ? (
						<div>Loading…</div>
					) : listQuery.isError ? (
						<div style={{ color: '#b91c1c' }}>Failed to load notifications</div>
					) : (
						<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
							<table style={{ width: '100%', borderCollapse: 'collapse' }}>
								<thead>
									<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
										<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
										<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Type</th>
										<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Delivered</th>
										<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Payload</th>
										<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Created</th>
									</tr>
								</thead>
								<tbody>
									{(listQuery.data?.data ?? []).map((n) => (
										<tr key={n.id}>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{n.id}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{n.type}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{n.delivered ? 'Yes' : 'No'}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
												{n.payloadJson}
											</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{new Date(n.createdAt).toLocaleString()}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

