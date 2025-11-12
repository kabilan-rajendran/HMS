import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';

export function DashboardPage() {
  const { user } = useAuth();
  const role = user?.role;

  // ADMIN metrics
  const patientsQuery = useQuery({
    queryKey: ['dash-patients-count'],
    enabled: role === 'ADMIN',
    queryFn: async (): Promise<number> => {
      const res = await apiClient.get('/patients', { params: { limit: 1, offset: 0 } });
      return (res.data?.meta?.total as number) ?? 0;
    },
    staleTime: 30_000,
  });
  const doctorsQuery = useQuery({
    queryKey: ['dash-doctors-count'],
    enabled: role === 'ADMIN',
    queryFn: async (): Promise<number> => {
      const res = await apiClient.get('/doctors', { params: { limit: 1, offset: 0 } as any });
      return (res.data?.meta?.total as number) ?? (res.data?.data?.length ?? 0);
    },
    staleTime: 30_000,
  });
  const adminUpcomingApptsQuery = useQuery({
    queryKey: ['dash-admin-upcoming-appts'],
    enabled: role === 'ADMIN',
    queryFn: async (): Promise<number> => {
      const from = new Date().toISOString();
      const to = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
      const res = await apiClient.get('/appointments', { params: { from, to, limit: 1, offset: 0 } });
      return (res.data?.meta?.total as number) ?? 0;
    },
    staleTime: 15_000,
  });
  // (Reverted) Admin upcoming list and recent patients removed

  // PHARMACY metrics
  const inventoryAllQuery = useQuery({
    queryKey: ['dash-inventory-all'],
    enabled: role === 'PHARMACY' || role === 'ADMIN',
    queryFn: async (): Promise<{ total: number; rows: any[] }> => {
      const res = await apiClient.get('/inventory');
      return { total: (res.data?.meta?.total as number) ?? 0, rows: (res.data?.data as any[]) ?? [] };
    },
    staleTime: 30_000,
  });
  const inventoryLowQuery = useQuery({
    queryKey: ['dash-inventory-low'],
    enabled: role === 'PHARMACY' || role === 'ADMIN',
    queryFn: async (): Promise<number> => {
      const res = await apiClient.get('/inventory', { params: { lowOnly: '1' } });
      return (res.data?.meta?.total as number) ?? 0;
    },
    staleTime: 15_000,
  });
  const rxAllForPharmacyQuery = useQuery({
    queryKey: ['dash-pharmacy-prescriptions'],
    enabled: role === 'PHARMACY',
    queryFn: async (): Promise<Array<{ id: number; status: string; createdAt: string }>> => {
      const res = await apiClient.get('/prescriptions', { params: { limit: 200, offset: 0 } });
      return (res.data?.data as any[]) ?? [];
    },
    staleTime: 5_000,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
  });
  const rxStats = useMemo(() => {
    if (!rxAllForPharmacyQuery.data) return { pending: 0, fulfilled7d: 0 };
    const now = Date.now();
    const weekAgo = now - 7 * 24 * 3600 * 1000;
    let pending = 0;
    let fulfilled7d = 0;
    for (const r of rxAllForPharmacyQuery.data) {
      if (r.status === 'SENT') pending += 1;
      if (r.status === 'FULFILLED') {
        const t = new Date(r.createdAt).getTime();
        if (Number.isFinite(t) && t >= weekAgo) fulfilled7d += 1;
      }
    }
    return { pending, fulfilled7d };
  }, [rxAllForPharmacyQuery.data]);
  const expiringSoonCount = useMemo(() => {
    if (!inventoryAllQuery.data) return 0;
    const now = Date.now();
    const in30 = now + 30 * 24 * 3600 * 1000;
    return inventoryAllQuery.data.rows.filter((r) => {
      const t = new Date(r.expiry).getTime();
      return Number.isFinite(t) && t <= in30;
    }).length;
  }, [inventoryAllQuery.data]);

  // BILLING metrics
  const invoicesQuery = useQuery({
    queryKey: ['dash-invoices-all'],
    enabled: role === 'BILLING' || role === 'ADMIN',
    queryFn: async (): Promise<any[]> => {
      const res = await apiClient.get('/invoices', { params: { limit: 200, offset: 0 } });
      return (res.data?.data as any[]) ?? [];
    },
    staleTime: 5_000,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
  });
  const outstanding = useMemo(() => {
    if (!invoicesQuery.data) return { count: 0, total: 0 };
    const pending = invoicesQuery.data.filter((i: any) => i.status !== 'PAID' && i.status !== 'VOID');
    const sum = pending.reduce((acc: number, i: any) => {
      const n = typeof i.total === 'number' ? i.total : parseFloat(String(i.total ?? '0'));
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0);
    return { count: pending.length, total: sum };
  }, [invoicesQuery.data]);
  const totalsExceptPaid = useMemo(() => {
    if (!invoicesQuery.data) return 0;
    return invoicesQuery.data
      .filter((i: any) => i.status !== 'PAID')
      .reduce((acc: number, i: any) => {
        const n = typeof i.total === 'number' ? i.total : parseFloat(String(i.total ?? '0'));
        return acc + (Number.isFinite(n) ? n : 0);
      }, 0);
  }, [invoicesQuery.data]);
  // (Reverted) paidLast7dTotal removed
  const billingStats = useMemo(() => {
    if (!invoicesQuery.data) {
      return { uniquePatients: 0, paid7dTotal: 0, draftCount: 0, sentCount: 0, paidCount: 0, voidCount: 0 };
    }
    const set = new Set<number>();
    let paid7dTotal = 0;
    let draft = 0, sent = 0, paid = 0, _void = 0;
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    for (const inv of invoicesQuery.data as any[]) {
      if (typeof inv.patientId === 'number') set.add(inv.patientId);
      switch (inv.status) {
        case 'DRAFT': draft++; break;
        case 'SENT': sent++; break;
        case 'PAID': paid++; break;
        case 'VOID': _void++; break;
      }
      if (inv.status === 'PAID') {
        const t = new Date(inv.createdAt).getTime();
        const n = typeof inv.total === 'number' ? inv.total : parseFloat(String(inv.total ?? '0'));
        if (Number.isFinite(t) && t >= weekAgo && Number.isFinite(n)) paid7dTotal += n;
      }
    }
    return { uniquePatients: set.size, paid7dTotal, draftCount: draft, sentCount: sent, paidCount: paid, voidCount: _void };
  }, [invoicesQuery.data]);

  // PATIENT personal dashboard
  const upcomingApptsQuery = useQuery({
    queryKey: ['dash-patient-upcoming-appts'],
    enabled: role === 'PATIENT',
    queryFn: async (): Promise<{ data: Array<{ id: number; doctorId: number; startDateTime: string; endDateTime: string; status: string; doctor?: { id: number; name: string; specialty?: string } }> }> => {
      const from = new Date().toISOString();
      const res = await apiClient.get('/appointments', { params: { from, limit: 10, offset: 0 } });
      return res.data as any;
    },
    staleTime: 15_000,
  });
  const encountersSelfQuery = useQuery({
    queryKey: ['dash-patient-encounters'],
    enabled: role === 'PATIENT',
    queryFn: async (): Promise<{ data: Array<{ id: number; date: string; notes: string; doctorId: number; doctor?: { id: number; name: string; specialty?: string } }> }> => {
      const res = await apiClient.get('/encounters');
      return {
        data:
          (res.data?.data as any[])?.map((e) => ({
            id: e.id,
            date: e.date,
            notes: e.notes,
            doctorId: e.doctorId,
            doctor: e.doctor ? { id: e.doctor.id, name: e.doctor.name, specialty: e.doctor.specialty } : undefined,
          })) ?? [],
      };
    },
    staleTime: 30_000,
  });
  const prescriptionsSelfQuery = useQuery({
    queryKey: ['dash-patient-rx'],
    enabled: role === 'PATIENT',
    queryFn: async (): Promise<{ data: Array<{ id: number; doctorId: number; itemsJson: string; status: string; createdAt: string; doctor?: { id: number; name: string } }> }> => {
      const res = await apiClient.get('/prescriptions', { params: { limit: 50, offset: 0 } });
      return res.data as any;
    },
    staleTime: 30_000,
  });
  const doctorsListQuery = useQuery({
    queryKey: ['dash-doctors-list'],
    enabled: role === 'PATIENT',
    queryFn: async (): Promise<Array<{ id: number; name: string; department: string; specialty: string }>> => {
      const res = await apiClient.get('/doctors', { params: { limit: 500, offset: 0 } as any });
      return (res.data?.data as any[]) ?? [];
    },
    staleTime: 5 * 60_000,
  });
  const myDoctorNames = useMemo(() => {
    if (role !== 'PATIENT') return [];
    const byId = new Map<number, { id: number; name: string; department?: string; specialty?: string }>();
    const missing = new Set<number>();
    // From appointments (prefer embedded doctor object)
    for (const a of (upcomingApptsQuery.data?.data ?? [])) {
      if (a.doctor && a.doctor.id) {
        byId.set(a.doctor.id, { id: a.doctor.id, name: a.doctor.name, specialty: a.doctor.specialty });
      } else {
        missing.add(a.doctorId);
      }
    }
    // From prescriptions (prefer embedded doctor object)
    for (const p of (prescriptionsSelfQuery.data?.data ?? [])) {
      if ((p as any).doctor && (p as any).doctor.id) {
        const d = (p as any).doctor;
        byId.set(d.id, { id: d.id, name: d.name });
      } else {
        missing.add(p.doctorId);
      }
    }
    // From encounters (prefer embedded doctor object)
    for (const e of (encountersSelfQuery.data?.data ?? [])) {
      if (e.doctor && e.doctor.id) {
        byId.set(e.doctor.id, { id: e.doctor.id, name: e.doctor.name, specialty: e.doctor.specialty });
      } else {
        missing.add(e.doctorId);
      }
    }
    // Fill any remaining from /doctors list
    if (missing.size > 0 && (doctorsListQuery.data ?? []).length > 0) {
      const dict = new Map((doctorsListQuery.data ?? []).map((d) => [d.id, d]));
      for (const id of missing) {
        const d = dict.get(id);
        if (d) byId.set(id, { id: d.id, name: d.name, department: d.department, specialty: d.specialty });
      }
    }
    return Array.from(byId.values()).slice(0, 8);
  }, [role, upcomingApptsQuery.data, prescriptionsSelfQuery.data, encountersSelfQuery.data, doctorsListQuery.data]);
  function parseRxItems(itemsJson: string): Array<{ label: string }> {
    try {
      const arr = JSON.parse(itemsJson);
      if (!Array.isArray(arr)) return [];
      return arr.map((it) => {
        const drugName = String(it.drugName ?? '');
        const sig = String(it.sig ?? it.directions ?? '');
        const strength = it.strength ? ` ${String(it.strength)}` : '';
        const qty = it.qty ? ` · qty ${it.qty}` : '';
        return { label: `${drugName}${strength}${sig ? ` — ${sig}` : ''}${qty}`.trim() };
      }).filter((x) => x.label.length > 0);
    } catch {
      return [];
    }
  }

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>Dashboard</h2>

      {role === 'ADMIN' && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', marginTop: 8 }}>
          <Card title="Patients" value={patientsQuery.isLoading ? '—' : String(patientsQuery.data ?? 0)} />
          <Card title="Doctors" value={doctorsQuery.isLoading ? '—' : String(doctorsQuery.data ?? 0)} />
          <Card title="Appointments (7d)" value={adminUpcomingApptsQuery.isLoading ? '—' : String(adminUpcomingApptsQuery.data ?? 0)} />
          <Card title="Low stock (inventory)" value={inventoryLowQuery.isLoading ? '—' : String(inventoryLowQuery.data ?? 0)} color="#ef4444" />
          <Card title="Expiring ≤ 30 days" value={inventoryAllQuery.isLoading ? '—' : String(expiringSoonCount)} color="#f59e0b" />
        </div>
      )}

      {role === 'PHARMACY' && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', marginTop: 8 }}>
          <Card title="Inventory items" value={inventoryAllQuery.isLoading ? '—' : String(inventoryAllQuery.data?.total ?? 0)} />
          <Card title="Low stock" value={inventoryLowQuery.isLoading ? '—' : String(inventoryLowQuery.data ?? 0)} color="#ef4444" />
          <Card title="Expiring ≤ 30 days" value={inventoryAllQuery.isLoading ? '—' : String(expiringSoonCount)} color="#f59e0b" />
          <Card title="Pending prescriptions" value={rxAllForPharmacyQuery.isLoading ? '—' : String(rxStats.pending)} />
          <Card title="Fulfilled (last 7d)" value={rxAllForPharmacyQuery.isLoading ? '—' : String(rxStats.fulfilled7d)} />
        </div>
      )}

      {/* Billing dashboard removed per request */}

      {role === 'PATIENT' && (
        <div style={{ display: 'grid', gap: 16, marginTop: 8 }}>
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12 }}>
            <h3 style={{ marginTop: 0, fontSize: 18 }}>My doctors</h3>
            {doctorsListQuery.isLoading ? (
              <div>Loading…</div>
            ) : myDoctorNames.length === 0 ? (
              <div style={{ color: '#6b7280' }}>No doctors yet.</div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {myDoctorNames.map((d) => (
                  <span key={d.id} style={{ border: '1px solid #ddd', borderRadius: 999, padding: '6px 10px', fontSize: 13, background: '#f9fafb' }}>
                    {d.name} · {d.specialty}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12 }}>
            <h3 style={{ marginTop: 0, fontSize: 18 }}>Upcoming appointments</h3>
            {upcomingApptsQuery.isLoading ? (
              <div>Loading…</div>
            ) : (upcomingApptsQuery.data?.data ?? []).length === 0 ? (
              <div style={{ color: '#6b7280' }}>No upcoming appointments.</div>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {(upcomingApptsQuery.data?.data ?? []).map((a) => {
                  const d = (doctorsListQuery.data ?? []).find((x) => x.id === a.doctorId);
                  return (
                    <li key={a.id}>
                      {new Date(a.startDateTime).toLocaleString()} — {d ? `${d.name} (${d.specialty})` : `Doctor #${a.doctorId}`}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12 }}>
            <h3 style={{ marginTop: 0, fontSize: 18 }}>Undergoing treatment</h3>
            {encountersSelfQuery.isLoading ? (
              <div>Loading…</div>
            ) : (encountersSelfQuery.data?.data ?? []).length === 0 ? (
              <div style={{ color: '#6b7280' }}>No treatment records yet.</div>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {(encountersSelfQuery.data?.data ?? []).slice(0, 5).map((e) => (
                  <li key={e.id}>
                    {new Date(e.date).toLocaleDateString()} — {e.notes}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12 }}>
            <h3 style={{ marginTop: 0, fontSize: 18 }}>My medicines</h3>
            {prescriptionsSelfQuery.isLoading ? (
              <div>Loading…</div>
            ) : (prescriptionsSelfQuery.data?.data ?? []).length === 0 ? (
              <div style={{ color: '#6b7280' }}>No prescriptions yet.</div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {(prescriptionsSelfQuery.data?.data ?? []).slice(0, 5).map((rx) => {
                  const items = parseRxItems(rx.itemsJson);
                  return (
                    <div key={rx.id} style={{ border: '1px solid #eee', borderRadius: 8, padding: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <div style={{ fontWeight: 600 }}>Prescription #{rx.id}</div>
                        <div style={{ fontSize: 12, color: '#6b7280' }}>{rx.status}</div>
                      </div>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {items.map((it, i) => (
                          <li key={i}>{it.label}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ title, value, color }: { title: string; value: string; color?: string }) {
  return (
    <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, background: '#fff' }}>
      <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 6 }}>{title}</div>
      <div style={{ fontWeight: 700, fontSize: 24, color: color ?? '#111827' }}>{value}</div>
    </div>
  );
}





