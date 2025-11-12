import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { Prisma } from '@prisma/client';

const router = Router();

const allowedRoles = ['ADMIN', 'DOCTOR', 'PHARMACY', 'BILLING', 'PATIENT'] as const;

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1),
  // DOB optional; when omitted we store a default placeholder
  dob: z.string().optional(),
  phone: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }

  const { email, password, name, dob, phone } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Parse DOB flexibly
      let dobDate: Date | null = null;
      if (dob && typeof dob === 'string') {
        if (dob.includes('-') && dob.length === 10) {
          dobDate = new Date(`${dob}T00:00:00Z`);
        } else {
          const d = new Date(dob);
          dobDate = Number.isNaN(d.getTime()) ? null : d;
        }
        if (!dobDate || Number.isNaN(dobDate.getTime())) {
          throw Object.assign(new Error('Invalid DOB'), { code: 'INVALID_DOB' });
        }
      } else {
        // Default placeholder DOB when not provided
        dobDate = new Date('1990-01-01T00:00:00Z');
      }

      const user = await tx.user.create({
        data: {
          email: email.trim().toLowerCase(),
          passwordHash,
          role: 'PATIENT',
        },
        select: { id: true, email: true, role: true },
      });

      const patient = await tx.patient.create({
        data: {
          userId: user.id,
          name: name.trim(),
          dob: dobDate,
          phone: (phone ?? '').trim() || 'N/A',
          email: email.trim().toLowerCase(),
        },
        select: { id: true, name: true },
      });

      return { user, patient };
    });

    return res.status(201).json(result);
  } catch (err) {
    if ((err as any)?.code === 'INVALID_DOB') {
      return res.status(400).json({ error: 'Invalid date of birth' });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return res.status(409).json({ error: 'Email already in use' });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }

  const { email, password } = parsed.data;

  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({ error: 'Server misconfiguration' });
    }

    const token = jwt.sign({ userId: user.id, role: user.role }, secret);

    // Derive display info
    let displayName: string | undefined = undefined;
    if (user.role === 'PATIENT') {
      const patient = await prisma.patient.findFirst({ where: { userId: user.id }, select: { name: true, id: true } });
      if (patient?.name) displayName = patient.name;
    }

    return res.status(200).json({
      token,
      user: { id: user.id, role: user.role, email: user.email, ...(displayName ? { name: displayName } : {}) },
    });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;





