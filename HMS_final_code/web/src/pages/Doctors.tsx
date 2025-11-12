import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Doctor = { id: number; name: string; department: string; specialty: string };
type ListResponse<T> = { data: T[]; meta?: any };
type Availability = {
	id: number;
	doctorId: number;
	dayOfWeek: number;
	startTime: string;
	endTime: string;
	slotMinutes: number;
};

type DoctorSortBy = 'id' | 'name' | 'department' | 'specialty';
type SortOrder = 'asc' | 'desc';

function useDoctors(params: { q: string; sortBy: DoctorSortBy; sortOrder: SortOrder }) {
	const { q, sortBy, sortOrder } = params;
	return useQuery({
		queryKey: ['doctors', { q, sortBy, sortOrder }],
		queryFn: async (): Promise<ListResponse<Doctor>> => {
			const res = await apiClient.get('/doctors', {
				params: {
					...(q.trim().length > 0 ? { q: q.trim() } : {}),
					sortBy,
					sortOrder,
				},
			});
			return res.data as ListResponse<Doctor>;
		},
		staleTime: 5 * 60 * 1000,
		keepPreviousData: true,
		refetchOnWindowFocus: false,
	});
}

function useAvailability(doctorId: number | '') {
	return useQuery({
		queryKey: ['doctorAvailability', doctorId],
		enabled: Boolean(doctorId),
		queryFn: async (): Promise<ListResponse<Availability>> => {
			const res = await apiClient.get(`/doctors/${doctorId}/availability`);
			return res.data as ListResponse<Availability>;
		},
	});
}

