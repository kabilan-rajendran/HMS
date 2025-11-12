import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Encounter = {
	id: number;
	patientId: number;
	doctorId: number;
	date: string;
	vitalsJson: string | null;
	notes: string;
	staffOnly: boolean;
	filePath: string | null;
};

type ListResponse<T> = { data: T[] };

function usePatientEncountersForSelf(enabled: boolean) {
	return useQuery({
		queryKey: ['encounters', 'self'],
		enabled,
		queryFn: async (): Promise<ListResponse<Encounter>> => {
			const res = await apiClient.get('/encounters');
			return res.data as ListResponse<Encounter>;
		},
	});
}

function useEncountersForPatient(patientId: number | null) {
	return useQuery({
		queryKey: ['encounters', patientId],
		enabled: Boolean(patientId),
		queryFn: async (): Promise<ListResponse<Encounter>> => {
			const res = await apiClient.get('/encounters', { params: { patientId } });
			return res.data as ListResponse<Encounter>;
		},
	});
}

export function RecordsPage() {
	const { user } = useAuth();
	const role = user?.role;
	const queryClient = useQueryClient();

	const isPatient = role === 'PATIENT';
	const isDoctorOrAdmin = role === 'DOCTOR' || role === 'ADMIN';

	const [patientIdInput, setPatientIdInput] = useState<string>('');
	const [doctorIdInput, setDoctorIdInput] = useState<string>('');
	const [dateInput, setDateInput] = useState<string>(() => new Date().toISOString().slice(0, 10));
	const [vitalsInput, setVitalsInput] = useState<string>('{"bp":"120/80","hr":70}');
	const [notesInput, setNotesInput] = useState<string>('Visit notes');
	const [staffOnly, setStaffOnly] = useState<boolean>(false);
	const [file, setFile] = useState<File | null>(null);
	const [createError, setCreateError] = useState<string | null>(null);

	const patientIdForQuery = useMemo(() => {
		const n = Number(patientIdInput);
		return Number.isNaN(n) || n <= 0 ? null : n;
	}, [patientIdInput]);

	const selfEncountersQuery = usePatientEncountersForSelf(isPatient);
	const encountersForPatientQuery = useEncountersForPatient(isDoctorOrAdmin ? patientIdForQuery : null);

	const createEncounterMutation = useMutation({
		mutationFn: async (payload: {
			patientId: number;
			doctorId: number;
			date: string;
			vitalsJson?: string;
			notes: string;
			staffOnly: boolean;
			file?: File | null;
		}) => {
			const form = new FormData();
			form.append('patientId', String(payload.patientId));
			form.append('doctorId', String(payload.doctorId));
			form.append('date', payload.date);
			form.append('notes', payload.notes);
			form.append('staffOnly', String(payload.staffOnly));
			if (payload.vitalsJson) form.append('vitalsJson', payload.vitalsJson);
			if (payload.file) form.append('file', payload.file);
			const res = await apiClient.post('/encounters', form, {
				headers: { 'Content-Type': 'multipart/form-data' },
			});
			return res.data as Encounter;
		},
		onSuccess: async () => {
			setCreateError(null);
			if (isDoctorOrAdmin && patientIdForQuery) {
				await queryClient.invalidateQueries({ queryKey: ['encounters', patientIdForQuery] });
			} else if (isPatient) {
				await queryClient.invalidateQueries({ queryKey: ['encounters', 'self'] });
			}
			setNotesInput('Visit notes');
			setVitalsInput('{"bp":"120/80","hr":70}');
			setStaffOnly(false);
			setFile(null);
		},
		onError: (err: any) => {
			const msg = err?.response?.data?.error || 'Failed to create encounter';
			setCreateError(msg);
		},
	});

	return (
		<div>
			<h2 style={{ marginTop: 0 }}>Medical Records (Encounters)</h2>
		</div>
	);
}

function EncounterTable(props: { rows: Encounter[] }) {
	const { rows } = props;
	return (
		<div style={{ overflowX: 'auto', border: '1px solid #eee', borderRadius: 8 }}>
			<table style={{ width: '100%', borderCollapse: 'collapse' }}>
				<thead>
					<tr style={{ background: '#f9fafb', textAlign: 'left' }}>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>ID</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Patient</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Doctor</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Date</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Vitals</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Notes</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>Staff Only</th>
						<th style={{ padding: 8, borderBottom: '1px solid #eee' }}>File</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((r) => (
						<tr key={r.id}>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{r.id}</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{r.patientId}</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{r.doctorId}</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{new Date(r.date).toLocaleDateString()}</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
								{r.vitalsJson || '—'}
							</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{r.notes}</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>{r.staffOnly ? 'Yes' : 'No'}</td>
							<td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
								{r.filePath ? (
									<a href={`/uploads/${r.filePath}`} target="_blank" rel="noreferrer">
										View
									</a>
								) : (
									'—'
								)}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

