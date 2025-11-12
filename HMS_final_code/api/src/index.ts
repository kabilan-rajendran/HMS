import express from 'express';
import cors from 'cors';
import authRouter from './routes/auth';
import patientsRouter from './routes/patients';
import doctorsRouter from './routes/doctors';
import appointmentsRouter from './routes/appointments';
import encountersRouter from './routes/encounters';
import prescriptionsRouter from './routes/prescriptions';
import inventoryRouter from './routes/inventory';
import invoicesRouter from './routes/invoices';
import notificationsRouter from './routes/notifications';
import requireAuth from './middleware/requireAuth';
import path from 'path';
import fs from 'fs';
import prisma from './lib/prisma';

const app = express();

// Disable ETag to prevent conditional GET 304 responses for dynamic endpoints like CSV export
app.set('etag', false);

app.use(
  cors({
    origin: true, // reflect request origin
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept'],
    exposedHeaders: ['Content-Disposition'],
    maxAge: 600,
  })
);
app.use(express.json());

// Static serving of uploaded files under /uploads
const uploadDir = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
app.use('/uploads', express.static(uploadDir));

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

if (!process.env.JWT_SECRET) {
  // eslint-disable-next-line no-console
  console.error('Missing JWT_SECRET in environment. Exiting.');
  process.exit(1);
}

app.use('/auth', authRouter);
app.use('/patients', patientsRouter);
app.use('/doctors', doctorsRouter);
app.use('/appointments', appointmentsRouter);
app.use('/encounters', encountersRouter);
app.use('/prescriptions', prescriptionsRouter);
app.use('/inventory', inventoryRouter);
app.use('/invoices', invoicesRouter);
app.use('/notifications', notificationsRouter);

app.get('/me', requireAuth(), async (req, res) => {
  try {
    const userRow = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, email: true, role: true },
    });
    if (!userRow) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (userRow.role === 'DOCTOR') {
      const doctor = await prisma.doctor.findFirst({
        where: { userId: userRow.id },
        select: { id: true, name: true },
      });
      return res.status(200).json({
        id: userRow.id,
        role: userRow.role,
        email: userRow.email,
        ...(doctor?.name ? { name: doctor.name } : {}),
        ...(doctor?.id ? { doctorId: doctor.id } : {}),
      });
    }
    if (userRow.role === 'PATIENT') {
      const patient = await prisma.patient.findFirst({
        where: { userId: userRow.id },
        select: { id: true, name: true, email: true },
      });
      return res.status(200).json({
        id: userRow.id,
        role: userRow.role,
        email: userRow.email,
        ...(patient?.name ? { name: patient.name } : {}),
        ...(patient?.id ? { patientId: patient.id } : {}),
      });
    }
    return res.status(200).json({
      id: userRow.id,
      role: userRow.role,
      email: userRow.email,
    });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

const port = Number(process.env.API_PORT) || 4000;

app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`API listening on http://localhost:${port}`);
});

