import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';
import logAudit from '../lib/audit';

const router = Router();

const idParamSchema = z.object({
	id: z.coerce.number().int().positive(),
});

const createInventorySchema = z.object({
	drugName: z.string().trim().min(1),
	strength: z.string().trim().min(1),
	form: z.string().trim().min(1),
	lot: z.string().trim().min(1),
	expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	qtyOnHand: z.coerce.number().int().min(0),
	reorderLevel: z.coerce.number().int().min(0),
});

const updateInventorySchema = z.object({
	drugName: z.string().trim().min(1).optional(),
	strength: z.string().trim().min(1).optional(),
	form: z.string().trim().min(1).optional(),
	lot: z.string().trim().min(1).optional(),
	expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	qtyOnHand: z.coerce.number().int().min(0).optional(),
	reorderLevel: z.coerce.number().int().min(0).optional(),
});

// GET /inventory (PHARMACY, ADMIN)
router.get('/', requireAuth(['PHARMACY', 'ADMIN']), async (req, res) => {
	try {
		const querySchema = z.object({
			lowOnly: z
				.union([z.literal('1'), z.literal('true'), z.literal('0'), z.literal('false')])
				.optional(),
		});
		const parsed = querySchema.safeParse(req.query);
		const lowOnly =
			parsed.success && parsed.data.lowOnly
				? parsed.data.lowOnly === '1' || parsed.data.lowOnly === 'true'
				: false;

		const data = await prisma.inventory.findMany({
			where: lowOnly ? { qtyOnHand: { lte: prisma.inventory.fields.reorderLevel } as any } : undefined,
			orderBy: [{ drugName: 'asc' }, { expiry: 'asc' }],
		});
		return res.status(200).json({ data, meta: { total: data.length } });
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// POST /inventory (PHARMACY, ADMIN)
router.post('/', requireAuth(['PHARMACY', 'ADMIN']), async (req, res) => {
	const parsed = createInventorySchema.safeParse(req.body);
	if (!parsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
	}
	const { drugName, strength, form, lot, expiry, qtyOnHand, reorderLevel } = parsed.data;
	try {
		const created = await prisma.inventory.create({
			data: {
				drugName,
				strength,
				form,
				lot,
				expiry: new Date(`${expiry}T00:00:00Z`),
				qtyOnHand,
				reorderLevel,
			},
		});
		// Audit log
		await logAudit(prisma, req.user?.id ?? null, 'INVENTORY_CREATE', { after: created });
		// Low stock notification
		if (created.qtyOnHand <= created.reorderLevel) {
			await prisma.notification.create({
				data: {
					type: 'INVENTORY_LOW_STOCK',
					payloadJson: JSON.stringify({
						inventoryId: created.id,
						drugName: created.drugName,
						qtyOnHand: created.qtyOnHand,
						reorderLevel: created.reorderLevel,
					}),
					delivered: true,
				},
			});
		}
		return res.status(201).json(created);
	} catch (_err) {
		return res.status(500).json({ error: 'Internal server error' });
	}
});

// PATCH /inventory/:id (PHARMACY, ADMIN)
router.patch('/:id', requireAuth(['PHARMACY', 'ADMIN']), async (req, res) => {
	const paramParsed = idParamSchema.safeParse(req.params);
	if (!paramParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
	}
	const bodyParsed = updateInventorySchema.safeParse(req.body);
	if (!bodyParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: bodyParsed.error.issues });
	}
	const { id } = paramParsed.data;
	const updates = bodyParsed.data;

	try {
		const before = await prisma.inventory.findUnique({ where: { id } });
		if (!before) {
			return res.status(404).json({ error: 'Not found' });
		}
		const data: any = { ...updates };
		if (updates.expiry) {
			data.expiry = new Date(`${updates.expiry}T00:00:00Z`);
		}
		const updated = await prisma.inventory.update({
			where: { id },
			data,
		});
		await logAudit(prisma, req.user?.id ?? null, 'INVENTORY_UPDATE', { before, after: updated });
		// Low stock crossing check
		const wasLow = before.qtyOnHand <= before.reorderLevel;
		const isLow = updated.qtyOnHand <= updated.reorderLevel;
		if (isLow && !wasLow) {
			await prisma.notification.create({
				data: {
					type: 'INVENTORY_LOW_STOCK',
					payloadJson: JSON.stringify({
						inventoryId: updated.id,
						drugName: updated.drugName,
						qtyOnHand: updated.qtyOnHand,
						reorderLevel: updated.reorderLevel,
					}),
					delivered: true,
				},
			});
		}
		return res.status(200).json(updated);
	} catch (_err) {
		return res.status(404).json({ error: 'Not found' });
	}
});

// DELETE /inventory/:id (ADMIN)
router.delete('/:id', requireAuth(['ADMIN']), async (req, res) => {
	const paramParsed = idParamSchema.safeParse(req.params);
	if (!paramParsed.success) {
		return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
	}
	const { id } = paramParsed.data;
	try {
		const before = await prisma.inventory.findUnique({ where: { id } });
		await prisma.inventory.delete({ where: { id } });
		await logAudit(prisma, req.user?.id ?? null, 'INVENTORY_DELETE', { before });
		return res.status(204).send();
	} catch (_err) {
		return res.status(404).json({ error: 'Not found' });
	}
});

export default router;

 




