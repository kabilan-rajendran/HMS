import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Patient = {
	id: number;
	userId: number | null;
	name: string;
	dob: string; // ISO
	phone: string;
	email: string;
	insuranceJson: string | null;
};

type PatientsListResponse = {
	data: Patient[];
	meta: { total: number; limit: number; offset: number };
};

type UpsertPatientInput = {
	name: string;
	dob: string; // YYYY-MM-DD
	phone: string;
	email: string;
	insuranceJson?: string | null;
	userId?: number | null;
};

type PatientSortBy = 'id' | 'name' | 'dob' | 'email';
type SortOrder = 'asc' | 'desc';

function usePatients(q: string, page: number, pageSize: number, sortBy: PatientSortBy, sortOrder: SortOrder) {
	return useQuery({
		queryKey: ['patients', q, page, pageSize, sortBy, sortOrder],
		queryFn: async (): Promise<PatientsListResponse> => {
			const params = new URLSearchParams();
			if (q.trim().length > 0) params.set('q', q.trim());
			params.set('limit', String(pageSize));
			params.set('offset', String(page * pageSize));
			params.set('sortBy', sortBy);
			params.set('sortOrder', sortOrder);
			const res = await apiClient.get(`/patients?${params.toString()}`);
			return res.data as PatientsListResponse;
		},
	});
}

