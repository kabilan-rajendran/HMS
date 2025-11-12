import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Prescription = {
	id: number;
	patientId: number;
	doctorId: number;
	itemsJson: string;
	status: 'DRAFT' | 'SIGNED' | 'SENT' | 'FULFILLED';
	createdAt: string;
	patient?: { id: number; name: string };
	doctor?: { id: number; name: string };
};

type ListResponse<T> = { data: T[]; meta?: any };

function usePrescriptions(params: { patientId?: number | null; doctorId?: number | null; status?: string | null }) {
	const { patientId, doctorId, status } = params;
	return useQuery({
		queryKey: ['prescriptions', { patientId, doctorId, status }],
		queryFn: async (): Promise<ListResponse<Prescription>> => {
			const res = await apiClient.get('/prescriptions', {
				params: {
					...(patientId ? { patientId } : {}),
					...(doctorId ? { doctorId } : {}),
					...(status ? { status } : {}),
				},
			});
			return res.data as ListResponse<Prescription>;
		},
	});
}

export function PrescriptionsPage() {
	const { user } = useAuth();
	const role = user?.role;
	const queryClient = useQueryClient();

	const isDoctor = role === 'DOCTOR';
	const isPharmacy = role === 'PHARMACY';

	// Shared filters
	const [patientIdInput, setPatientIdInput] = useState<string>('');
	const [doctorIdInput, setDoctorIdInput] = useState<string>('');
	const [statusFilter, setStatusFilter] = useState<string>(isPharmacy ? 'SENT' : '');

	const patientId = useMemo(() => {
		const n = Number(patientIdInput);
		return Number.isNaN(n) || n <= 0 ? null : n;
	}, [patientIdInput]);
	const doctorId = useMemo(() => {
		const n = Number(doctorIdInput);
		return Number.isNaN(n) || n <= 0 ? null : n;
	}, [doctorIdInput]);

	const listQuery = usePrescriptions({ patientId, doctorId, status: statusFilter || null });

	// Doctor: create/sign/send
	type Line = { drugName: string; sig: string; qty: string };
	const [lines, setLines] = useState<Line[]>([{ drugName: 'Amoxicillin', sig: 'TID x 7 days', qty: '30' }]);
	const [createError, setCreateError] = useState<string | null>(null);
	const createMutation = useMutation({
		mutationFn: async (payload: { patientId: number; doctorId: number; items: { drugName: string; sig: string; qty: number }[] }) => {
			const res = await apiClient.post('/prescriptions', payload);
			return res.data as Prescription;
		},
		onSuccess: async () => {
			setCreateError(null);
			await queryClient.invalidateQueries({ queryKey: ['prescriptions'] });
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to create prescription';
			setCreateError(msg);
		},
	});

	const signMutation = useMutation({
		mutationFn: async (id: number) => {
			const res = await apiClient.patch(`/prescriptions/${id}/sign`, {});
			return res.data as Prescription;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['prescriptions'] });
		},
	});

	const sendMutation = useMutation({
		mutationFn: async (id: number) => {
			const res = await apiClient.patch(`/prescriptions/${id}/send`, {});
			return res.data as Prescription;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['prescriptions'] });
		},
	});

	// Pharmacy: fulfill
	const [fulfillError, setFulfillError] = useState<string | null>(null);
	const fulfillMutation = useMutation({
		mutationFn: async (id: number) => {
			const res = await apiClient.patch(`/prescriptions/${id}/fulfill`, {});
			return res.data as Prescription;
		},
		onSuccess: async () => {
			setFulfillError(null);
			await queryClient.invalidateQueries({ queryKey: ['prescriptions'] });
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to fulfill';
			setFulfillError(msg);
		},
	});

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Prescriptions / Pharmacy</h2>

			<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16 }}>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>Filters</h3>
				<div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', maxWidth: 900 }}>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Patient ID</span>
						<input
							value={patientIdInput}
							onChange={(e) => setPatientIdInput(e.target.value)}
							placeholder="Optional"
							style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
						/>
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Doctor ID</span>
						<input
							value={doctorIdInput}
							onChange={(e) => setDoctorIdInput(e.target.value)}
							placeholder="Optional"
							style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
						/>
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Status</span>
						<select
							value={statusFilter}
							onChange={(e) => setStatusFilter(e.target.value)}
							style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
						>
							<option value="">All</option>
							<option value="DRAFT">DRAFT</option>
							<option value="SIGNED">SIGNED</option>
							<option value="SENT">SENT</option>
							<option value="FULFILLED">FULFILLED</option>
						</select>
					</label>
				</div>
			</div>

			{isDoctor && (
				<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16 }}>
					<h3 style={{ marginTop: 0, fontSize: 18 }}>Create prescription (DRAFT)</h3>
					<div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', maxWidth: 900 }}>
						<label style={{ display: 'grid', gap: 6 }}>
							<span style={{ fontSize: 12 }}>Patient ID</span>
							<input
								value={patientIdInput}
								onChange={(e) => setPatientIdInput(e.target.value)}
								placeholder="Enter patient id"
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
							/>
						</label>
						<label style={{ display: 'grid', gap: 6 }}>
							<span style={{ fontSize: 12 }}>Doctor ID</span>
							<input
								value={doctorIdInput}
								onChange={(e) => setDoctorIdInput(e.target.value)}
								placeholder="Enter doctor id"
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
							/>
						</label>
					</div>
					<div style={{ marginTop: 10 }}>
						<div style={{ fontWeight: 600, marginBottom: 8 }}>Items</div>
						<div style={{ display: 'grid', gap: 8 }}>
							{lines.map((ln, idx) => (
								<div key={idx} style={{ display: 'grid', gap: 8, gridTemplateColumns: '2fr 2fr 1fr auto' }}>
									<input
										placeholder="Drug name"
										value={ln.drugName}
										onChange={(e) => {
											const next = [...lines];
											next[idx] = { ...ln, drugName: e.target.value };
											setLines(next);
										}}
										style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
									/>
									<input
										placeholder="SIG (directions)"
										value={ln.sig}
										onChange={(e) => {
											const next = [...lines];
											next[idx] = { ...ln, sig: e.target.value };
											setLines(next);
										}}
										style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
									/>
									<input
										placeholder="Qty"
										value={ln.qty}
										onChange={(e) => {
											const next = [...lines];
											next[idx] = { ...ln, qty: e.target.value };
											setLines(next);
										}}
										style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
									/>
									<button
										onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
										style={{
											padding: '6px 8px',
											borderRadius: 6,
											border: '1px solid #ef4444',
											background: '#ef4444',
											color: '#fff',
											cursor: 'pointer',
										}}
									>
										Remove
									</button>
								</div>
							))}
						</div>
						<div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
							<button
								onClick={() => setLines((prev) => [...prev, { drugName: '', sig: '', qty: '1' }])}
								style={{
									padding: '6px 10px',
									borderRadius: 6,
									border: '1px solid #0ea5e9',
									background: '#0ea5e9',
									color: '#fff',
									cursor: 'pointer',
								}}
							>
								Add line
							</button>
						</div>
					</div>
					<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
						<button
							onClick={() => {
								setCreateError(null);
								const pid = Number(patientIdInput);
								const did = Number(doctorIdInput);
								if (!pid || !did) {
									setCreateError('Provide valid patientId and doctorId');
									return;
								}
								const items = lines
									.map((l) => ({ drugName: l.drugName.trim(), sig: l.sig.trim(), qty: Number(l.qty) }))
									.filter((l) => l.drugName && l.sig && Number.isInteger(l.qty) && l.qty > 0);
								if (items.length === 0) {
									setCreateError('Add at least one valid item');
									return;
								}
								createMutation.mutate({ patientId: pid, doctorId: did, items });
							}}
							disabled={createMutation.isPending}
							style={{
								padding: '8px 12px',
								borderRadius: 8,
								border: '1px solid #10b981',
								background: '#10b981',
								color: '#fff',
								cursor: 'pointer',
							}}
						>
							{createMutation.isPending ? 'Creating…' : 'Create DRAFT'}
						</button>
						{createError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{createError}</div>}
					</div>
				</div>
			)}

			<div>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>Prescriptions</h3>
				{listQuery.isLoading ? (
					<div>Loading…</div>
				) : listQuery.isError ? (
					<div style={{ color: '#b91c1c' }}>Failed to load prescriptions</div>
				) : (
					<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
						<table style={{ width: '100%', borderCollapse: 'collapse' }}>
							<thead>
								<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Patient</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Doctor</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Status</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Items</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Actions</th>
								</tr>
							</thead>
							<tbody>
								{(listQuery.data?.data ?? []).map((p) => {
									let items: Array<{ drugName: string; sig: string; qty: number }> = [];
									try {
										const parsed = JSON.parse(p.itemsJson);
										if (Array.isArray(parsed)) items = parsed;
									} catch {
										items = [];
									}
									return (
										<tr key={p.id}>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.id}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.patient?.name ?? p.patientId}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.doctor?.name ?? p.doctorId}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.status}</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
												{items.length === 0 ? '—' : items.map((it, i) => `${it.drugName} (${it.qty}) · ${it.sig}`).join('; ')}
											</td>
											<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
												{isDoctor && p.status === 'DRAFT' && (
													<button
														onClick={() => signMutation.mutate(p.id)}
														disabled={signMutation.isPending}
														style={{
															padding: '6px 8px',
															borderRadius: 6,
															border: '1px solid #0ea5e9',
															background: '#0ea5e9',
															color: '#fff',
															cursor: 'pointer',
															marginRight: 8,
														}}
													>
														{signMutation.isPending ? 'Signing…' : 'Sign'}
													</button>
												)}
												{isDoctor && p.status === 'SIGNED' && (
													<button
														onClick={() => sendMutation.mutate(p.id)}
														disabled={sendMutation.isPending}
														style={{
															padding: '6px 8px',
															borderRadius: 6,
															border: '1px solid #10b981',
															background: '#10b981',
															color: '#fff',
															cursor: 'pointer',
															marginRight: 8,
														}}
													>
														{sendMutation.isPending ? 'Sending…' : 'Send to pharmacy'}
													</button>
												)}
												{isPharmacy && p.status === 'SENT' && (
													<button
														onClick={() => fulfillMutation.mutate(p.id)}
														disabled={fulfillMutation.isPending}
														style={{
															padding: '6px 8px',
															borderRadius: 6,
															border: '1px solid #3b82f6',
															background: '#3b82f6',
															color: '#fff',
															cursor: 'pointer',
														}}
													>
														{fulfillMutation.isPending ? 'Fulfilling…' : 'Fulfill'}
													</button>
												)}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
				{fulfillError && <div style={{ color: '#b91c1c', marginTop: 8 }}>{fulfillError}</div>}
			</div>
		</div>
	);
}

