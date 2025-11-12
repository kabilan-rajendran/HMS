import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';

const router = Router();

// Resolve upload directory from env or default to ./uploads within the API process cwd
const uploadDir = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.resolve(process.cwd(), 'uploads');

// Ensure the directory exists at runtime
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const timestamp = Date.now();
    const safeOriginal = file.originalname.replace(/\s+/g, '_');
    const ext = path.extname(safeOriginal).toLowerCase();
    const base = path.basename(safeOriginal, ext).slice(0, 50);
    cb(null, `${timestamp}_${base}${ext}`);
  },
});

const allowedMimeTypes = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
]);

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (_req, file, cb) => {
    if (allowedMimeTypes.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type'));
    }
  },
});

// Validation schemas
const createEncounterSchema = z.object({
  patientId: z.coerce.number().int().positive(),
  doctorId: z.coerce.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  vitalsJson: z
    .string()
    .refine((s) => {
      try {
        JSON.parse(s);
        return true;
      } catch {
        return false;
      }
    }, 'vitalsJson must be valid JSON')
    .optional(),
  notes: z.string().min(1),
  // Explicitly coerce "true"/"false" strings from multipart forms
  staffOnly: z.preprocess((val) => {
    if (typeof val === 'string') {
      const lower = val.toLowerCase();
      if (lower === 'true') return true;
      if (lower === 'false') return false;
    }
    return val;
  }, z.boolean()),
});

const listQuerySchema = z.object({
  patientId: z.coerce.number().int().positive().optional(),
});

// POST /encounters — DOCTOR, ADMIN
router.post('/', requireAuth(['DOCTOR', 'ADMIN']), upload.single('file'), async (req, res) => {
  const parsed = createEncounterSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }

  const { patientId, doctorId, date, vitalsJson, notes, staffOnly } = parsed.data;

  // File handling: store only relative path (filename) in DB
  const savedFilename = req.file ? path.basename(req.file.path) : null;

  try {
    const created = await prisma.encounter.create({
      data: {
        patientId,
        doctorId,
        date: new Date(`${date}T00:00:00Z`),
        vitalsJson: vitalsJson ?? null,
        notes,
        staffOnly,
        filePath: savedFilename,
      },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        date: true,
        vitalsJson: true,
        notes: true,
        staffOnly: true,
        filePath: true,
      },
    });
    return res.status(201).json(created);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /encounters — Role based:
// - PATIENT: own encounters only, staffOnly=false (patientId inferred from userId)
// - DOCTOR: requires ?patientId=, returns all for that patient
// - ADMIN: requires ?patientId=, returns all for that patient
router.get('/', requireAuth(['PATIENT', 'DOCTOR', 'ADMIN']), async (req, res) => {
  const role = req.user!.role;

  if (role === 'PATIENT') {
    try {
      const patient = await prisma.patient.findFirst({
        where: { userId: req.user!.id },
        select: { id: true },
      });
      if (!patient) {
        return res.status(404).json({ error: 'Patient record not found' });
      }
      const encounters = await prisma.encounter.findMany({
        where: { patientId: patient.id, staffOnly: false },
        orderBy: { date: 'desc' },
        select: {
          id: true,
          patientId: true,
          doctorId: true,
          date: true,
          vitalsJson: true,
          notes: true,
          staffOnly: true,
          filePath: true,
          doctor: { select: { id: true, name: true, specialty: true } },
        },
      });
      return res.status(200).json({ data: encounters });
    } catch (_err) {
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  // DOCTOR or ADMIN
  const parsedQuery = listQuerySchema.safeParse(req.query);
  if (!parsedQuery.success || !parsedQuery.data.patientId) {
    return res.status(400).json({
      error: 'Validation error',
      issues: [{ path: ['patientId'], message: 'patientId is required' }],
    });
  }
  const { patientId } = parsedQuery.data;

  try {
    const encounters = await prisma.encounter.findMany({
      where: { patientId },
      orderBy: { date: 'desc' },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        date: true,
        vitalsJson: true,
        notes: true,
        staffOnly: true,
        filePath: true,
        patient: { select: { id: true, name: true } },
        doctor: { select: { id: true, name: true, specialty: true } },
      },
    });
    return res.status(200).json({ data: encounters });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;


