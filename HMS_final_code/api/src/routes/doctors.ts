import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';
import generateOpenSlots from '../services/availability';

const router = Router();

// Schemas
const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const availIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  availId: z.coerce.number().int().positive(),
});

const createDoctorSchema = z.object({
  name: z.string().trim().min(1),
  department: z.string().trim().min(1),
  specialty: z.string().trim().min(1),
});

const updateDoctorSchema = z.object({
  name: z.string().trim().min(1).optional(),
  department: z.string().trim().min(1).optional(),
  specialty: z.string().trim().min(1).optional(),
});

const availabilitySchema = z.object({
  dayOfWeek: z.coerce.number().int().min(0).max(6),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  slotMinutes: z.coerce.number().int().positive(),
});

const updateAvailabilitySchema = z.object({
  dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  slotMinutes: z.coerce.number().int().positive().optional(),
});

const openSlotsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

function hhmmToMinutes(v: string): number {
  const [h, m] = v.split(':').map((s) => Number(s));
  return h * 60 + m;
}

async function ensureNoAvailabilityOverlap(
  doctorId: number,
  dayOfWeek: number,
  startTime: string,
  endTime: string,
  excludeId?: number
) {
  const startMin = hhmmToMinutes(startTime);
  const endMin = hhmmToMinutes(endTime);
  if (endMin <= startMin) {
    throw new Error('startTime must be before endTime');
  }

  const existing = await prisma.availability.findMany({
    where: {
      doctorId,
      dayOfWeek,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  });

  for (const row of existing) {
    const rowStart = hhmmToMinutes(row.startTime);
    const rowEnd = hhmmToMinutes(row.endTime);
    const overlaps = startMin < rowEnd && endMin > rowStart;
    if (overlaps) {
      throw new Error('Overlaps with existing availability');
    }
  }
}

// Public: GET /doctors
router.get('/', async (req, res) => {
  const querySchema = z.object({
    q: z.string().trim().optional(),
    sortBy: z.enum(['id', 'name', 'department', 'specialty']).default('id'),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),
    limit: z.coerce.number().int().min(1).max(200).default(200),
    offset: z.coerce.number().int().min(0).default(0),
  });
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { q, sortBy, sortOrder, limit, offset } = parsed.data;

  try {
    const where =
      q && q.length > 0
        ? {
            OR: [
              { name: { contains: q } },
              { department: { contains: q } },
              { specialty: { contains: q } },
            ],
          }
        : {};
    const [total, data] = await Promise.all([
      prisma.doctor.count({ where }),
      prisma.doctor.findMany({
        where,
        take: limit,
        skip: offset,
        orderBy: { [sortBy]: sortOrder },
        select: { id: true, name: true, department: true, specialty: true },
      }),
    ]);
    return res.status(200).json({ data, meta: { total, limit, offset } });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Public: GET /doctors/:id
router.get('/:id', async (req, res) => {
  const parsed = idParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { id } = parsed.data;
  try {
    const doctor = await prisma.doctor.findUnique({
      where: { id },
      select: { id: true, name: true, department: true, specialty: true },
    });
    if (!doctor) {
      return res.status(404).json({ error: 'Not found' });
    }
    return res.status(200).json(doctor);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ADMIN: POST /doctors
router.post('/', requireAuth(['ADMIN']), async (req, res) => {
  const parsed = createDoctorSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  try {
    const created = await prisma.doctor.create({
      data: parsed.data,
      select: { id: true, name: true, department: true, specialty: true },
    });
    return res.status(201).json(created);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ADMIN: PATCH /doctors/:id
router.patch('/:id', requireAuth(['ADMIN']), async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const bodyParsed = updateDoctorSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: bodyParsed.error.issues });
  }
  const { id } = paramParsed.data;
  try {
    const updated = await prisma.doctor.update({
      where: { id },
      data: bodyParsed.data,
      select: { id: true, name: true, department: true, specialty: true },
    });
    return res.status(200).json(updated);
  } catch (_err) {
    return res.status(404).json({ error: 'Not found' });
  }
});

// ADMIN: DELETE /doctors/:id
router.delete('/:id', requireAuth(['ADMIN']), async (req, res) => {
  const parsed = idParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { id } = parsed.data;
  try {
    await prisma.doctor.delete({ where: { id } });
    return res.status(204).send();
  } catch (_err) {
    return res.status(404).json({ error: 'Not found' });
  }
});

// ADMIN or DOCTOR: GET /doctors/:id/availability
router.get('/:id/availability', requireAuth(['ADMIN', 'DOCTOR']), async (req, res) => {
  const parsed = idParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { id } = parsed.data;
  try {
    const data = await prisma.availability.findMany({
      where: { doctorId: id },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });
    return res.status(200).json({ data, meta: { total: data.length } });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ADMIN or DOCTOR: POST /doctors/:id/availability
router.post('/:id/availability', requireAuth(['ADMIN', 'DOCTOR']), async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const bodyParsed = availabilitySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: bodyParsed.error.issues });
  }
  const { id } = paramParsed.data;
  const { dayOfWeek, startTime, endTime, slotMinutes } = bodyParsed.data;
  try {
    await ensureNoAvailabilityOverlap(id, dayOfWeek, startTime, endTime);
    const created = await prisma.availability.create({
      data: { doctorId: id, dayOfWeek, startTime, endTime, slotMinutes },
    });
    return res.status(201).json(created);
  } catch (err: any) {
    if (err instanceof Error && err.message.includes('Overlaps')) {
      return res.status(409).json({ error: err.message });
    }
    if (err instanceof Error && err.message.includes('startTime must be before endTime')) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ADMIN or DOCTOR: PATCH /doctors/:id/availability/:availId
router.patch('/:id/availability/:availId', requireAuth(['ADMIN', 'DOCTOR']), async (req, res) => {
  const paramParsed = availIdParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const bodyParsed = updateAvailabilitySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: bodyParsed.error.issues });
  }

  const { id: doctorId, availId } = paramParsed.data;
  try {
    const existing = await prisma.availability.findUnique({ where: { id: availId } });
    if (!existing || existing.doctorId !== doctorId) {
      return res.status(404).json({ error: 'Not found' });
    }

    const next = {
      dayOfWeek: bodyParsed.data.dayOfWeek ?? existing.dayOfWeek,
      startTime: bodyParsed.data.startTime ?? existing.startTime,
      endTime: bodyParsed.data.endTime ?? existing.endTime,
      slotMinutes: bodyParsed.data.slotMinutes ?? existing.slotMinutes,
    };

    await ensureNoAvailabilityOverlap(doctorId, next.dayOfWeek, next.startTime, next.endTime, availId);

    const updated = await prisma.availability.update({
      where: { id: availId },
      data: next,
    });
    return res.status(200).json(updated);
  } catch (err: any) {
    if (err instanceof Error && err.message.includes('Overlaps')) {
      return res.status(409).json({ error: err.message });
    }
    if (err instanceof Error && err.message.includes('startTime must be before endTime')) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ADMIN or DOCTOR: DELETE /doctors/:id/availability/:availId
router.delete('/:id/availability/:availId', requireAuth(['ADMIN', 'DOCTOR']), async (req, res) => {
  const parsed = availIdParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { id: doctorId, availId } = parsed.data;
  try {
    const existing = await prisma.availability.findUnique({ where: { id: availId } });
    if (!existing || existing.doctorId !== doctorId) {
      return res.status(404).json({ error: 'Not found' });
    }
    await prisma.availability.delete({ where: { id: availId } });
    return res.status(204).send();
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Public: GET /doctors/:id/openslots?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/:id/openslots', async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const queryParsed = openSlotsQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: queryParsed.error.issues });
  }
  const { id } = paramParsed.data;
  const { from, to } = queryParsed.data;
  try {
    const slots = await generateOpenSlots(id, from, to, prisma);
    return res.status(200).json({ data: slots });
  } catch (err: any) {
    if (err instanceof Error && (err.message.includes('YYYY-MM-DD') || err.message.includes('Range too large'))) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;