export function PatientsPage() {
	const queryClient = useQueryClient();
	const { user } = useAuth();
	const role = user?.role;

	const [q, setQ] = useState('');
	const [page, setPage] = useState(0);
	const pageSize = 10;
	const [sortBy, setSortBy] = useState<PatientSortBy>('id');
	const [sortOrder, setSortOrder] = useState<SortOrder>('asc');

	const { data, isLoading, isError, error, refetch, isFetching } = usePatients(q, page, pageSize, sortBy, sortOrder);

	const canCreate = role === 'ADMIN';
	const canEdit = role === 'ADMIN' || role === 'BILLING';

	type ModalState =
		| { open: false }
		| { open: true; mode: 'create'; draft: UpsertPatientInput }
		| { open: true; mode: 'edit'; id: number; draft: UpsertPatientInput };
	const [modal, setModal] = useState<ModalState>({ open: false });
	const [formError, setFormError] = useState<string | null>(null);

	const createMutation = useMutation({
		mutationFn: async (input: UpsertPatientInput) => {
			const res = await apiClient.post('/patients', input);
			return res.data as Patient;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['patients'] });
			setModal({ open: false });
		},
		onError: (err: any) => {
			const msg =
				err?.response?.data?.error ||
				err?.response?.data?.message ||
				'Failed to create patient';
			setFormError(msg);
		},
	});

	const updateMutation = useMutation({
		mutationFn: async (payload: { id: number; input: Partial<UpsertPatientInput> }) => {
			const res = await apiClient.patch(`/patients/${payload.id}`, payload.input);
			return res.data as Patient;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['patients'] });
			setModal({ open: false });
		},
		onError: (err: any) => {
			const msg =
				err?.response?.data?.error ||
				err?.response?.data?.message ||
				'Failed to update patient';
			setFormError(msg);
		},
	});

	const total = data?.meta.total ?? 0;
	const pageCount = useMemo(() => Math.max(1, Math.ceil(total / pageSize)), [total]);

	function toggleSort(next: PatientSortBy) {
		setPage(0);
		if (sortBy === next) {
			setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
		} else {
			setSortBy(next);
			setSortOrder('asc');
		}
	}

	function renderSortLabel(label: string, key: PatientSortBy) {
		const isActive = sortBy === key;
		const arrow = !isActive ? '' : sortOrder === 'asc' ? ' ▲' : ' ▼';
		return label + arrow;
	}

	function openCreate() {
		setFormError(null);
		setModal({
			open: true,
			mode: 'create',
			draft: { name: '', dob: '', phone: '', email: '', insuranceJson: '' },
		});
	}
	function openEdit(p: Patient) {
		setFormError(null);
		setModal({
			open: true,
			mode: 'edit',
			id: p.id,
			draft: {
				name: p.name,
				dob: (p.dob || '').slice(0, 10),
				phone: p.phone,
				email: p.email,
				insuranceJson: p.insuranceJson ?? '',
			},
		});
	}

	function submitCreate(e: React.FormEvent) {
		e.preventDefault();
		if (modal.open && modal.mode === 'create') {
			setFormError(null);
			// Basic required validation
			if (!modal.draft.name || !modal.draft.dob || !modal.draft.phone || !modal.draft.email) {
				setFormError('Please fill all required fields.');
				return;
			}
			createMutation.mutate({
				name: modal.draft.name.trim(),
				dob: modal.draft.dob.trim(),
				phone: modal.draft.phone.trim(),
				email: modal.draft.email.trim(),
				insuranceJson:
					modal.draft.insuranceJson && modal.draft.insuranceJson.trim().length > 0
						? modal.draft.insuranceJson.trim()
						: null,
			});
		}
	}

	function submitEdit(e: React.FormEvent) {
		e.preventDefault();
		if (modal.open && modal.mode === 'edit') {
			setFormError(null);
			updateMutation.mutate({
				id: modal.id,
				input: {
					name: modal.draft.name?.trim(),
					dob: modal.draft.dob?.trim(),
					phone: modal.draft.phone?.trim(),
					email: modal.draft.email?.trim(),
					insuranceJson:
						modal.draft.insuranceJson && modal.draft.insuranceJson.trim().length > 0
							? modal.draft.insuranceJson.trim()
							: undefined,
				},
			});
		}
	}

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Patients</h2>

			<div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 }}>
				<input
					type="text"
					placeholder="Search by name or email"
					value={q}
					onChange={(e) => {
						setQ(e.target.value);
						setPage(0);
					}}
					style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd', minWidth: 260 }}
				/>
				<button
					onClick={() => refetch()}
					disabled={isFetching}
					style={{
						padding: '8px 12px',
						borderRadius: 8,
						border: '1px solid #3b82f6',
						background: '#3b82f6',
						color: '#fff',
						cursor: 'pointer',
					}}
				>
					{isFetching ? 'Searching…' : 'Search'}
				</button>
				{canCreate && (
					<button
						onClick={openCreate}
						style={{
							padding: '8px 12px',
							borderRadius: 8,
							border: '1px solid #10b981',
							background: '#10b981',
							color: '#fff',
							cursor: 'pointer',
							marginLeft: 'auto',
						}}
					>
						New Patient
					</button>
				)}
			</div>

			{isLoading ? (
				<div>Loading…</div>
			) : isError ? (
				<div style={{ color: '#b91c1c' }}>
					{(error as any)?.response?.data?.error || 'Failed to load patients'}
				</div>
			) : (
				<>
					<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
						<table style={{ width: '100%', borderCollapse: 'collapse' }}>
							<thead>
								<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
									<th style={{ padding: 8, borderBottom: '1px solid #eee', cursor: 'pointer' }} onClick={() => toggleSort('id')}>
										{renderSortLabel('ID', 'id')}
									</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee', cursor: 'pointer' }} onClick={() => toggleSort('name')}>
										{renderSortLabel('Name', 'name')}
									</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee', cursor: 'pointer' }} onClick={() => toggleSort('dob')}>
										{renderSortLabel('DOB', 'dob')}
									</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Phone</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee', cursor: 'pointer' }} onClick={() => toggleSort('email')}>
										{renderSortLabel('Email', 'email')}
									</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Actions</th>
								</tr>
							</thead>
							<tbody>
								{data?.data?.map((p) => (
									<tr key={p.id}>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.id}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.name}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											{(p.dob || '').slice(0, 10)}
										</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.phone}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{p.email}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											{canEdit ? (
												<button
													onClick={() => openEdit(p)}
													style={{
														padding: '6px 8px',
														borderRadius: 6,
														border: '1px solid #ddd',
														background: '#fff',
														cursor: 'pointer',
													}}
												>
													Edit
												</button>
											) : (
												<span style={{ color: '#9ca3af' }}>—</span>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>

					<div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
						<button
							onClick={() => setPage((p) => Math.max(0, p - 1))}
							disabled={page === 0}
							style={{
								padding: '6px 10px',
								borderRadius: 6,
								border: '1px solid #ddd',
								background: '#fff',
								cursor: 'pointer',
							}}
						>
							Prev
						</button>
						<div style={{ fontSize: 13, color: '#444' }}>
							Page {page + 1} of {pageCount}
						</div>
						<button
							onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
							disabled={page + 1 >= pageCount}
							style={{
								padding: '6px 10px',
								borderRadius: 6,
								border: '1px solid #ddd',
								background: '#fff',
								cursor: 'pointer',
							}}
						>
							Next
						</button>
					</div>
				</>
			)}

			{modal.open && (
				<div
					aria-modal
					role="dialog"
					style={{
						position: 'fixed',
						inset: 0,
						background: 'rgba(0,0,0,0.45)',
						display: 'grid',
						placeItems: 'center',
						padding: 16,
					}}
					onClick={() => setModal({ open: false })}
				>
					<div
						onClick={(e) => e.stopPropagation()}
						style={{
							width: '100%',
							maxWidth: 520,
							background: '#fff',
							borderRadius: 12,
							border: '1px solid #e5e7eb',
							padding: 16,
						}}
					>
						<h3 style={{ margin: 0, marginBottom: 12, fontSize: 18 }}>
							{modal.mode === 'create' ? 'New Patient' : `Edit Patient #${'id' in modal ? modal.id : ''}`}
						</h3>
						<form onSubmit={modal.mode === 'create' ? submitCreate : submitEdit} style={{ display: 'grid', gap: 10 }}>
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>Name</span>
								<input
									value={modal.draft.name}
									onChange={(e) => setModal({ ...(modal as any), draft: { ...modal.draft, name: e.target.value } })}
									required
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
							<label style={{ display: 'grid', gap: 6 }}>
							<span style={{ fontSize: 12 }}>DOB</span>
								<input
									type="date"
									value={modal.draft.dob}
									onChange={(e) => setModal({ ...(modal as any), draft: { ...modal.draft, dob: e.target.value } })}
									required
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>Phone</span>
								<input
									value={modal.draft.phone}
									onChange={(e) => setModal({ ...(modal as any), draft: { ...modal.draft, phone: e.target.value } })}
									required
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>Email</span>
								<input
									type="email"
									value={modal.draft.email}
									onChange={(e) => setModal({ ...(modal as any), draft: { ...modal.draft, email: e.target.value } })}
									required
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>Insurance (JSON string)</span>
								<input
									value={modal.draft.insuranceJson ?? ''}
									onChange={(e) =>
										setModal({
											...(modal as any),
											draft: { ...modal.draft, insuranceJson: e.target.value },
										})
									}
									placeholder='{"provider":"...","policy":"..."}'
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
							{formError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{formError}</div>}
							<div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
								<button
									type="button"
									onClick={() => setModal({ open: false })}
									style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', cursor: 'pointer' }}
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={createMutation.isPending || updateMutation.isPending}
									style={{
										padding: '8px 12px',
										borderRadius: 8,
										border: '1px solid #3b82f6',
										background: '#3b82f6',
										color: '#fff',
										cursor: 'pointer',
									}}
								>
									{modal.mode === 'create'
										? createMutation.isPending
											? 'Creating…'
											: 'Create'
										: updateMutation.isPending
										? 'Saving…'
										: 'Save'}
								</button>
							</div>
						</form>
					</div>
				</div>
			)}
		</div>
	);
}


