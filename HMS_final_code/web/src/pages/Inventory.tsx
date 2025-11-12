import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Inventory = {
	id: number;
	drugName: string;
	strength: string;
	form: string;
	lot: string;
	expiry: string;
	qtyOnHand: number;
	reorderLevel: number;
};

type ListResponse<T> = { data: T[]; meta?: any };

function useInventory(lowOnly: boolean) {
	return useQuery({
		queryKey: ['inventory', { lowOnly }],
		queryFn: async (): Promise<ListResponse<Inventory>> => {
			const res = await apiClient.get('/inventory', { params: { ...(lowOnly ? { lowOnly: '1' } : {}) } });
			return res.data as ListResponse<Inventory>;
		},
	});
}

export function InventoryPage() {
	const { user } = useAuth();
	const role = user?.role;
	const queryClient = useQueryClient();

	const [lowOnly, setLowOnly] = useState<boolean>(false);
	const listQuery = useInventory(lowOnly);
	const [createError, setCreateError] = useState<string | null>(null);

	const [drugName, setDrugName] = useState<string>('Amoxicillin');
	const [strength, setStrength] = useState<string>('500mg');
	const [form, setForm] = useState<string>('Capsule');
	const [lot, setLot] = useState<string>('LOT-1');
	const [expiry, setExpiry] = useState<string>(() => {
		const d = new Date();
		d.setFullYear(d.getFullYear() + 1);
		return d.toISOString().slice(0, 10);
	});
	const [qtyOnHand, setQtyOnHand] = useState<string>('100');
	const [reorderLevel, setReorderLevel] = useState<string>('10');

	const createMutation = useMutation({
		mutationFn: async () => {
			const payload = {
				drugName: drugName.trim(),
				strength: strength.trim(),
				form: form.trim(),
				lot: lot.trim(),
				expiry,
				qtyOnHand: Number(qtyOnHand),
				reorderLevel: Number(reorderLevel),
			};
			const res = await apiClient.post('/inventory', payload);
			return res.data as Inventory;
		},
		onSuccess: async () => {
			setCreateError(null);
			await queryClient.invalidateQueries({ queryKey: ['inventory'] });
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to add inventory';
			setCreateError(msg);
		},
	});

	const updateQtyMutation = useMutation({
		mutationFn: async (payload: { id: number; qtyOnHand: number }) => {
			const res = await apiClient.patch(`/inventory/${payload.id}`, { qtyOnHand: payload.qtyOnHand });
			return res.data as Inventory;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['inventory'] });
		},
	});

	const deleteMutation = useMutation({
		mutationFn: async (id: number) => {
			await apiClient.delete(`/inventory/${id}`);
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['inventory'] });
		},
	});

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Inventory</h2>

			<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16 }}>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>Add inventory item</h3>
				<div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Drug name</span>
						<input value={drugName} onChange={(e) => setDrugName(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Strength</span>
						<input value={strength} onChange={(e) => setStrength(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Form</span>
						<input value={form} onChange={(e) => setForm(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Lot</span>
						<input value={lot} onChange={(e) => setLot(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Expiry</span>
						<input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Qty on hand</span>
						<input value={qtyOnHand} onChange={(e) => setQtyOnHand(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Reorder level</span>
						<input value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }} />
					</label>
				</div>
				<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
					<button
						onClick={() => {
							setCreateError(null);
							createMutation.mutate();
						}}
						disabled={createMutation.isPending}
						style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #10b981', background: '#10b981', color: '#fff', cursor: 'pointer' }}
					>
						{createMutation.isPending ? 'Adding…' : 'Add'}
					</button>
					{createError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{createError}</div>}
				</div>
			</div>

			<div>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>Inventory items</h3>
				<label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
					<input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
					<span style={{ fontSize: 13 }}>Show low stock only</span>
				</label>
				{listQuery.isLoading ? (
					<div>Loading…</div>
				) : listQuery.isError ? (
					<div style={{ color: '#b91c1c' }}>Failed to load inventory</div>
				) : (
					<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
						<table style={{ width: '100%', borderCollapse: 'collapse' }}>
							<thead>
								<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Drug</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Strength</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Form</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Lot</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Expiry</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Qty</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Reorder</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Actions</th>
								</tr>
							</thead>
							<tbody>
								{(listQuery.data?.data ?? []).map((row) => {
									const isLow = row.qtyOnHand <= row.reorderLevel;
									return (
									<tr key={row.id} style={{ background: isLow ? '#fef2f2' : undefined }}>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{row.id}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{row.drugName}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{row.strength}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{row.form}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{row.lot}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{new Date(row.expiry).toLocaleDateString()}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											{row.qtyOnHand}
											{isLow && (
												<span style={{ marginLeft: 8, padding: '2px 6px', borderRadius: 999, background: '#fee2e2', color: '#b91c1c', fontSize: 12 }}>
													LOW
												</span>
											)}
										</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{row.reorderLevel}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											<button
												onClick={() => {
													const next = prompt('New quantity on hand', String(row.qtyOnHand));
													if (!next) return;
													const val = Number(next);
													if (!Number.isInteger(val) || val < 0) return;
													updateQtyMutation.mutate({ id: row.id, qtyOnHand: val });
												}}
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
												Adjust qty
											</button>
											{role === 'ADMIN' && (
												<button
													onClick={() => {
														if (confirm('Delete this inventory row?')) {
															deleteMutation.mutate(row.id);
														}
													}}
													style={{
														padding: '6px 8px',
														borderRadius: 6,
														border: '1px solid #ef4444',
														background: '#ef4444',
														color: '#fff',
														cursor: 'pointer',
													}}
												>
													Delete
												</button>
											)}
										</td>
									</tr>
								)})}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</div>
	);
}

