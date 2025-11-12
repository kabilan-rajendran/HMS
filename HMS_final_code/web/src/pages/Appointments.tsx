import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Doctor = { id: number; name: string; department: string; specialty: string };
type Appointment = {
	id: number;
	patientId: number;
	doctorId: number;
	startDateTime: string;
	endDateTime: string;
	status: 'BOOKED' | 'CANCELLED' | 'COMPLETED';
	notes: string | null;
	patient?: { id: number; name: string };
	doctor?: { id: number; name: string; specialty?: string };
};
type ListResponse<T> = { data: T[]; meta: { total: number; limit: number; offset: number } };

function useDoctors() {
	return useQuery({
		queryKey: ['doctors'],
		queryFn: async (): Promise<ListResponse<Doctor>> => {
			const res = await apiClient.get('/doctors');
			return res.data as ListResponse<Doctor>;
		},
		staleTime: 5 * 60 * 1000,
	});
}

function useAppointments(params?: { from?: string; to?: string }) {
	return useQuery({
		queryKey: ['appointments', params?.from ?? '', params?.to ?? ''],
		queryFn: async (): Promise<ListResponse<Appointment>> => {
			const res = await apiClient.get('/appointments', {
				params: {
					...(params?.from ? { from: params.from } : {}),
					...(params?.to ? { to: params.to } : {}),
				},
			});
			return res.data as ListResponse<Appointment>;
		},
		refetchOnWindowFocus: true,
		refetchInterval: 10000,
	});
}

