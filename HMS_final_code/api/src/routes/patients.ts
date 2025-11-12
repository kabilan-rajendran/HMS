import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';

const router = Router();

// Shared schemas
const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const listQuerySchema = z.object({
  q: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  sortBy: z.enum(['id', 'name', 'dob', 'email']).default('id'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

const createPatientSchema = z.object({
  name: z.string().trim().min(1),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  phone: z.string().trim().min(1),
  email: z.string().email(),
  userId: z.coerce.number().int().positive().optional(),
  // Optional extra data stored as string in SQLite column
  insuranceJson: z.string().optional(),
});

const updatePatientSchemaForStaff = z.object({
  name: z.string().trim().min(1).optional(),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  phone: z.string().trim().min(1).optional(),
  email: z.string().email().optional(),
  insuranceJson: z.string().optional(),
});

const updatePatientSchemaForSelf = z.object({
  name: z.string().trim().min(1).optional(),
  phone: z.string().trim().min(1).optional(),
  email: z.string().email().optional(),
});

// GET /patients — ADMIN, BILLING, DOCTOR
router.get(
  '/',
  requireAuth(['ADMIN', 'BILLING', 'DOCTOR']),
  async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    }
    const { q, limit, offset, sortBy, sortOrder } = parsed.data;

    const where =
      q && q.length > 0
        ? {
            OR: [
              // SQLite doesn't support 'mode: insensitive' in Prisma filters
              { name: { contains: q } },
              { email: { contains: q } },
            ],
          }
        : {};

    try {
      const [total, data] = await Promise.all([
        prisma.patient.count({ where }),
        prisma.patient.findMany({
          where,
          take: limit,
          skip: offset,
          orderBy: { [sortBy]: sortOrder },
          select: {
            id: true,
            userId: true,
            name: true,
            dob: true,
            phone: true,
            email: true,
            insuranceJson: true,
          },
        }),
      ]);

      return res.status(200).json({ data, meta: { total, limit, offset } });
    } catch (_err) {
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// GET /patients/:id — ADMIN, BILLING, DOCTOR, or PATIENT if owns record
router.get(
  '/:id',
  requireAuth(['ADMIN', 'BILLING', 'DOCTOR', 'PATIENT']),
  async (req, res) => {
    const paramParsed = idParamSchema.safeParse(req.params);
    if (!paramParsed.success) {
      return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
    }
    const { id } = paramParsed.data;

    try {
      const patient = await prisma.patient.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          name: true,
          dob: true,
          phone: true,
          email: true,
          insuranceJson: true,
        },
      });
      if (!patient) {
        return res.status(404).json({ error: 'Not found' });
      }

      if (req.user!.role === 'PATIENT') {
        if (patient.userId !== req.user!.id) {
          return res.status(403).json({ error: 'Forbidden' });
        }
      }

      return res.status(200).json(patient);
    } catch (_err) {
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// POST /patients — ADMIN
router.post('/', requireAuth(['ADMIN']), async (req, res) => {
  const parsed = createPatientSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }

  const { name, dob, phone, email, userId, insuranceJson } = parsed.data;

  try {
    const created = await prisma.patient.create({
      data: {
        userId: userId ?? null,
        name,
        dob: new Date(`${dob}T00:00:00Z`),
        phone,
        email,
        insuranceJson: insuranceJson ?? null,
      },
      select: {
        id: true,
        userId: true,
        name: true,
        dob: true,
        phone: true,
        email: true,
        insuranceJson: true,
      },
    });
    return res.status(201).json(created);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /patients/:id — ADMIN, BILLING; PATIENT can update own basic fields
router.patch(
  '/:id',
  requireAuth(['ADMIN', 'BILLING', 'PATIENT']),
  async (req, res) => {
    const paramParsed = idParamSchema.safeParse(req.params);
    if (!paramParsed.success) {
      return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
    }
    const { id } = paramParsed.data;

    // Choose schema based on role and build allowlisted data
    const role = req.user!.role;
    const forSelf = role === 'PATIENT';
    const bodyParsed = (forSelf ? updatePatientSchemaForSelf : updatePatientSchemaForStaff).safeParse(
      req.body
    );
    if (!bodyParsed.success) {
      return res.status(400).json({ error: 'Validation error', issues: bodyParsed.error.issues });
    }

    const dataRaw = bodyParsed.data;

    // Transform dob string to Date if present
    const data: Record<string, unknown> = { ...dataRaw };
    if ('dob' in data && typeof data.dob === 'string') {
      data.dob = new Date(`${data.dob}T00:00:00Z`);
    }

    try {
      if (forSelf) {
        const patient = await prisma.patient.findUnique({ where: { id }, select: { userId: true } });
        if (!patient) {
          return res.status(404).json({ error: 'Not found' });
        }
        if (patient.userId !== req.user!.id) {
          return res.status(403).json({ error: 'Forbidden' });
        }
      }

      const updated = await prisma.patient.update({
        where: { id },
        data,
        select: {
          id: true,
          userId: true,
          name: true,
          dob: true,
          phone: true,
          email: true,
          insuranceJson: true,
        },
      });
      return res.status(200).json(updated);
    } catch (_err) {
      // If record does not exist
      return res.status(404).json({ error: 'Not found' });
    }
  }
);

// DELETE /patients/:id — ADMIN
router.delete('/:id', requireAuth(['ADMIN']), async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const { id } = paramParsed.data;

  try {
    await prisma.patient.delete({ where: { id } });
    return res.status(204).send();
  } catch (_err) {
    return res.status(404).json({ error: 'Not found' });
  }
});

export default router;


