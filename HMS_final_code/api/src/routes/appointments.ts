import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';
import { computeEndTime, hasConflict } from '../services/scheduling';

const router = Router();

// Schemas
const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const createSchema = z.object({
  patientId: z.coerce.number().int().positive(),
  doctorId: z.coerce.number().int().positive(),
  startDateTime: z.string().datetime(),
  notes: z.string().optional(),
});

const updateSchema = z
  .object({
    startDateTime: z.string().datetime().optional(),
    status: z.enum(['BOOKED', 'CANCELLED', 'COMPLETED']).optional(),
    notes: z.string().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

const listQuerySchema = z.object({
  doctorId: z.coerce.number().int().positive().optional(),
  patientId: z.coerce.number().int().positive().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

async function getSelfPatientId(userId: number): Promise<number | null> {
  const row = await prisma.patient.findFirst({ where: { userId }, select: { id: true } });
  return row?.id ?? null;
}

// POST /appointments — PATIENT (self) or ADMIN
router.post('/', requireAuth(['PATIENT', 'ADMIN']), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { patientId, doctorId, startDateTime, notes } = parsed.data;

  try {
    // Ownership: PATIENT must book for themselves
    if (req.user!.role === 'PATIENT') {
      const selfPatientId = await getSelfPatientId(req.user!.id);
      if (!selfPatientId || selfPatientId !== patientId) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    // Ensure referenced records exist
    const [patient, doctor] = await Promise.all([
      prisma.patient.findUnique({ where: { id: patientId }, select: { id: true } }),
      prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true } }),
    ]);
    if (!patient || !doctor) {
      return res.status(404).json({ error: 'Patient or Doctor not found' });
    }

    const start = new Date(startDateTime);
    if (Number.isNaN(start.getTime())) {
      return res.status(400).json({ error: 'Invalid startDateTime' });
    }
    const end = await computeEndTime(doctorId, start, prisma);

    const conflict = await hasConflict(doctorId, start, end, prisma);
    if (conflict) {
      return res.status(409).json({ error: 'Appointment conflicts with an existing booking' });
    }

    const created = await prisma.appointment.create({
      data: {
        patientId,
        doctorId,
        startDateTime: start,
        endDateTime: end,
        status: 'BOOKED',
        notes: notes ?? null,
      },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        startDateTime: true,
        endDateTime: true,
        status: true,
        notes: true,
        patient: { select: { id: true, name: true } },
        doctor: { select: { id: true, name: true, specialty: true } },
      },
    });
    return res.status(201).json(created);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /appointments/:id — PATIENT (self), DOCTOR, ADMIN
router.patch('/:id', requireAuth(['PATIENT', 'DOCTOR', 'ADMIN']), async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const bodyParsed = updateSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: bodyParsed.error.issues });
  }

  const { id } = paramParsed.data;
  const updates = bodyParsed.data;

  try {
    // Fetch existing with minimal ownership context
    const existing = await prisma.appointment.findUnique({
      where: { id },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        startDateTime: true,
        endDateTime: true,
        status: true,
        patient: { select: { userId: true } },
      },
    });
    if (!existing) {
      return res.status(404).json({ error: 'Not found' });
    }

    // Ownership: PATIENT can only modify own appointment
    if (req.user!.role === 'PATIENT') {
      if (!existing.patient?.userId || existing.patient.userId !== req.user!.id) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    // Enforce allowed status transitions
    let nextStatus = updates.status ?? existing.status;
    if (updates.status && updates.status !== existing.status) {
      if (existing.status !== 'BOOKED') {
        return res
          .status(400)
          .json({ error: `Cannot change status from ${existing.status}` });
      }
      if (!['CANCELLED', 'COMPLETED'].includes(updates.status)) {
        return res.status(400).json({ error: 'Invalid status transition' });
      }
      nextStatus = updates.status;
    }

    // Handle reschedule if startDateTime provided
    let nextStart = existing.startDateTime;
    let nextEnd = existing.endDateTime;
    if (updates.startDateTime) {
      const proposedStart = new Date(updates.startDateTime);
      if (Number.isNaN(proposedStart.getTime())) {
        return res.status(400).json({ error: 'Invalid startDateTime' });
      }
      const computedEnd = await computeEndTime(existing.doctorId, proposedStart, prisma);
      const conflict = await hasConflict(
        existing.doctorId,
        proposedStart,
        computedEnd,
        prisma,
        existing.id
      );
      if (conflict) {
        return res.status(409).json({ error: 'Appointment conflicts with an existing booking' });
      }
      nextStart = proposedStart;
      nextEnd = computedEnd;
    }

    const updated = await prisma.appointment.update({
      where: { id: existing.id },
      data: {
        startDateTime: nextStart,
        endDateTime: nextEnd,
        status: nextStatus,
        ...(updates.notes !== undefined ? { notes: updates.notes } : {}),
      },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        startDateTime: true,
        endDateTime: true,
        status: true,
        notes: true,
        patient: { select: { id: true, name: true } },
        doctor: { select: { id: true, name: true, specialty: true } },
      },
    });
    return res.status(200).json(updated);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /appointments — ADMIN, DOCTOR, PATIENT (self)
router.get('/', requireAuth(['ADMIN', 'DOCTOR', 'PATIENT']), async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { doctorId, patientId, from, to, limit, offset } = parsed.data;

  try {
    const where: any = {};

    // Ownership for PATIENT
    if (req.user!.role === 'PATIENT') {
      const selfPatientId = await getSelfPatientId(req.user!.id);
      if (!selfPatientId) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      if (patientId && patientId !== selfPatientId) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      where.patientId = selfPatientId;
    } else if (patientId) {
      where.patientId = patientId;
    }

    // Ownership for DOCTOR
    if (req.user!.role === 'DOCTOR') {
      const doctor = await prisma.doctor.findFirst({ where: { userId: req.user!.id }, select: { id: true } });
      if (!doctor) {
        // No linked doctor profile: return empty result instead of 403 to avoid breaking UI
        const empty = { data: [] as any[], meta: { total: 0, limit, offset } };
        return res.status(200).json(empty);
      }
      // Ignore any provided doctorId; always scope to self
      where.doctorId = doctor.id;
    } else if (doctorId) {
      where.doctorId = doctorId;
    }

    // Date range overlap filters
    const range: any = {};
    if (from) {
      const fromDate = new Date(from);
      if (Number.isNaN(fromDate.getTime())) return res.status(400).json({ error: 'Invalid from' });
      range.gtFrom = fromDate;
    }
    if (to) {
      const toDate = new Date(to);
      if (Number.isNaN(toDate.getTime())) return res.status(400).json({ error: 'Invalid to' });
      range.ltTo = toDate;
    }
    if (range.gtFrom && range.ltTo) {
      where.AND = [{ startDateTime: { lt: range.ltTo } }, { endDateTime: { gt: range.gtFrom } }];
    } else if (range.gtFrom) {
      where.endDateTime = { gt: range.gtFrom };
    } else if (range.ltTo) {
      where.startDateTime = { lt: range.ltTo };
    }

    const [total, data] = await Promise.all([
      prisma.appointment.count({ where }),
      prisma.appointment.findMany({
        where,
        take: limit,
        skip: offset,
        orderBy: { startDateTime: 'asc' },
        select: {
          id: true,
          patientId: true,
          doctorId: true,
          startDateTime: true,
          endDateTime: true,
          status: true,
          notes: true,
          patient: { select: { id: true, name: true } },
          doctor: { select: { id: true, name: true, specialty: true } },
        },
      }),
    ]);

    return res.status(200).json({ data, meta: { total, limit, offset } });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;





