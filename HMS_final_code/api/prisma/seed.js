// ESM module because package.json has "type": "module"
// Default DATABASE_URL for local SQLite if not provided
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./dev.db';
}
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  // Users (one per role)
  const passwordHash = await bcrypt.hash('Password123!', 10);

  const admin = await prisma.user.upsert({
    where: { email: 'admin@hms.test' },
    update: {},
    create: { email: 'admin@hms.test', passwordHash, role: 'ADMIN' },
  });

  const doctorUser = await prisma.user.upsert({
    where: { email: 'doctor@hms.test' },
    update: {},
    create: { email: 'doctor@hms.test', passwordHash, role: 'DOCTOR' },
  });

  const pharmacy = await prisma.user.upsert({
    where: { email: 'pharmacy@hms.test' },
    update: {},
    create: { email: 'pharmacy@hms.test', passwordHash, role: 'PHARMACY' },
  });

  const billing = await prisma.user.upsert({
    where: { email: 'billing@hms.test' },
    update: {},
    create: { email: 'billing@hms.test', passwordHash, role: 'BILLING' },
  });

  const patientUser = await prisma.user.upsert({
    where: { email: 'patient@hms.test' },
    update: {},
    create: { email: 'patient@hms.test', passwordHash, role: 'PATIENT' },
  });
  const chandraUser = await prisma.user.upsert({
    where: { email: 'chandra@hms.test' },
    update: {},
    create: { email: 'chandra@hms.test', passwordHash, role: 'PATIENT' },
  });

  // Helpers to avoid duplicates on reseed (no unique index on Doctor/Patient)
  async function ensureDoctor(data) {
    const existing = await prisma.doctor.findFirst({
      where: { name: data.name, department: data.department, specialty: data.specialty },
    });
    if (existing) return existing;
    return prisma.doctor.create({ data });
  }

  async function ensurePatient(data) {
    const existing = await prisma.patient.findFirst({ where: { email: data.email } });
    if (existing) return existing;
    return prisma.patient.create({ data });
  }

  async function ensureAvailability(doctorId, dayOfWeek, startTime, endTime, slotMinutes) {
    const existing = await prisma.availability.findFirst({
      where: { doctorId, dayOfWeek, startTime, endTime },
    });
    if (existing) return existing;
    return prisma.availability.create({
      data: { doctorId, dayOfWeek, startTime, endTime, slotMinutes },
    });
  }

  async function ensureAppointment(data) {
    const existing = await prisma.appointment.findFirst({
      where: { doctorId: data.doctorId, startDateTime: data.startDateTime },
    });
    if (existing) return existing;
    return prisma.appointment.create({ data });
  }

  async function ensureInventory(data) {
    const existing = await prisma.inventory.findFirst({
      where: { lot: data.lot },
    });
    if (existing) return existing;
    return prisma.inventory.create({ data });
  }

  // (Reverted) no invoice helper; keep minimal invoice sample only

  async function ensurePrescription({ patientId, doctorId, items, status }) {
    const itemsJson = JSON.stringify(items);
    const existing = await prisma.prescription.findFirst({
      where: { patientId, doctorId, itemsJson, status },
    });
    if (existing) return existing;
    return prisma.prescription.create({
      data: { patientId, doctorId, itemsJson, status },
    });
  }

  function computeInvoiceTotals(items, taxRate) {
    const subtotal = items.reduce((sum, it) => sum + Number(it.qty || 0) * Number(it.unitPrice || 0), 0);
    const tax = subtotal * (Number(taxRate) || 0);
    const total = subtotal + tax;
    return { subtotal, tax, total };
  }

  async function ensureInvoice({ patientId, items, taxRate = 0.08, status = 'SENT', createdAt }) {
    const totals = computeInvoiceTotals(items, taxRate);
    // Try to avoid duplicates by matching on patient, total and day
    const dayKey = createdAt ? new Date(createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    const existing = await prisma.invoice.findFirst({
      where: {
        patientId,
        total: totals.total,
        createdAt: {
          gte: new Date(`${dayKey}T00:00:00.000Z`),
          lt: new Date(`${dayKey}T23:59:59.999Z`),
        },
      },
    });
    if (existing) return existing;
    return prisma.invoice.create({
      data: {
        patientId,
        itemsJson: JSON.stringify(items),
        subtotal: totals.subtotal,
        tax: totals.tax,
        total: totals.total,
        status,
        ...(createdAt ? { createdAt: new Date(createdAt) } : {}),
      },
    });
  }

  // De-duplication utilities (reassign references, then delete)
  async function dedupeDoctors() {
    const doctors = await prisma.doctor.findMany();
    const groups = new Map();
    for (const d of doctors) {
      const key = `${d.name}||${d.department}||${d.specialty}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    for (const [, list] of groups) {
      if (list.length <= 1) continue;
      list.sort((a, b) => a.id - b.id);
      const canonical = list[0];
      const dups = list.slice(1);
      for (const dup of dups) {
        await prisma.$transaction(async (tx) => {
          await tx.availability.updateMany({ where: { doctorId: dup.id }, data: { doctorId: canonical.id } });
          await tx.appointment.updateMany({ where: { doctorId: dup.id }, data: { doctorId: canonical.id } });
          await tx.encounter.updateMany({ where: { doctorId: dup.id }, data: { doctorId: canonical.id } });
          await tx.prescription.updateMany({ where: { doctorId: dup.id }, data: { doctorId: canonical.id } });
          await tx.doctor.delete({ where: { id: dup.id } });
        });
      }
    }
  }

  async function dedupePatients() {
    const patients = await prisma.patient.findMany();
    // Group by email primarily; if missing email, group by name+dob+phone
    const groups = new Map();
    for (const p of patients) {
      const key =
        (p.email && p.email.trim().toLowerCase()) ||
        `${p.name}||${new Date(p.dob).toISOString().slice(0, 10)}||${p.phone}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    for (const [, list] of groups) {
      if (list.length <= 1) continue;
      list.sort((a, b) => a.id - b.id);
      const canonical = list[0];
      const dups = list.slice(1);
      for (const dup of dups) {
        await prisma.$transaction(async (tx) => {
          await tx.appointment.updateMany({ where: { patientId: dup.id }, data: { patientId: canonical.id } });
          await tx.encounter.updateMany({ where: { patientId: dup.id }, data: { patientId: canonical.id } });
          await tx.prescription.updateMany({ where: { patientId: dup.id }, data: { patientId: canonical.id } });
          await tx.invoice.updateMany({ where: { patientId: dup.id }, data: { patientId: canonical.id } });
          await tx.patient.delete({ where: { id: dup.id } });
        });
      }
    }
  }

  async function dedupeInventory() {
    const items = await prisma.inventory.findMany();
    // First, group by lot (strong identifier)
    const byLot = new Map();
    for (const it of items) {
      const key = it.lot;
      if (!byLot.has(key)) byLot.set(key, []);
      byLot.get(key).push(it);
    }
    for (const [, list] of byLot) {
      if (list.length <= 1) continue;
      list.sort((a, b) => a.id - b.id);
      const canonical = list[0];
      const dups = list.slice(1);
      // Merge quantities for same lot
      const extraQty = dups.reduce((sum, r) => sum + (r.qtyOnHand || 0), 0);
      await prisma.$transaction(async (tx) => {
        await tx.inventory.update({
          where: { id: canonical.id },
          data: { qtyOnHand: canonical.qtyOnHand + extraQty },
        });
        for (const dup of dups) {
          await tx.inventory.delete({ where: { id: dup.id } });
        }
      });
    }
  }

  async function dedupePrescriptions() {
    // Remove exact duplicates by (patientId, doctorId, itemsJson, status) keeping lowest id
    const all = await prisma.prescription.findMany({
      select: { id: true, patientId: true, doctorId: true, itemsJson: true, status: true, createdAt: true },
      orderBy: { id: 'asc' },
    });
    const seen = new Map(); // key -> id to keep
    const toDelete = [];
    for (const p of all) {
      const key = `${p.patientId}::${p.doctorId}::${p.itemsJson}::${p.status}`;
      if (!seen.has(key)) {
        seen.set(key, p.id);
      } else {
        toDelete.push(p.id);
      }
    }
    if (toDelete.length > 0) {
      await prisma.prescription.deleteMany({ where: { id: { in: toDelete } } });
    }
    // Cap per-patient to latest 6 by id (remove older overflow)
    const byPatient = new Map();
    for (const p of await prisma.prescription.findMany({ orderBy: { id: 'desc' } })) {
      if (!byPatient.has(p.patientId)) byPatient.set(p.patientId, []);
      byPatient.get(p.patientId).push(p.id);
    }
    const overflow = [];
    for (const [, ids] of byPatient) {
      if (ids.length > 6) {
        overflow.push(...ids.slice(6)); // keep newest 6
      }
    }
    if (overflow.length > 0) {
      await prisma.prescription.deleteMany({ where: { id: { in: overflow } } });
    }
  }

  async function dedupeInvoices() {
    // Remove exact duplicates (same patientId, total, created day)
    const all = await prisma.invoice.findMany({
      select: { id: true, patientId: true, total: true, createdAt: true },
      orderBy: { id: 'asc' },
    });
    const keyFor = (row) => {
      const day = new Date(row.createdAt).toISOString().slice(0, 10);
      return `${row.patientId}::${day}::${Number(row.total).toFixed(2)}`;
    };
    const seen = new Map();
    const toDelete = [];
    for (const inv of all) {
      const key = keyFor(inv);
      if (!seen.has(key)) {
        seen.set(key, inv.id);
      } else {
        toDelete.push(inv.id);
      }
    }
    if (toDelete.length > 0) {
      await prisma.invoice.deleteMany({ where: { id: { in: toDelete } } });
    }
    // Cap Alice Johnson invoices to the latest 3; others to latest 6
    const grouped = new Map();
    const allByCreatedDesc = await prisma.invoice.findMany({ orderBy: { createdAt: 'desc' } });
    for (const inv of allByCreatedDesc) {
      if (!grouped.has(inv.patientId)) grouped.set(inv.patientId, []);
      grouped.get(inv.patientId).push(inv.id);
    }
    const alice = await prisma.patient.findFirst({ where: { email: 'alice@example.com' }, select: { id: true } });
    const overflow = [];
    for (const [patientId, ids] of grouped.entries()) {
      const limit = alice && patientId === alice.id ? 3 : 6;
      if (ids.length > limit) overflow.push(...ids.slice(limit));
    }
    if (overflow.length > 0) {
      await prisma.invoice.deleteMany({ where: { id: { in: overflow } } });
    }
  }

  // Run de-dup first to clean the current dataset
  await dedupeDoctors();
  await dedupePatients();
  await dedupeInventory();

  // Doctors (expanded, unique names and specialties)
  // Create individual doctor users and link to Doctor rows
  const drSmithUser = await prisma.user.upsert({
    where: { email: 'john.smith@hms.test' },
    update: {},
    create: { email: 'john.smith@hms.test', passwordHash, role: 'DOCTOR' },
  });
  const drLeeUser = await prisma.user.upsert({
    where: { email: 'emily.lee@hms.test' },
    update: {},
    create: { email: 'emily.lee@hms.test', passwordHash, role: 'DOCTOR' },
  });
  const drPatelUser = await prisma.user.upsert({
    where: { email: 'raj.patel@hms.test' },
    update: {},
    create: { email: 'raj.patel@hms.test', passwordHash, role: 'DOCTOR' },
  });
  const drGarciaUser = await prisma.user.upsert({
    where: { email: 'sophia.garcia@hms.test' },
    update: {},
    create: { email: 'sophia.garcia@hms.test', passwordHash, role: 'DOCTOR' },
  });
  const drChenUser = await prisma.user.upsert({
    where: { email: 'michael.chen@hms.test' },
    update: {},
    create: { email: 'michael.chen@hms.test', passwordHash, role: 'DOCTOR' },
  });

  const drSmith = await ensureDoctor({
    userId: drSmithUser.id,
    name: 'Dr. John Smith',
    department: 'Cardiology',
    specialty: 'Interventional Cardiology',
  });
  const drLee = await ensureDoctor({
    userId: drLeeUser.id,
    name: 'Dr. Emily Lee',
    department: 'Pediatrics',
    specialty: 'General Pediatrics',
  });
  const drPatel = await ensureDoctor({
    userId: drPatelUser.id,
    name: 'Dr. Raj Patel',
    department: 'Neurology',
    specialty: 'Epileptology',
  });
  const drGarcia = await ensureDoctor({
    userId: drGarciaUser.id,
    name: 'Dr. Sophia Garcia',
    department: 'Dermatology',
    specialty: 'Cosmetic Dermatology',
  });
  const drChen = await ensureDoctor({
    userId: drChenUser.id,
    name: 'Dr. Michael Chen',
    department: 'Orthopedics',
    specialty: 'Sports Medicine',
  });

  // Also link the generic doctor account to Dr. John Smith to support legacy login
  await prisma.doctor.update({
    where: { id: drSmith.id },
    data: { userId: doctorUser.id },
  });
  const drMartinez = await ensureDoctor({
    name: 'Dr. Olivia Martinez',
    department: 'Oncology',
    specialty: 'Medical Oncology',
  });
  const drKim = await ensureDoctor({
    name: 'Dr. Daniel Kim',
    department: 'Gastroenterology',
    specialty: 'Hepatology',
  });
  const drNguyen = await ensureDoctor({
    name: 'Dr. Hannah Nguyen',
    department: 'Endocrinology',
    specialty: 'Diabetes & Metabolism',
  });
  const drThompson = await ensureDoctor({
    name: 'Dr. William Thompson',
    department: 'Nephrology',
    specialty: 'Transplant Nephrology',
  });
  const drRobinson = await ensureDoctor({
    name: 'Dr. Ava Robinson',
    department: 'Pulmonology',
    specialty: 'Sleep Medicine',
  });
  // More doctors
  const drLopez = await ensureDoctor({
    name: 'Dr. Mateo Lopez',
    department: 'Ophthalmology',
    specialty: 'Glaucoma',
  });
  const drWilson = await ensureDoctor({
    name: 'Dr. Grace Wilson',
    department: 'Rheumatology',
    specialty: 'Autoimmune Disorders',
  });
  const drDavis = await ensureDoctor({
    name: 'Dr. Noah Davis',
    department: 'Urology',
    specialty: 'Endourology',
  });
  const drWhite = await ensureDoctor({
    name: 'Dr. Lily White',
    department: 'Obstetrics & Gynecology',
    specialty: 'Maternal-Fetal Medicine',
  });
  const drHarris = await ensureDoctor({
    name: 'Dr. James Harris',
    department: 'Psychiatry',
    specialty: 'Child & Adolescent',
  });
  const drBaker = await ensureDoctor({
    name: 'Dr. Zoe Baker',
    department: 'Allergy & Immunology',
    specialty: 'Clinical Immunology',
  });
  const drClark = await ensureDoctor({
    name: 'Dr. Henry Clark',
    department: 'Hematology',
    specialty: 'Benign Hematology',
  });
  const drYoung = await ensureDoctor({
    name: 'Dr. Mia Young',
    department: 'Infectious Disease',
    specialty: 'HIV Medicine',
  });
  const drKing = await ensureDoctor({
    name: 'Dr. Jacob King',
    department: 'Radiology',
    specialty: 'Interventional Radiology',
  });
  const drWright = await ensureDoctor({
    name: 'Dr. Ella Wright',
    department: 'Anesthesiology',
    specialty: 'Cardiac Anesthesia',
  });

  // Patients
  const patientAlice = await ensurePatient({
    userId: patientUser.id,
    name: 'Alice Johnson',
    dob: new Date('1990-05-15'),
    phone: '555-0100',
    email: 'alice@example.com',
    insuranceJson: JSON.stringify({ provider: 'Acme Health', plan: 'Gold' }),
  });

  const patientBob = await ensurePatient({
    name: 'Bob Williams',
    dob: new Date('1985-10-20'),
    phone: '555-0101',
    email: 'bob@example.com',
    insuranceJson: JSON.stringify({ provider: 'WellCare', plan: 'Standard' }),
  });
  const patientCharlie = await ensurePatient({
    name: 'Charlie Brown',
    dob: new Date('1977-03-11'),
    phone: '555-0102',
    email: 'charlie@example.com',
    insuranceJson: JSON.stringify({ provider: 'GoodHealth', plan: 'Silver' }),
  });
  const patientDiana = await ensurePatient({
    name: 'Diana Prince',
    dob: new Date('1988-12-09'),
    phone: '555-0103',
    email: 'diana@example.com',
    insuranceJson: JSON.stringify({ provider: 'ShieldCare', plan: 'Platinum' }),
  });
  const patientEthan = await ensurePatient({
    name: 'Ethan Hunt',
    dob: new Date('1982-07-21'),
    phone: '555-0104',
    email: 'ethan@example.com',
    insuranceJson: JSON.stringify({ provider: 'Mission Health', plan: 'Standard' }),
  });
  const patientFiona = await ensurePatient({
    name: 'Fiona Gallagher',
    dob: new Date('1995-04-02'),
    phone: '555-0105',
    email: 'fiona@example.com',
    insuranceJson: JSON.stringify({ provider: 'NorthStar', plan: 'Bronze' }),
  });
  const patientChandra = await ensurePatient({
    userId: chandraUser.id,
    name: 'Chandra Sekar',
    dob: new Date('1991-02-11'),
    phone: '555-0126',
    email: 'chandra@example.com',
    insuranceJson: JSON.stringify({ provider: 'Acme Health', plan: 'Gold' }),
  });
  // More patients (unique emails)
  const morePatients = [
    { name: 'George Miller', dob: '1979-02-17', phone: '555-0106', email: 'george@example.com', insurance: { provider: 'WellCare', plan: 'Gold' } },
    { name: 'Hannah Scott', dob: '1992-11-03', phone: '555-0107', email: 'hannah@example.com', insurance: { provider: 'Acme Health', plan: 'Silver' } },
    { name: 'Ian Wright', dob: '1981-06-28', phone: '555-0108', email: 'ian@example.com', insurance: { provider: 'NorthStar', plan: 'Bronze' } },
    { name: 'Julia Adams', dob: '1989-09-14', phone: '555-0109', email: 'julia@example.com', insurance: { provider: 'ShieldCare', plan: 'Platinum' } },
    { name: 'Kevin Turner', dob: '1975-01-05', phone: '555-0110', email: 'kevin@example.com', insurance: { provider: 'GoodHealth', plan: 'Standard' } },
    { name: 'Laura Bennett', dob: '1996-07-22', phone: '555-0111', email: 'laura@example.com', insurance: { provider: 'Acme Health', plan: 'Standard' } },
    { name: 'Mark Collins', dob: '1983-12-30', phone: '555-0112', email: 'mark@example.com', insurance: { provider: 'WellCare', plan: 'Bronze' } },
    { name: 'Natalie Reed', dob: '1991-03-08', phone: '555-0113', email: 'natalie@example.com', insurance: { provider: 'NorthStar', plan: 'Gold' } },
    { name: 'Oscar Perez', dob: '1986-08-19', phone: '555-0114', email: 'oscar@example.com', insurance: { provider: 'Mission Health', plan: 'Silver' } },
    { name: 'Paula Rivera', dob: '1993-04-27', phone: '555-0115', email: 'paula@example.com', insurance: { provider: 'GoodHealth', plan: 'Platinum' } },
    { name: 'Quentin Brooks', dob: '1978-10-12', phone: '555-0116', email: 'quentin@example.com', insurance: { provider: 'ShieldCare', plan: 'Gold' } },
    { name: 'Rachel Cox', dob: '1997-05-06', phone: '555-0117', email: 'rachel@example.com', insurance: { provider: 'Acme Health', plan: 'Bronze' } },
    { name: 'Samuel Diaz', dob: '1984-02-23', phone: '555-0118', email: 'samuel@example.com', insurance: { provider: 'WellCare', plan: 'Silver' } },
    { name: 'Tina Edwards', dob: '1990-11-11', phone: '555-0119', email: 'tina@example.com', insurance: { provider: 'NorthStar', plan: 'Standard' } },
    { name: 'Umar Farouk', dob: '1987-07-09', phone: '555-0120', email: 'umar@example.com', insurance: { provider: 'Mission Health', plan: 'Gold' } },
    { name: 'Vera Gomez', dob: '1994-01-18', phone: '555-0121', email: 'vera@example.com', insurance: { provider: 'GoodHealth', plan: 'Standard' } },
    { name: 'Walter Hayes', dob: '1980-09-01', phone: '555-0122', email: 'walter@example.com', insurance: { provider: 'ShieldCare', plan: 'Bronze' } },
    { name: 'Xenia Ivanova', dob: '1992-03-29', phone: '555-0123', email: 'xenia@example.com', insurance: { provider: 'Acme Health', plan: 'Gold' } },
    { name: 'Yara Khalid', dob: '1985-06-16', phone: '555-0124', email: 'yara@example.com', insurance: { provider: 'WellCare', plan: 'Platinum' } },
    { name: 'Zane Lewis', dob: '1993-08-25', phone: '555-0125', email: 'zane@example.com', insurance: { provider: 'NorthStar', plan: 'Silver' } },
  ];
  for (const p of morePatients) {
    await ensurePatient({
      name: p.name,
      dob: new Date(p.dob),
      phone: p.phone,
      email: p.email,
      insuranceJson: JSON.stringify(p.insurance),
    });
  }

  // Inventory
  await ensureInventory({
    drugName: 'Amoxicillin',
    strength: '500mg',
    form: 'Capsule',
    lot: 'AMX-2401',
    expiry: new Date('2026-01-01'),
    qtyOnHand: 500,
    reorderLevel: 100,
  });
  await ensureInventory({
    drugName: 'Ibuprofen',
    strength: '200mg',
    form: 'Tablet',
    lot: 'IBU-2390',
    expiry: new Date('2027-06-01'),
    qtyOnHand: 1000,
    reorderLevel: 200,
  });
  // More inventory (unique lots)
  const moreInventory = [
    { drugName: 'Paracetamol', strength: '500mg', form: 'Tablet', lot: 'PCM-1101', expiry: '2027-12-01', qtyOnHand: 1500, reorderLevel: 300 },
    { drugName: 'Azithromycin', strength: '250mg', form: 'Tablet', lot: 'AZI-3312', expiry: '2026-08-01', qtyOnHand: 400, reorderLevel: 80 },
    { drugName: 'Metformin', strength: '500mg', form: 'Tablet', lot: 'MET-7744', expiry: '2028-01-01', qtyOnHand: 800, reorderLevel: 160 },
    { drugName: 'Atorvastatin', strength: '20mg', form: 'Tablet', lot: 'ATO-9821', expiry: '2027-03-01', qtyOnHand: 600, reorderLevel: 120 },
    { drugName: 'Amoxicillin-Clavulanate', strength: '875/125mg', form: 'Tablet', lot: 'AMC-5522', expiry: '2026-11-01', qtyOnHand: 350, reorderLevel: 70 },
    { drugName: 'Losartan', strength: '50mg', form: 'Tablet', lot: 'LOS-6611', expiry: '2028-05-01', qtyOnHand: 700, reorderLevel: 140 },
    { drugName: 'Omeprazole', strength: '20mg', form: 'Capsule', lot: 'OME-4419', expiry: '2027-01-01', qtyOnHand: 900, reorderLevel: 180 },
    { drugName: 'Levothyroxine', strength: '100mcg', form: 'Tablet', lot: 'LEVO-7788', expiry: '2028-07-01', qtyOnHand: 500, reorderLevel: 100 },
    { drugName: 'Amlodipine', strength: '5mg', form: 'Tablet', lot: 'AML-3355', expiry: '2027-09-01', qtyOnHand: 950, reorderLevel: 190 },
    { drugName: 'Insulin Glargine', strength: '100U/mL', form: 'Injection', lot: 'INS-2201', expiry: '2026-04-01', qtyOnHand: 300, reorderLevel: 60 },
  ];
  for (const d of moreInventory) {
    await ensureInventory({
      drugName: d.drugName,
      strength: d.strength,
      form: d.form,
      lot: d.lot,
      expiry: new Date(`${d.expiry}T00:00:00Z`),
      qtyOnHand: d.qtyOnHand,
      reorderLevel: d.reorderLevel,
    });
  }

  // Availability
  await ensureAvailability(drSmith.id, 1, '09:00', '12:00', 30);
  await ensureAvailability(drSmith.id, 3, '13:00', '17:00', 30);
  await ensureAvailability(drLee.id, 2, '10:00', '14:00', 20);
  // Add schedules for new doctors (Mon/Wed or Tue/Thu alternating)
  await ensureAvailability(drPatel.id, 1, '09:30', '12:30', 30);
  await ensureAvailability(drPatel.id, 3, '14:00', '17:00', 30);
  await ensureAvailability(drGarcia.id, 2, '08:00', '12:00', 20);
  await ensureAvailability(drGarcia.id, 4, '13:00', '16:00', 20);
  await ensureAvailability(drChen.id, 1, '10:00', '13:00', 30);
  await ensureAvailability(drChen.id, 3, '09:00', '11:00', 30);
  await ensureAvailability(drMartinez.id, 2, '11:00', '15:00', 30);
  await ensureAvailability(drMartinez.id, 4, '09:00', '12:00', 30);
  await ensureAvailability(drKim.id, 1, '08:30', '12:30', 30);
  await ensureAvailability(drKim.id, 3, '13:30', '16:30', 30);
  await ensureAvailability(drNguyen.id, 2, '09:00', '12:00', 20);
  await ensureAvailability(drNguyen.id, 5, '09:00', '12:00', 20);
  await ensureAvailability(drThompson.id, 1, '13:00', '17:00', 30);
  await ensureAvailability(drThompson.id, 3, '09:00', '12:00', 30);
  await ensureAvailability(drRobinson.id, 2, '08:00', '11:00', 30);
  await ensureAvailability(drRobinson.id, 4, '13:00', '16:00', 30);

  // Appointment
  function addDays(date, days) {
    const d = new Date(date);
    d.setUTCDate(d.getUTCDate() + days);
    return d;
  }
  function atTimeUTC(date, hh, mm) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hh, mm, 0, 0));
  }
  const tomorrow = addDays(new Date(), 1);
  const inTwoDays = addDays(new Date(), 2);
  const inThreeDays = addDays(new Date(), 3);
  const inFourDays = addDays(new Date(), 4);
  const today = new Date();

  const appointment = await ensureAppointment({
    patientId: patientAlice.id,
    doctorId: drSmith.id,
    startDateTime: atTimeUTC(tomorrow, 9, 0),
    endDateTime: atTimeUTC(tomorrow, 9, 30),
    status: 'BOOKED',
    notes: 'Initial consultation',
  });
  await ensureAppointment({
    patientId: patientBob.id,
    doctorId: drLee.id,
    startDateTime: atTimeUTC(inTwoDays, 10, 0),
    endDateTime: atTimeUTC(inTwoDays, 10, 20),
    status: 'BOOKED',
    notes: 'Pediatric follow-up',
  });
  await ensureAppointment({
    patientId: patientCharlie.id,
    doctorId: drPatel.id,
    startDateTime: atTimeUTC(inThreeDays, 9, 30),
    endDateTime: atTimeUTC(inThreeDays, 10, 0),
    status: 'BOOKED',
    notes: 'Neurology consult',
  });
  await ensureAppointment({
    patientId: patientDiana.id,
    doctorId: drGarcia.id,
    startDateTime: atTimeUTC(inFourDays, 8, 0),
    endDateTime: atTimeUTC(inFourDays, 8, 20),
    status: 'BOOKED',
    notes: 'Dermatology skin check',
  });
  await ensureAppointment({
    patientId: patientEthan.id,
    doctorId: drChen.id,
    startDateTime: atTimeUTC(inTwoDays, 10, 0),
    endDateTime: atTimeUTC(inTwoDays, 10, 30),
    status: 'BOOKED',
    notes: 'Sports injury evaluation',
  });
  await ensureAppointment({
    patientId: patientFiona.id,
    doctorId: drMartinez.id,
    startDateTime: atTimeUTC(inThreeDays, 11, 0),
    endDateTime: atTimeUTC(inThreeDays, 11, 30),
    status: 'BOOKED',
    notes: 'Oncology follow-up',
  });
  // Chandra upcoming appt with Dr. Garcia in 2 days 9:00
  await ensureAppointment({
    patientId: patientChandra.id,
    doctorId: drGarcia.id,
    startDateTime: atTimeUTC(inTwoDays, 9, 0),
    endDateTime: atTimeUTC(inTwoDays, 9, 20),
    status: 'BOOKED',
    notes: 'Dermatology evaluation',
  });

  // Today appointments for doctors (to show in their portal)
  await ensureAppointment({
    patientId: patientAlice.id,
    doctorId: drSmith.id,
    startDateTime: atTimeUTC(today, 10, 0),
    endDateTime: atTimeUTC(today, 10, 30),
    status: 'BOOKED',
    notes: 'Today check-up',
  });
  await ensureAppointment({
    patientId: patientBob.id,
    doctorId: drLee.id,
    startDateTime: atTimeUTC(today, 11, 0),
    endDateTime: atTimeUTC(today, 11, 20),
    status: 'BOOKED',
    notes: 'Today pediatrics visit',
  });
  await ensureAppointment({
    patientId: patientCharlie.id,
    doctorId: drPatel.id,
    startDateTime: atTimeUTC(today, 9, 30),
    endDateTime: atTimeUTC(today, 10, 0),
    status: 'BOOKED',
    notes: 'Today neuro consult',
  });
  await ensureAppointment({
    patientId: patientDiana.id,
    doctorId: drGarcia.id,
    startDateTime: atTimeUTC(today, 14, 0),
    endDateTime: atTimeUTC(today, 14, 20),
    status: 'BOOKED',
    notes: 'Today derm follow-up',
  });
  await ensureAppointment({
    patientId: patientEthan.id,
    doctorId: drChen.id,
    startDateTime: atTimeUTC(today, 15, 0),
    endDateTime: atTimeUTC(today, 15, 30),
    status: 'BOOKED',
    notes: 'Today ortho review',
  });

  // Encounter
  await prisma.encounter.create({
    data: {
      patientId: patientAlice.id,
      doctorId: drSmith.id,
      date: new Date(),
      vitalsJson: JSON.stringify({ bp: '120/80', hr: 70 }),
      notes: 'Routine checkup',
      staffOnly: false,
      filePath: null,
    },
  });
  // Chandra current treatment encounter
  await prisma.encounter.create({
    data: {
      patientId: patientChandra.id,
      doctorId: drGarcia.id,
      date: new Date(),
      vitalsJson: JSON.stringify({ bp: '118/76', hr: 72 }),
      notes: 'Undergoing topical therapy; follow-up in 2 weeks',
      staffOnly: false,
      filePath: null,
    },
  });

  // Prescription
  await ensurePrescription({
    patientId: patientAlice.id,
    doctorId: drSmith.id,
    items: [{ drugName: 'Amoxicillin', sig: '500mg TID x 7d', qty: 21 }],
    status: 'SIGNED',
  });
  // Chandra prescription
  await ensurePrescription({
    patientId: patientChandra.id,
    doctorId: drGarcia.id,
    items: [
      { drugName: 'Hydrocortisone Cream', sig: 'Apply BID', qty: 1 },
      { drugName: 'Cetirizine', sig: '10mg PO daily', qty: 30 },
    ],
    status: 'SENT',
  });

  // Additional prescriptions across different patients and doctors
  await ensurePrescription({
    patientId: patientBob.id,
    doctorId: drLee.id,
    items: [{ drugName: 'Ibuprofen', sig: '200mg PO q6h PRN', qty: 24 }],
    status: 'SENT',
  });
  await ensurePrescription({
    patientId: patientCharlie.id,
    doctorId: drPatel.id,
    items: [{ drugName: 'Topiramate', sig: '50mg PO BID', qty: 60 }],
    status: 'SIGNED',
  });
  await ensurePrescription({
    patientId: patientDiana.id,
    doctorId: drGarcia.id,
    items: [
      { drugName: 'Clobetasol', sig: 'Apply thin layer daily', qty: 1 },
      { drugName: 'Doxycycline', sig: '100mg PO BID x7d', qty: 14 },
    ],
    status: 'SENT',
  });
  await ensurePrescription({
    patientId: patientEthan.id,
    doctorId: drChen.id,
    items: [{ drugName: 'Naproxen', sig: '500mg PO BID with food', qty: 20 }],
    status: 'SIGNED',
  });
  await ensurePrescription({
    patientId: patientFiona.id,
    doctorId: drMartinez.id,
    items: [{ drugName: 'Ondansetron', sig: '4mg PO q8h PRN nausea', qty: 12 }],
    status: 'SENT',
  });

  // More diverse prescriptions for additional patients (ensure they exist)
  const patientGeorge = await prisma.patient.findFirst({ where: { email: 'george@example.com' } });
  const patientHannah = await prisma.patient.findFirst({ where: { email: 'hannah@example.com' } });
  const patientIan = await prisma.patient.findFirst({ where: { email: 'ian@example.com' } });
  const patientJulia = await prisma.patient.findFirst({ where: { email: 'julia@example.com' } });
  const patientKevin = await prisma.patient.findFirst({ where: { email: 'kevin@example.com' } });

  if (patientGeorge) {
    await ensurePrescription({
      patientId: patientGeorge.id,
      doctorId: drKim.id,
      items: [{ drugName: 'Omeprazole', sig: '20mg PO daily before breakfast', qty: 30 }],
      status: 'SENT',
    });
  }
  if (patientHannah) {
    await ensurePrescription({
      patientId: patientHannah.id,
      doctorId: drNguyen.id,
      items: [{ drugName: 'Metformin', sig: '500mg PO BID with meals', qty: 60 }],
      status: 'SIGNED',
    });
  }
  if (patientIan) {
    await ensurePrescription({
      patientId: patientIan.id,
      doctorId: drThompson.id,
      items: [{ drugName: 'Losartan', sig: '50mg PO daily', qty: 30 }],
      status: 'SENT',
    });
  }
  if (patientJulia) {
    await ensurePrescription({
      patientId: patientJulia.id,
      doctorId: drRobinson.id,
      items: [{ drugName: 'Albuterol Inhaler', sig: '2 puffs q6h PRN wheeze', qty: 1 }],
      status: 'SIGNED',
    });
  }
  if (patientKevin) {
    await ensurePrescription({
      patientId: patientKevin.id,
      doctorId: drLopez.id,
      items: [{ drugName: 'Timolol Ophthalmic', sig: '1 drop OU BID', qty: 1 }],
      status: 'SENT',
    });
  }

  // Final de-duplication to ensure variety and remove excessive rows per patient
  await dedupePrescriptions();

  // Invoices (diverse; prefer non-Alice to balance dataset)
  const todayISO = new Date().toISOString();
  const yesterdayISO = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const twoDaysAgoISO = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();

  // Keep a few for Alice
  await ensureInvoice({
    patientId: patientAlice.id,
    items: [
      { code: '99213', description: 'Consultation', qty: 1, unitPrice: 100.0 },
      { code: '80050', description: 'Lab work', qty: 1, unitPrice: 50.0 },
    ],
    taxRate: 0.08,
    status: 'SENT',
    createdAt: twoDaysAgoISO,
  });
  await ensureInvoice({
    patientId: patientAlice.id,
    items: [{ code: '93000', description: 'ECG', qty: 1, unitPrice: 80.0 }],
    taxRate: 0.08,
    status: 'PAID',
    createdAt: yesterdayISO,
  });

  // Bob, Charlie, Diana, Ethan, Fiona
  await ensureInvoice({
    patientId: patientBob.id,
    items: [{ code: '87880', description: 'Strep test', qty: 1, unitPrice: 35.0 }],
    taxRate: 0.05,
    status: 'SENT',
    createdAt: todayISO,
  });
  await ensureInvoice({
    patientId: patientCharlie.id,
    items: [
      { code: '99204', description: 'New patient consult', qty: 1, unitPrice: 180.0 },
      { code: '70551', description: 'MRI brain w/o contrast', qty: 1, unitPrice: 450.0 },
    ],
    taxRate: 0.0,
    status: 'SENT',
    createdAt: todayISO,
  });
  await ensureInvoice({
    patientId: patientDiana.id,
    items: [{ code: '11102', description: 'Skin lesion removal', qty: 2, unitPrice: 70.0 }],
    taxRate: 0.08,
    status: 'DRAFT',
    createdAt: yesterdayISO,
  });
  await ensureInvoice({
    patientId: patientEthan.id,
    items: [
      { code: '20610', description: 'Joint injection', qty: 1, unitPrice: 120.0 },
      { code: '97110', description: 'Therapeutic exercises', qty: 2, unitPrice: 45.0 },
    ],
    taxRate: 0.08,
    status: 'SENT',
    createdAt: todayISO,
  });
  await ensureInvoice({
    patientId: patientFiona.id,
    items: [{ code: '96413', description: 'Chemo infusion', qty: 1, unitPrice: 600.0 }],
    taxRate: 0.0,
    status: 'SENT',
    createdAt: twoDaysAgoISO,
  });

  // More invoices for expanded patients set
  const pick = async (email, fallbackId) => {
    const row = await prisma.patient.findFirst({ where: { email }, select: { id: true } });
    return row?.id ?? fallbackId;
  };
  const georgeId = await pick('george@example.com', patientBob.id);
  const hannahId = await pick('hannah@example.com', patientDiana.id);
  const ianId = await pick('ian@example.com', patientCharlie.id);
  const juliaId = await pick('julia@example.com', patientFiona.id);
  const kevinId = await pick('kevin@example.com', patientEthan.id);

  await ensureInvoice({
    patientId: georgeId,
    items: [{ code: '43235', description: 'Upper GI endoscopy', qty: 1, unitPrice: 320.0 }],
    taxRate: 0.0,
    status: 'SENT',
    createdAt: todayISO,
  });
  await ensureInvoice({
    patientId: hannahId,
    items: [{ code: '82962', description: 'Glucose monitoring', qty: 1, unitPrice: 25.0 }],
    taxRate: 0.0,
    status: 'PAID',
    createdAt: yesterdayISO,
  });
  await ensureInvoice({
    patientId: ianId,
    items: [{ code: '76700', description: 'Abdominal ultrasound', qty: 1, unitPrice: 220.0 }],
    taxRate: 0.0,
    status: 'SENT',
    createdAt: twoDaysAgoISO,
  });
  await ensureInvoice({
    patientId: juliaId,
    items: [{ code: '94010', description: 'Spirometry', qty: 1, unitPrice: 60.0 }],
    taxRate: 0.0,
    status: 'DRAFT',
    createdAt: todayISO,
  });
  await ensureInvoice({
    patientId: kevinId,
    items: [{ code: '71046', description: 'Chest X-ray', qty: 1, unitPrice: 90.0 }],
    taxRate: 0.0,
    status: 'SENT',
    createdAt: yesterdayISO,
  });

  // Final invoice de-duplication and balancing (reduce Alice overflow)
  await dedupeInvoices();

  // Notification
  await prisma.notification.create({
    data: {
      type: 'APPOINTMENT_REMINDER',
      payloadJson: JSON.stringify({ appointmentId: appointment.id, message: 'Reminder for your appointment.' }),
      delivered: false,
    },
  });

  // AuditLog
  await prisma.auditLog.create({
    data: {
      actorUserId: admin.id,
      action: 'SEED_DATA_CREATED',
      metaJson: JSON.stringify({ source: 'seed.js', timestamp: new Date().toISOString() }),
    },
  });

  console.log('Seed completed.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });


