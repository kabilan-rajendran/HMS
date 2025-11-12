import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';

type Invoice = {
	id: number;
	patientId: number;
	itemsJson: string;
	subtotal: number;
	tax: number;
	total: number;
	status: 'DRAFT' | 'SENT' | 'PAID' | 'VOID';
	createdAt: string;
	patient?: { id: number; name: string };
};

type ListResponse<T> = { data: T[]; meta?: { total: number; limit: number; offset: number } };

function useInvoices(params: { patientId?: number | null }) {
	const { patientId } = params;
	return useQuery({
		queryKey: ['invoices', { patientId }],
		queryFn: async (): Promise<ListResponse<Invoice>> => {
			const res = await apiClient.get('/invoices', {
				params: {
					...(patientId ? { patientId } : {}),
				},
			});
			return res.data as ListResponse<Invoice>;
		},
	});
}

export function BillingPage() {
	const queryClient = useQueryClient();
	const [patientIdInput, setPatientIdInput] = useState<string>('');
	const patientId = useMemo(() => {
		const n = Number(patientIdInput);
		return Number.isNaN(n) || n <= 0 ? null : n;
	}, [patientIdInput]);
	const listQuery = useInvoices({ patientId });

	type Line = { code: string; description: string; qty: string; unitPrice: string };
	const [lines, setLines] = useState<Line[]>([
		{ code: '99213', description: 'Office/outpatient visit, established patient', qty: '1', unitPrice: '100.00' },
	]);
	const [taxRate, setTaxRate] = useState<string>('0.08');
	const [createError, setCreateError] = useState<string | null>(null);
	const [downloadingId, setDownloadingId] = useState<number | null>(null);
	const [exportError, setExportError] = useState<string | null>(null);

	const createMutation = useMutation({
		mutationFn: async (payload: { patientId: number; items: { code?: string; description: string; qty: number; unitPrice: number }[]; taxRate?: number }) => {
			const res = await apiClient.post('/invoices', payload);
			return res.data as Invoice;
		},
		onSuccess: async () => {
			setCreateError(null);
			await queryClient.invalidateQueries({ queryKey: ['invoices'] });
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to create invoice';
			setCreateError(msg);
		},
	});

	const updateMutation = useMutation({
		mutationFn: async (payload: { id: number; items?: { code?: string; description: string; qty: number; unitPrice: number }[]; status?: Invoice['status']; taxRate?: number }) => {
			const res = await apiClient.patch(`/invoices/${payload.id}`, payload);
			return res.data as Invoice;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['invoices'] });
		},
	});

	async function downloadCsv(id: number) {
		try {
			setDownloadingId(id);
			setExportError(null);
			const res = await apiClient.get(`/invoices/${id}/export.csv`, {
				responseType: 'blob',
				params: { ts: Date.now() }, // cache buster
			});
			const blob = res.data as Blob;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			const supportsDownload = 'download' in HTMLAnchorElement.prototype;
			if (supportsDownload) {
				a.href = url;
				a.download = `invoice_${id}.csv`;
				// Some browsers require target to avoid blocking
				a.target = '_blank';
				document.body.appendChild(a);
				a.click();
				a.remove();
				// Delay revocation to ensure the download starts
				setTimeout(() => URL.revokeObjectURL(url), 4000);
			} else {
				// Fallback: open in a new tab (Safari/iOS)
				window.open(url, '_blank');
				setTimeout(() => URL.revokeObjectURL(url), 10000);
			}
		} catch (err: any) {
			const msg =
				err?.response?.data?.error ||
				err?.response?.data?.message ||
				(err?.response?.status === 401 ? 'Unauthorized' : err?.response?.status === 403 ? 'Forbidden' : 'Failed to export CSV');
			setExportError(msg);
			// Fallback: open in new tab with token as query param to avoid CORS complexities
			try {
				const token = localStorage.getItem('auth_token');
				if (token) {
					const directUrl = `${apiClient.defaults.baseURL}/invoices/${id}/export.csv?token=${encodeURIComponent(token)}&ts=${Date.now()}`;
					window.open(directUrl, '_blank');
				}
			} catch {
				// ignore
			}
		} finally {
			setDownloadingId(null);
		}
	}

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Billing</h2>

			<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16 }}>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>Create invoice</h3>
				<label style={{ display: 'grid', gap: 6, maxWidth: 320 }}>
					<span style={{ fontSize: 12 }}>Patient ID</span>
					<input
						value={patientIdInput}
						onChange={(e) => setPatientIdInput(e.target.value)}
						placeholder="Enter patient id"
						style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
					/>
				</label>
				<div style={{ marginTop: 10 }}>
					<div style={{ fontWeight: 600, marginBottom: 8 }}>Items</div>
					<div style={{ display: 'grid', gap: 8 }}>
						{lines.map((ln, idx) => (
							<div key={idx} style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr 2fr 1fr 1fr auto' }}>
								<input
									placeholder="Code (optional)"
									value={ln.code}
									onChange={(e) => {
										const next = [...lines];
										next[idx] = { ...ln, code: e.target.value };
										setLines(next);
									}}
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
								<input
									placeholder="Description"
									value={ln.description}
									onChange={(e) => {
										const next = [...lines];
										next[idx] = { ...ln, description: e.target.value };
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
								<input
									placeholder="Unit price"
									value={ln.unitPrice}
									onChange={(e) => {
										const next = [...lines];
										next[idx] = { ...ln, unitPrice: e.target.value };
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
							onClick={() => setLines((prev) => [...prev, { code: '', description: '', qty: '1', unitPrice: '0.00' }])}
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
				<div style={{ display: 'grid', gap: 6, maxWidth: 200, marginTop: 10 }}>
					<span style={{ fontSize: 12 }}>Tax rate (0 - 0.1)</span>
					<input
						placeholder="0.08"
						value={taxRate}
						onChange={(e) => setTaxRate(e.target.value)}
						style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
					/>
				</div>
				<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
					<button
						onClick={() => {
							setCreateError(null);
							const pid = Number(patientIdInput);
							if (!pid) {
								setCreateError('Provide a valid patientId');
							 return;
							}
							const items = lines
								.map((l) => ({
									code: l.code.trim() || undefined,
									description: l.description.trim(),
									qty: Number(l.qty),
									unitPrice: Number(l.unitPrice),
								}))
								.filter((l) => l.description && l.qty > 0 && l.unitPrice >= 0);
							if (items.length === 0) {
								setCreateError('Add at least one valid item');
								return;
							}
							const tr = Number(taxRate);
							const payload = { patientId: pid, items, ...(Number.isFinite(tr) ? { taxRate: tr } : {}) };
							createMutation.mutate(payload);
						}}
						disabled={createMutation.isPending}
						style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #10b981', background: '#10b981', color: '#fff', cursor: 'pointer' }}
					>
						{createMutation.isPending ? 'Creating…' : 'Create invoice'}
					</button>
					{createError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{createError}</div>}
				</div>
			</div>

			<div>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>Invoices</h3>
				{listQuery.isLoading ? (
					<div>Loading…</div>
				) : listQuery.isError ? (
					<div style={{ color: '#b91c1c' }}>Failed to load invoices</div>
				) : (
					<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
						<table style={{ width: '100%', borderCollapse: 'collapse' }}>
							<thead>
								<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Patient</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Status</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Subtotal</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Tax</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Total</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Actions</th>
								</tr>
							</thead>
							<tbody>
								{(listQuery.data?.data ?? []).map((inv) => (
									<tr key={inv.id}>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{inv.id}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{inv.patient?.name ?? inv.patientId}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{inv.status}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>${inv.subtotal.toFixed(2)}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>${inv.tax.toFixed(2)}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>${inv.total.toFixed(2)}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
												<button
													onClick={() => {
														const status = prompt('Set status to DRAFT/SENT/PAID/VOID', inv.status);
														if (!status) return;
														if (!['DRAFT', 'SENT', 'PAID', 'VOID'].includes(status)) return;
														updateMutation.mutate({ id: inv.id, status: status as Invoice['status'] });
													}}
													style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #0ea5e9', background: '#0ea5e9', color: '#fff', cursor: 'pointer' }}
												>
													Update status
												</button>
												<button
													onClick={() => {
														try {
															const parsed = JSON.parse(inv.itemsJson) as Array<{ code?: string; description: string; qty: number; unitPrice: number }>;
															const edited = prompt('Edit items as JSON', JSON.stringify(parsed, null, 2));
															if (!edited) return;
															const next = JSON.parse(edited);
															if (!Array.isArray(next)) return;
															updateMutation.mutate({ id: inv.id, items: next });
														} catch {
															// ignore
														}
													}}
													style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #10b981', background: '#10b981', color: '#fff', cursor: 'pointer' }}
												>
													Edit items
												</button>
												<button
													onClick={() => downloadCsv(inv.id)}
													disabled={downloadingId === inv.id}
													style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #3b82f6', background: '#3b82f6', color: '#fff', cursor: 'pointer' }}
												>
													{downloadingId === inv.id ? 'Exporting…' : 'Export CSV'}
												</button>
											</div>
											{exportError && <div style={{ color: '#b91c1c', marginTop: 8 }}>{exportError}</div>}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</div>
	);
}