export function DoctorsPage() {
	const { user } = useAuth();
	const role = user?.role;
	const queryClient = useQueryClient();

	const [q, setQ] = useState<string>('');
	const [sortBy, setSortBy] = useState<DoctorSortBy>('id');
	const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
	const { data: doctorsData, isLoading: loadingDoctors, error: doctorsError } = useDoctors({ q, sortBy, sortOrder });
	const doctors = doctorsData?.data ?? [];

	const [selectedDoctorId, setSelectedDoctorId] = useState<number | ''>('');
	const [from, setFrom] = useState<string>(() => new Date().toISOString().slice(0, 10));
	const [to, setTo] = useState<string>(() => {
		const d = new Date();
		d.setDate(d.getDate() + 7);
		return d.toISOString().slice(0, 10);
	});
	const [openSlots, setOpenSlots] = useState<string[]>([]);
	const [slotsError, setSlotsError] = useState<string | null>(null);
	const [loadingSlots, setLoadingSlots] = useState(false);

	const availabilityQuery = useAvailability(selectedDoctorId);
	const availability = (availabilityQuery.data?.data ?? []) as Availability[];

	// Add availability state
	const [availDayOfWeek, setAvailDayOfWeek] = useState<number | ''>('');
	const [availStart, setAvailStart] = useState<string>('09:00');
	const [availEnd, setAvailEnd] = useState<string>('17:00');
	const [availSlot, setAvailSlot] = useState<string>('30');
	const [availError, setAvailError] = useState<string | null>(null);
	const [showSuggestions, setShowSuggestions] = useState<boolean>(false);

	const canManage = role === 'ADMIN' || role === 'DOCTOR';

	const createAvailMutation = useMutation({
		mutationFn: async (payload: { doctorId: number; dayOfWeek: number; startTime: string; endTime: string; slotMinutes: number }) => {
			const res = await apiClient.post(`/doctors/${payload.doctorId}/availability`, {
				dayOfWeek: payload.dayOfWeek,
				startTime: payload.startTime,
				endTime: payload.endTime,
				slotMinutes: payload.slotMinutes,
			});
			return res.data as Availability;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['doctorAvailability', selectedDoctorId] });
			setAvailError(null);
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to add availability';
			setAvailError(msg);
		},
	});

	const deleteAvailMutation = useMutation({
		mutationFn: async (payload: { doctorId: number; availId: number }) => {
			await apiClient.delete(`/doctors/${payload.doctorId}/availability/${payload.availId}`);
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['doctorAvailability', selectedDoctorId] });
		},
	});

	const updateAvailMutation = useMutation({
		mutationFn: async (payload: { doctorId: number; availId: number; startTime?: string; endTime?: string; slotMinutes?: number }) => {
			const res = await apiClient.patch(`/doctors/${payload.doctorId}/availability/${payload.availId}`, {
				...(payload.startTime ? { startTime: payload.startTime } : {}),
				...(payload.endTime ? { endTime: payload.endTime } : {}),
				...(payload.slotMinutes ? { slotMinutes: payload.slotMinutes } : {}),
			});
			return res.data as Availability;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['doctorAvailability', selectedDoctorId] });
		},
	});

	async function loadOpenSlots() {
		if (!selectedDoctorId) return;
		setLoadingSlots(true);
		setSlotsError(null);
		try {
			const res = await apiClient.get(`/doctors/${selectedDoctorId}/openslots?from=${from}&to=${to}`);
			setOpenSlots((res.data?.data as string[]) ?? []);
		} catch (err: any) {
			const msg = err?.response?.data?.error || 'Failed to load open slots';
			setSlotsError(msg);
		} finally {
			setLoadingSlots(false);
		}
	}

	const canSubmitAvail = useMemo(() => {
		if (!canManage) return false;
		if (!selectedDoctorId) return false;
		if (availDayOfWeek === '') return false;
		if (!availStart || !availEnd) return false;
		if (!availSlot || Number.isNaN(Number(availSlot))) return false;
		return true;
	}, [canManage, selectedDoctorId, availDayOfWeek, availStart, availEnd, availSlot]);

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Doctors & Availability</h2>

			<div style={{ marginBottom: 16 }}>
				<div style={{ display: 'grid', gap: 10 }}>
					<div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
						<div style={{ position: 'relative' }}>
							<input
								type="text"
								placeholder="Search name/department/specialty"
								value={q}
								onChange={(e) => {
									setQ(e.target.value);
									setShowSuggestions(true);
								}}
								onFocus={() => setShowSuggestions(true)}
								onBlur={() => {
									// Delay to allow onMouseDown on suggestion to fire
									setTimeout(() => setShowSuggestions(false), 120);
								}}
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd', minWidth: 260 }}
							/>
							{/* live suggestions */}
							{showSuggestions && q.trim().length > 0 && (
								<div
									style={{
										position: 'absolute',
										top: '100%',
										left: 0,
										right: 0,
										background: '#fff',
										border: '1px solid #e5e7eb',
										borderTop: 'none',
										borderBottomLeftRadius: 8,
										borderBottomRightRadius: 8,
										zIndex: 20,
										maxHeight: 240,
										overflowY: 'auto',
									}}
								>
									{(doctors ?? []).length === 0 && !loadingDoctors ? (
										<div style={{ padding: 8, color: '#6b7280', fontSize: 13 }}>No matches</div>
									) : (
										(doctors ?? []).slice(0, 10).map((d) => (
											<div
												key={d.id}
												onMouseDown={(e) => {
													e.preventDefault();
													setSelectedDoctorId(d.id);
													setQ(d.name);
													setShowSuggestions(false);
												}}
												style={{
													padding: 8,
													cursor: 'pointer',
													borderTop: '1px solid #f3f4f6',
												}}
											>
												<div style={{ fontWeight: 600 }}>{d.name}</div>
												<div style={{ fontSize: 12, color: '#6b7280' }}>
													{d.department} · {d.specialty}
												</div>
											</div>
										))
									)}
									{loadingDoctors && <div style={{ padding: 8, fontSize: 13 }}>Loading…</div>}
								</div>
							)}
						</div>
						<div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
							<span style={{ fontSize: 12, color: '#555' }}>Sort by</span>
							<select
								value={sortBy}
								onChange={(e) => setSortBy(e.target.value as DoctorSortBy)}
								style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #ddd' }}
							>
								<option value="id">ID</option>
								<option value="name">Name</option>
								<option value="department">Department</option>
								<option value="specialty">Specialty</option>
							</select>
							<button
								onClick={() => setSortOrder((p) => (p === 'asc' ? 'desc' : 'asc'))}
								style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #ddd', background: '#fff', cursor: 'pointer' }}
								aria-label="Toggle sort order"
								title="Toggle sort order"
							>
								{sortOrder === 'asc' ? '▲' : '▼'}
							</button>
							{doctorsError && <div style={{ color: '#b91c1c', fontSize: 12 }}>Failed to load doctors</div>}
							{loadingDoctors && <div style={{ fontSize: 12, color: '#6b7280' }}>Refreshing…</div>}
						</div>
					</div>
					<label style={{ display: 'grid', gap: 6 }}>
						<span style={{ fontSize: 12 }}>Select doctor</span>
						<select
							value={selectedDoctorId}
							onChange={(e) => setSelectedDoctorId(e.target.value ? Number(e.target.value) : '')}
							style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd', maxWidth: 360 }}
						>
							<option value="">—</option>
							{doctors.map((d) => (
								<option key={d.id} value={d.id}>
									#{d.id} · {d.name} ({d.specialty})
								</option>
							))}
						</select>
					</label>
				</div>
			</div>

			{selectedDoctorId ? (
				<div style={{ display: 'grid', gap: 16 }}>
					<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12 }}>
						<h3 style={{ marginTop: 0, fontSize: 18 }}>Availability</h3>
						{availabilityQuery.isLoading ? (
							<div>Loading availability…</div>
						) : availabilityQuery.isError ? (
							<div style={{ color: '#b91c1c' }}>Failed to load availability</div>
						) : (
							<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
								<table style={{ width: '100%', borderCollapse: 'collapse' }}>
									<thead>
										<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
											<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
											<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Day</th>
											<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Start</th>
											<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>End</th>
											<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Slot (min)</th>
											<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Actions</th>
										</tr>
									</thead>
									<tbody>
										{availability.map((a) => (
											<tr key={a.id}>
												<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.id}</td>
												<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.dayOfWeek}</td>
												<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.startTime}</td>
												<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.endTime}</td>
												<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.slotMinutes}</td>
												<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6', display: 'flex', gap: 8 }}>
													<button
														onClick={() => {
															const ns = prompt('New start time (HH:MM)', a.startTime) || undefined;
															const ne = prompt('New end time (HH:MM)', a.endTime) || undefined;
															const sm = prompt('New slot minutes', String(a.slotMinutes));
															const nsm = sm ? Number(sm) : undefined;
															updateAvailMutation.mutate({
																doctorId: selectedDoctorId,
																availId: a.id,
																startTime: ns,
																endTime: ne,
																slotMinutes: nsm,
															});
														}}
														style={{
															padding: '6px 8px',
															borderRadius: 6,
															border: '1px solid #0ea5e9',
															background: '#0ea5e9',
															color: '#fff',
															cursor: 'pointer',
														}}
													>
														Edit
													</button>
													<button
														onClick={() => {
															if (confirm('Delete this availability row?')) {
																deleteAvailMutation.mutate({ doctorId: selectedDoctorId, availId: a.id });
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
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}

						{canManage && (
							<div style={{ marginTop: 12 }}>
								<h4 style={{ marginTop: 0 }}>Add availability</h4>
								<div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', maxWidth: 720 }}>
									<label style={{ display: 'grid', gap: 6 }}>
										<span style={{ fontSize: 12 }}>Day of week (0=Sun..6=Sat)</span>
										<input
											placeholder="0-6"
											value={availDayOfWeek}
											onChange={(e) => setAvailDayOfWeek(e.target.value ? Number(e.target.value) : '')}
											style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
										/>
									</label>
									<label style={{ display: 'grid', gap: 6 }}>
										<span style={{ fontSize: 12 }}>Start (HH:MM)</span>
										<input
											placeholder="09:00"
											value={availStart}
											onChange={(e) => setAvailStart(e.target.value)}
											style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
										/>
									</label>
									<label style={{ display: 'grid', gap: 6 }}>
										<span style={{ fontSize: 12 }}>End (HH:MM)</span>
										<input
											placeholder="17:00"
											value={availEnd}
											onChange={(e) => setAvailEnd(e.target.value)}
											style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
										/>
									</label>
									<label style={{ display: 'grid', gap: 6 }}>
										<span style={{ fontSize: 12 }}>Slot minutes</span>
										<input
											placeholder="30"
											value={availSlot}
											onChange={(e) => setAvailSlot(e.target.value)}
											style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
										/>
									</label>
								</div>
								<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
									<button
										onClick={() => {
											setAvailError(null);
											if (!canSubmitAvail) return;
											createAvailMutation.mutate({
												doctorId: selectedDoctorId as number,
												dayOfWeek: availDayOfWeek as number,
												startTime: availStart,
												endTime: availEnd,
												slotMinutes: Number(availSlot),
											});
										}}
										disabled={!canSubmitAvail || createAvailMutation.isPending}
										style={{
											padding: '8px 12px',
											borderRadius: 8,
											border: '1px solid #10b981',
											background: '#10b981',
											color: '#fff',
											cursor: 'pointer',
										}}
									>
										{createAvailMutation.isPending ? 'Adding…' : 'Add'}
									</button>
									{availError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{availError}</div>}
								</div>
							</div>
						)}
					</div>

					<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12 }}>
						<h3 style={{ marginTop: 0, fontSize: 18 }}>Fetch open slots</h3>
						<div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', maxWidth: 480 }}>
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>From</span>
								<input
									type="date"
									value={from}
									onChange={(e) => setFrom(e.target.value)}
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>To</span>
								<input
									type="date"
									value={to}
									onChange={(e) => setTo(e.target.value)}
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
								/>
							</label>
						</div>
						<div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
							<button
								onClick={loadOpenSlots}
								disabled={loadingSlots}
								style={{
									padding: '8px 12px',
									borderRadius: 8,
									border: '1px solid #3b82f6',
									background: '#3b82f6',
									color: '#fff',
									cursor: 'pointer',
								}}
							>
								{loadingSlots ? 'Loading…' : 'Load open slots'}
							</button>
							{slotsError && <div style={{ color: '#b91c1c' }}>{slotsError}</div>}
						</div>
						{openSlots.length > 0 && (
							<div style={{ marginTop: 12 }}>
								<div style={{ fontWeight: 600, marginBottom: 8 }}>Available start times</div>
								<ul style={{ margin: 0, paddingLeft: 18 }}>
									{openSlots.map((iso) => (
										<li key={iso} style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
											{new Date(iso).toLocaleString()}
										</li>
									))}
								</ul>
							</div>
						)}
					</div>
				</div>
			) : (
				<div style={{ color: '#6b7280' }}>Select a doctor to manage availability or fetch open slots.</div>
			)}
		</div>
	);
}

