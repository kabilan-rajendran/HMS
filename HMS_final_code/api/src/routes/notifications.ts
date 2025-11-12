import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { sendMail } from '../lib/mailer';
import requireAuth from '../middleware/requireAuth';

const router = Router();

// POST /notifications/reminder/appointment/:appointmentId — ADMIN, DOCTOR
router.post(
  '/reminder/appointment/:appointmentId',
  requireAuth(['ADMIN', 'DOCTOR']),
  async (req, res) => {
    const paramSchema = z.object({
      appointmentId: z.coerce.number().int().positive(),
    });
    const parsed = paramSchema.safeParse(req.params);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    }
    const { appointmentId } = parsed.data;

    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        select: {
          id: true,
          startDateTime: true,
          patient: { select: { id: true, name: true, email: true } },
          doctor: { select: { id: true, name: true } },
        },
      });
      if (!appt) {
        return res.status(404).json({ error: 'Appointment not found' });
      }

      const when = appt.startDateTime ? new Date(appt.startDateTime).toLocaleString() : '';
      const patientName = appt.patient?.name ?? `Patient #${appt.patient?.id ?? ''}`.trim();
      const doctorName = appt.doctor?.name ?? `Doctor #${appt.doctor?.id ?? ''}`.trim();
      const payload = {
        appointmentId,
        message: `Reminder: Appointment #${appointmentId}`,
        patientId: appt.patient?.id,
        doctorId: appt.doctor?.id,
        startDateTime: appt.startDateTime,
      };

      // eslint-disable-next-line no-console
      console.log('SENT APPOINTMENT_REMINDER', payload);

      // Attempt email send if patient has an email and SMTP is configured
      let delivered = false;
      if (appt.patient?.email) {
        const subject = `Appointment Reminder - ${when}`;
        const text = `Hello ${patientName},

This is a reminder for your appointment.

Doctor: ${doctorName}
Date/Time: ${when}
Appointment ID: ${appointmentId}

Thank you,
HMS`;
        try {
          const result = await sendMail(appt.patient.email, subject, text);
          delivered = !!result.ok;
        } catch {
          delivered = false;
        }
      }

      const created = await prisma.notification.create({
        data: {
          type: 'APPOINTMENT_REMINDER',
          payloadJson: JSON.stringify(payload),
          delivered,
        },
        select: {
          id: true,
          type: true,
          payloadJson: true,
          delivered: true,
          createdAt: true,
        },
      });

      return res.status(201).json(created);
    } catch (_err) {
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// GET /notifications — ADMIN, DOCTOR
router.get('/', requireAuth(['ADMIN', 'DOCTOR']), async (req, res) => {
  const querySchema = z.object({
    type: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  });
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { type, limit, offset } = parsed.data;

  try {
    const where: any = {};
    if (type) where.type = type;

    const [total, data] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        take: limit,
        skip: offset,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          type: true,
          payloadJson: true,
          delivered: true,
          createdAt: true,
        },
      }),
    ]);

    return res.status(200).json({ data, meta: { total, limit, offset } });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;