export function AppointmentsPage() {
	const { user } = useAuth();
	const role = user?.role;
	const queryClient = useQueryClient();

	const canBook = role === 'ADMIN' || role === 'PATIENT';
	const canCancel = role === 'ADMIN' || role === 'PATIENT' || role === 'DOCTOR';

	// Booking form state
	const { data: doctorsData } = useDoctors();
	const doctors = doctorsData?.data ?? [];
	const [doctorId, setDoctorId] = useState<number | ''>('');
	const [from, setFrom] = useState<string>(() => new Date().toISOString().slice(0, 10));
	const [to, setTo] = useState<string>(() => {
		const d = new Date();
		d.setDate(d.getDate() + 7);
		return d.toISOString().slice(0, 10);
	});
	const [openSlots, setOpenSlots] = useState<string[]>([]);
	const [loadingSlots, setLoadingSlots] = useState(false);
	const [slotsError, setSlotsError] = useState<string | null>(null);

	const [patientIdForBooking, setPatientIdForBooking] = useState<string>('');
	const [notes, setNotes] = useState<string>('');
	const [bookError, setBookError] = useState<string | null>(null);

	// Doctor filters for upcoming appointments
	const [docFromDate, setDocFromDate] = useState<string>(''); // YYYY-MM-DD
	const [docToDate, setDocToDate] = useState<string>('');     // YYYY-MM-DD

	useEffect(() => {
		setOpenSlots([]);
		setSlotsError(null);
	}, [doctorId, from, to]);

	async function loadSlots() {
		if (!doctorId || !from || !to) return;
		setLoadingSlots(true);
		setSlotsError(null);
		try {
			const res = await apiClient.get(`/doctors/${doctorId}/openslots?from=${from}&to=${to}`);
			setOpenSlots((res.data?.data as string[]) ?? []);
		} catch (err: any) {
			const msg = err?.response?.data?.error || 'Failed to load open slots';
			setSlotsError(msg);
		} finally {
			setLoadingSlots(false);
		}
	}

	// For doctors: appointments with optional date range (dynamic, auto-refresh)
	function toStartOfDayIso(d: string) {
		try {
			const dt = new Date(`${d}T00:00:00`);
			return dt.toISOString();
		} catch {
			return undefined;
		}
	}
	function toEndOfDayIso(d: string) {
		try {
			const dt = new Date(`${d}T23:59:59.999`);
			return dt.toISOString();
		} catch {
			return undefined;
		}
	}
	const doctorParams =
		role === 'DOCTOR'
			? {
					...(docFromDate ? { from: toStartOfDayIso(docFromDate) } : {}),
					...(docToDate ? { to: toEndOfDayIso(docToDate) } : {}),
			  }
			: undefined;
	const appointmentsQuery = useAppointments(doctorParams);

	const bookMutation = useMutation({
		mutationFn: async (payload: { patientId: number; doctorId: number; startDateTime: string; notes?: string }) => {
			const res = await apiClient.post('/appointments', payload);
			return res.data as Appointment;
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: ['appointments'] }),
			]);
		},
		onError: (err: any) => {
			const msg =
				err?.response?.data?.error ||
				err?.response?.data?.message ||
				'Failed to book appointment';
			setBookError(msg);
		},
	});

	const cancelMutation = useMutation({
		mutationFn: async (id: number) => {
			const res = await apiClient.patch(`/appointments/${id}`, { status: 'CANCELLED' });
			return res.data as Appointment;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['appointments'] });
		},
	});

	// Removed: complete and reschedule mutations/actions

	// Removed in UI: direct send reminder from appointments list

	const canSubmitBooking = useMemo(() => {
		if (!canBook) return false;
		if (!doctorId) return false;
		return true;
	}, [canBook, doctorId]);

	async function book(slotIso: string) {
		setBookError(null);
		if (!canSubmitBooking) return;
		const pid = role === 'PATIENT' ? Number((user as any)?.patientId) : Number(patientIdForBooking);
		if (!pid || Number.isNaN(pid)) {
			setBookError('Please provide a valid patient ID.');
			return;
		}
		bookMutation.mutate({
			patientId: pid,
			doctorId: doctorId as number,
			startDateTime: slotIso,
			notes: notes.trim().length > 0 ? notes.trim() : undefined,
		});
	}

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Appointments</h2>

			{canBook ? (
				<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16 }}>
					<h3 style={{ marginTop: 0, fontSize: 18 }}>Book an appointment</h3>
					<div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
						<label style={{ display: 'grid', gap: 6 }}>
							<span style={{ fontSize: 12 }}>Doctor</span>
							<select
								value={doctorId}
								onChange={(e) => setDoctorId(e.target.value ? Number(e.target.value) : '')}
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
							>
								<option value="">Select a doctor…</option>
								{doctors.map((d) => (
									<option key={d.id} value={d.id}>
										#{d.id} · {d.name} ({d.specialty})
									</option>
								))}
							</select>
						</label>
						{role === 'PATIENT' ? null : (
							<label style={{ display: 'grid', gap: 6 }}>
								<span style={{ fontSize: 12 }}>Patient ID</span>
								<input
									value={patientIdForBooking}
									onChange={(e) => setPatientIdForBooking(e.target.value)}
									placeholder="Enter patient id"
									style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
									required
								/>
							</label>
						)}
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
					<label style={{ display: 'grid', gap: 6, marginTop: 10 }}>
						<span style={{ fontSize: 12 }}>Notes (optional)</span>
						<input
							value={notes}
							onChange={(e) => setNotes(e.target.value)}
							placeholder="Optional notes for the appointment"
							style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
						/>
					</label>
					<div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
						<button
							onClick={loadSlots}
							disabled={!doctorId || loadingSlots}
							style={{
								padding: '8px 12px',
								borderRadius: 8,
								border: '1px solid #3b82f6',
								background: '#3b82f6',
								color: '#fff',
								cursor: 'pointer',
							}}
						>
							{loadingSlots ? 'Loading slots…' : 'Load open slots'}
						</button>
						{bookError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{bookError}</div>}
					</div>
					{slotsError && <div style={{ color: '#b91c1c', marginTop: 8 }}>{slotsError}</div>}
					{openSlots.length > 0 && (
						<div style={{ marginTop: 12 }}>
							<div style={{ fontWeight: 600, marginBottom: 8 }}>Available start times</div>
							<div style={{ display: 'grid', gap: 8 }}>
								{openSlots.map((iso) => (
									<div
										key={iso}
										style={{
											display: 'flex',
											alignItems: 'center',
											justifyContent: 'space-between',
											border: '1px solid #eee',
											borderRadius: 8,
											padding: 10,
										}}
									>
										<div style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
											{new Date(iso).toLocaleString()}
										</div>
										<button
											onClick={() => book(iso)}
											disabled={bookMutation.isPending}
											style={{
												padding: '6px 10px',
												borderRadius: 6,
												border: '1px solid #10b981',
												background: '#10b981',
												color: '#fff',
												cursor: 'pointer',
											}}
										>
											{bookMutation.isPending ? 'Booking…' : 'Book'}
										</button>
									</div>
								))}
							</div>
						</div>
					)}
				</div>
			) : (
				<div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 16, color: '#6b7280' }}>
					Only ADMIN and PATIENT roles can book appointments.
				</div>
			)}

			<div>
				<h3 style={{ marginTop: 0, fontSize: 18 }}>{role === 'DOCTOR' ? 'Appointments' : 'Your appointments'}</h3>
				{role === 'DOCTOR' && (
					<div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
						<label style={{ display: 'grid', gap: 6 }}>
							<span style={{ fontSize: 12 }}>From (optional)</span>
							<input
								type="date"
								value={docFromDate}
								onChange={(e) => setDocFromDate(e.target.value)}
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
							/>
						</label>
						<label style={{ display: 'grid', gap: 6 }}>
							<span style={{ fontSize: 12 }}>To (optional)</span>
							<input
								type="date"
								value={docToDate}
								onChange={(e) => setDocToDate(e.target.value)}
								style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd' }}
							/>
						</label>
						<button
							onClick={() => appointmentsQuery.refetch()}
							disabled={appointmentsQuery.isFetching}
							style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #3b82f6', background: '#3b82f6', color: '#fff', cursor: 'pointer', height: 40, alignSelf: 'end' }}
						>
							{appointmentsQuery.isFetching ? 'Applying…' : 'Apply'}
						</button>
					</div>
				)}
				{appointmentsQuery.isLoading ? (
					<div>Loading…</div>
				) : appointmentsQuery.isError ? (
					<div style={{ color: '#b91c1c' }}>
						{(appointmentsQuery.error as any)?.response?.data?.error || 'Failed to load appointments'}
					</div>
				) : (
					<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
						<table style={{ width: '100%', borderCollapse: 'collapse' }}>
							<thead>
								<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Patient</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Doctor</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Start</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>End</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Status</th>
									<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Actions</th>
								</tr>
							</thead>
							<tbody>
								{(appointmentsQuery.data?.data ?? []).map((a) => (
									<tr key={a.id}>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.id}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.patient?.name ?? a.patientId}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.doctor?.name ?? a.doctorId}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											{new Date(a.startDateTime).toLocaleString()}
										</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											{new Date(a.endDateTime).toLocaleString()}
										</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{a.status}</td>
										<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
											<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
												{canCancel && a.status === 'BOOKED' && (
													<button
														onClick={() => cancelMutation.mutate(a.id)}
														disabled={cancelMutation.isPending}
														style={{
															padding: '6px 8px',
															borderRadius: 6,
															border: '1px solid #ef4444',
															background: '#ef4444',
															color: '#fff',
															cursor: 'pointer',
														}}
													>
														{cancelMutation.isPending ? 'Cancelling…' : 'Cancel'}
													</button>
												)}
												{/* Complete and Reschedule actions removed */}
												{/* Send reminder action intentionally removed from 'Your appointments' */}
											</div>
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


