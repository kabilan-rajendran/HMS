import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';

const router = Router();

// Schemas
const idParamSchema = z.object({
	id: z.coerce.number().int().positive(),
});

const prescriptionItemSchema = z.object({
	drugName: z.string().trim().min(1),
	sig: z.string().trim().min(1),
	qty: z.coerce.number().int().positive(),
});

const createPrescriptionSchema = z.object({
	patientId: z.coerce.number().int().positive(),
	doctorId: z.coerce.number().int().positive(),
	items: z.array(prescriptionItemSchema).min(1),
});

const listQuerySchema = z.object({
	patientId: z.coerce.number().int().positive().optional(),
	doctorId: z.coerce.number().int().positive().optional(),
	status: z.enum(['DRAFT', 'SIGNED', 'SENT', 'FULFILLED']).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(50),
	offset: z.coerce.number().int().min(0).default(0),
});

async function getSelfPatientId(userId: number): Promise<number | null> {
	const row = await prisma.patient.findFirst({ where: { userId }, select: { id: true } });
	return row?.id ?? null;
}

// POST /prescriptions (DOCTOR)
router.post('/', requireAuth(['DOCTOR']), async (req, res) => {
	const parsed = createPrescriptionSchema.safeParse(req.body);
	if (!parsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
	}
	const { patientId, doctorId, items } = parsed.data;

	try {
		// Ensure references exist
		const [patient, doctor] = await Promise.all([
			prisma.patient.findUnique({ where: { id: patientId }, select: { id: true } }),
			prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true } }),
		]);
		if (!patient || !doctor) {
			return res.status(404).json({ error: 'Patient or Doctor not found' });
		}

		const created = await prisma.prescription.create({
			data: {
				patientId,
				doctorId,
				itemsJson: JSON.stringify(items),
				status: 'DRAFT',
			},
			select: {
				id: true,
				patientId: true,
				doctorId: true,
				itemsJson: true,
				status: true,
				createdAt: true,
			},
		});
		return res.status(201).json(created);
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// PATCH /prescriptions/:id/sign (DOCTOR author)
router.patch('/:id/sign', requireAuth(['DOCTOR']), async (req, res) => {
	const paramParsed = idParamSchema.safeParse(req.params);
	if (!paramParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
	}
	const { id } = paramParsed.data;

	try {
		const existing = await prisma.prescription.findUnique({
			where: { id },
			select: { id: true, status: true },
		});
		if (!existing) {
			return res.status(404).json({ error: 'Not found' });
		}
		if (existing.status !== 'DRAFT') {
			return res.status(400).json({ error: `Cannot sign prescription in status ${existing.status}` });
		}
		const updated = await prisma.prescription.update({
			where: { id },
			data: { status: 'SIGNED' },
			select: { id: true, patientId: true, doctorId: true, itemsJson: true, status: true, createdAt: true },
		});
		return res.status(200).json(updated);
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// PATCH /prescriptions/:id/send (DOCTOR author or ADMIN)
router.patch('/:id/send', requireAuth(['DOCTOR', 'ADMIN']), async (req, res) => {
	const paramParsed = idParamSchema.safeParse(req.params);
	if (!paramParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
	}
	const { id } = paramParsed.data;

	try {
		const existing = await prisma.prescription.findUnique({
			where: { id },
			select: { id: true, status: true },
		});
		if (!existing) {
			return res.status(404).json({ error: 'Not found' });
		}
		if (existing.status !== 'SIGNED') {
			return res.status(400).json({ error: `Cannot send prescription in status ${existing.status}` });
		}
		const updated = await prisma.prescription.update({
			where: { id },
			data: { status: 'SENT' },
			select: { id: true, patientId: true, doctorId: true, itemsJson: true, status: true, createdAt: true },
		});
		return res.status(200).json(updated);
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// Utility to safely parse items from itemsJson
function parseItems(itemsJson: string): Array<{ drugName: string; sig: string; qty: number }> {
	try {
		const arr = JSON.parse(itemsJson);
		if (!Array.isArray(arr)) return [];
		return arr
			.map((x) => ({
				drugName: String(x.drugName ?? ''),
				sig: String(x.sig ?? ''),
				qty: Number(x.qty ?? 0),
			}))
			.filter((x) => x.drugName && x.sig && Number.isInteger(x.qty) && x.qty > 0);
	} catch {
		return [];
	}
}

// PATCH /prescriptions/:id/fulfill (PHARMACY)
router.patch('/:id/fulfill', requireAuth(['PHARMACY']), async (req, res) => {
	const paramParsed = idParamSchema.safeParse(req.params);
	if (!paramParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
	}
	const { id } = paramParsed.data;

	try {
		const existing = await prisma.prescription.findUnique({
			where: { id },
			select: { id: true, status: true, itemsJson: true },
		});
		if (!existing) {
			return res.status(404).json({ error: 'Not found' });
		}
		if (existing.status !== 'SENT') {
			return res.status(400).json({ error: `Cannot fulfill prescription in status ${existing.status}` });
		}

		const items = parseItems(existing.itemsJson);
		if (items.length === 0) {
			return res.status(400).json({ error: 'Prescription has invalid or empty items' });
		}

		// Transaction: verify and decrement inventory, then mark fulfilled
		const result = await prisma.$transaction(async (tx) => {
			// Verify availability for each line
			for (const line of items) {
				const rows = await tx.inventory.findMany({
					where: {
						drugName: line.drugName,
						expiry: { gt: new Date() },
						qtyOnHand: { gt: 0 },
					},
					orderBy: { expiry: 'asc' },
					select: { id: true, qtyOnHand: true },
				});

				const totalAvailable = rows.reduce((sum, r) => sum + r.qtyOnHand, 0);
				if (totalAvailable < line.qty) {
					throw new Error(`INSUFFICIENT:${line.drugName}`);
				}
			}

			// Decrement quantities prioritizing soonest expiry
			for (const line of items) {
				let remaining = line.qty;
				const rows = await tx.inventory.findMany({
					where: {
						drugName: line.drugName,
						expiry: { gt: new Date() },
						qtyOnHand: { gt: 0 },
					},
					orderBy: { expiry: 'asc' },
					select: { id: true, qtyOnHand: true },
				});
				for (const r of rows) {
					if (remaining <= 0) break;
					const take = Math.min(remaining, r.qtyOnHand);
					if (take > 0) {
						await tx.inventory.update({
							where: { id: r.id },
							data: { qtyOnHand: r.qtyOnHand - take },
						});
						remaining -= take;
					}
				}
			}

			const updated = await tx.prescription.update({
				where: { id: existing.id },
				data: { status: 'FULFILLED' },
				select: { id: true, patientId: true, doctorId: true, itemsJson: true, status: true, createdAt: true },
			});

			return updated;
		});

		return res.status(200).json(result);
	} catch (err: any) {
		if (err instanceof Error && typeof err.message === 'string' && err.message.startsWith('INSUFFICIENT:')) {
			const drug = err.message.split(':')[1] ?? '';
			return res.status(409).json({ error: `Insufficient inventory for ${drug}` });
		}
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// GET /prescriptions — ADMIN, DOCTOR (own optional filter), PHARMACY (all), PATIENT (own)
router.get('/', requireAuth(['ADMIN', 'DOCTOR', 'PHARMACY', 'PATIENT']), async (req, res) => {
	const parsed = listQuerySchema.safeParse(req.query);
	if (!parsed.success) {
	 return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
	}
	const { patientId, doctorId, status, limit, offset } = parsed.data;

	try {
		const where: any = {};

		// PATIENT sees own only
		if (req.user!.role === 'PATIENT') {
			const selfPatientId = await getSelfPatientId(req.user!.id);
			if (!selfPatientId) {
				return res.status(403).json({ error: 'Forbidden' });
			}
			if (patientId && patientId !== selfPatientId) {
				return res.status(403).json({ error: 'Forbidden' });
			}
			where.patientId = selfPatientId;
		} else {
			if (patientId) where.patientId = patientId;
		}
		if (doctorId) where.doctorId = doctorId;
		if (status) where.status = status;

		const [total, data] = await Promise.all([
			prisma.prescription.count({ where }),
			prisma.prescription.findMany({
				where,
				take: limit,
				skip: offset,
				orderBy: { createdAt: 'desc' },
				select: {
					id: true,
					patientId: true,
					doctorId: true,
					itemsJson: true,
					status: true,
					createdAt: true,
					patient: { select: { id: true, name: true } },
					doctor: { select: { id: true, name: true } },
				},
			}),
		]);

		return res.status(200).json({ data, meta: { total, limit, offset } });
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// GET /prescriptions/:id — ADMIN, DOCTOR, PHARMACY, PATIENT (own)
router.get('/:id', requireAuth(['ADMIN', 'DOCTOR', 'PHARMACY', 'PATIENT']), async (req, res) => {
	const paramParsed = idParamSchema.safeParse(req.params);
	if (!paramParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
	}
	const { id } = paramParsed.data;

	try {
		const row = await prisma.prescription.findUnique({
			where: { id },
			select: {
				id: true,
				patientId: true,
				doctorId: true,
				itemsJson: true,
				status: true,
				createdAt: true,
				patient: { select: { userId: true } },
			},
		});
		if (!row) {
			return res.status(404).json({ error: 'Not found' });
		}
		if (req.user!.role === 'PATIENT') {
			if (!row.patient?.userId || row.patient.userId !== req.user!.id) {
				return res.status(403).json({ error: 'Forbidden' });
			}
		}
		return res.status(200).json({
			id: row.id,
			patientId: row.patientId,
			doctorId: row.doctorId,
			itemsJson: row.itemsJson,
			status: row.status,
			createdAt: row.createdAt,
		});
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

export default router;

 




