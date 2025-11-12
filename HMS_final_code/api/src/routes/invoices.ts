import { Router } from 'express';
import { z } from 'zod';
import prisma from '../lib/prisma';
import requireAuth from '../middleware/requireAuth';

const router = Router();

// Schemas
const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const invoiceItemSchema = z.object({
  code: z.string().trim().min(1).optional(),
  description: z.string().trim().min(1),
  qty: z.coerce.number().positive(),
  unitPrice: z.coerce.number().min(0),
});

const createSchema = z.object({
  patientId: z.coerce.number().int().positive(),
  items: z.array(invoiceItemSchema).min(1),
  taxRate: z.coerce.number().min(0).max(0.1).optional().default(0),
});

const updateSchema = z
  .object({
    items: z.array(invoiceItemSchema).min(1).optional(),
    status: z.enum(['DRAFT', 'SENT', 'PAID', 'VOID']).optional(),
    taxRate: z.coerce.number().min(0).max(0.1).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

const listQuerySchema = z.object({
  patientId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

type InvoiceItem = z.infer<typeof invoiceItemSchema>;

async function getSelfPatientId(userId: number): Promise<number | null> {
  const row = await prisma.patient.findFirst({ where: { userId }, select: { id: true } });
  return row?.id ?? null;
}

function computeTotals(items: InvoiceItem[], taxRate: number) {
  const subtotal = items.reduce((sum, it) => sum + it.qty * it.unitPrice, 0);
  const tax = subtotal * taxRate;
  const total = subtotal + tax;
  return { subtotal, tax, total };
}

// POST /invoices — BILLING, ADMIN
router.post('/', requireAuth(['BILLING', 'ADMIN']), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { patientId, items, taxRate } = parsed.data;

  try {
    const patient = await prisma.patient.findUnique({ where: { id: patientId }, select: { id: true } });
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const totals = computeTotals(items, taxRate ?? 0);
    const created = await prisma.invoice.create({
      data: {
        patientId,
        itemsJson: JSON.stringify(items),
        subtotal: totals.subtotal,
        tax: totals.tax,
        total: totals.total,
        status: 'DRAFT',
      },
      select: {
        id: true,
        patientId: true,
        itemsJson: true,
        subtotal: true,
        tax: true,
        total: true,
        status: true,
        createdAt: true,
      },
    });
    return res.status(201).json(created);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /invoices — BILLING, ADMIN; PATIENT self
router.get('/', requireAuth(['BILLING', 'ADMIN', 'PATIENT']), async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
  }
  const { patientId, limit, offset } = parsed.data;

  try {
    const where: any = {};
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

    const [totalCount, data] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({
        where,
        take: limit,
        skip: offset,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          patientId: true,
          itemsJson: true,
          subtotal: true,
          tax: true,
          total: true,
          status: true,
          createdAt: true,
          patient: { select: { id: true, name: true } },
        },
      }),
    ]);
    return res.status(200).json({ data, meta: { total: totalCount, limit, offset } });
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /invoices/:id — BILLING, ADMIN
router.patch('/:id', requireAuth(['BILLING', 'ADMIN']), async (req, res) => {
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
    const existing = await prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        itemsJson: true,
        subtotal: true,
        tax: true,
        total: true,
        status: true,
      },
    });
    if (!existing) {
      return res.status(404).json({ error: 'Not found' });
    }

    let nextItemsJson = existing.itemsJson;
    let nextSubtotal = existing.subtotal;
    let nextTax = existing.tax;
    let nextTotal = existing.total;
    let nextStatus = updates.status ?? existing.status;

    if (updates.items) {
      const providedRate =
        updates.taxRate !== undefined ? updates.taxRate : existing.subtotal > 0 ? existing.tax / existing.subtotal : 0;
      const totals = computeTotals(updates.items, providedRate);
      nextItemsJson = JSON.stringify(updates.items);
      nextSubtotal = totals.subtotal;
      nextTax = totals.tax;
      nextTotal = totals.total;
    }

    const updated = await prisma.invoice.update({
      where: { id },
      data: {
        itemsJson: nextItemsJson,
        subtotal: nextSubtotal,
        tax: nextTax,
        total: nextTotal,
        status: nextStatus,
      },
      select: {
        id: true,
        patientId: true,
        itemsJson: true,
        subtotal: true,
        tax: true,
        total: true,
        status: true,
        createdAt: true,
      },
    });
    return res.status(200).json(updated);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /invoices/:id/export.csv — BILLING, ADMIN; PATIENT self
router.get('/:id/export.csv', requireAuth(['BILLING', 'ADMIN', 'PATIENT']), async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const { id } = paramParsed.data;

  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        patientId: true,
        itemsJson: true,
        subtotal: true,
        tax: true,
        total: true,
        status: true,
        createdAt: true,
        patient: { select: { userId: true, name: true } },
      },
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (req.user!.role === 'PATIENT') {
      if (!invoice.patient?.userId || invoice.patient.userId !== req.user!.id) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    // Build CSV — be tolerant to legacy item shapes (amount) and string numbers
    type AnyItem = Partial<InvoiceItem> & { amount?: number | string; desc?: string };
    let items: AnyItem[] = [];
    try {
      const parsed = JSON.parse(invoice.itemsJson);
      if (Array.isArray(parsed)) {
        items = parsed as AnyItem[];
      }
    } catch {
      items = [];
    }

    const lines: string[] = [];
    // Header summary (patient, invoice, created date, and totals)
    const createdLabel = new Date(invoice.createdAt).toISOString();
    lines.push(`Invoice ID,${invoice.id}`);
    lines.push(`Patient Name,${(invoice.patient?.name ?? '').toString().replace(/"/g, '""')}`);
    lines.push(`Patient ID,${invoice.patientId}`);
    lines.push(`Created At,${createdLabel}`);
    lines.push(`Bill (Subtotal),${invoice.subtotal.toFixed(2)}`);
    lines.push(`Tax,${invoice.tax.toFixed(2)}`);
    lines.push(`Total,${invoice.total.toFixed(2)}`);
    lines.push(''); // spacer
    // Line items table
    lines.push('Code,Description,Qty,Unit Price,Line Total');
    for (const itRaw of items) {
      const codeVal = (itRaw.code ?? '').toString();
      const descVal = (itRaw.description ?? itRaw.desc ?? '').toString();
      const qtyNum = Number(itRaw.qty ?? 1);
      const unitNum = Number(
        itRaw.unitPrice !== undefined && itRaw.unitPrice !== null ? itRaw.unitPrice : itRaw.amount ?? 0
      );
      const code = codeVal.replace(/"/g, '""');
      const desc = descVal.replace(/"/g, '""');
      const qty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
      const unit = Number.isFinite(unitNum) && unitNum >= 0 ? unitNum : 0;
      const unitStr = unit.toFixed(2);
      const lineTotal = (qty * unit).toFixed(2);
      // Quote fields that may contain commas
      lines.push(
        `${code ? `"${code}"` : ''},"${desc}",${qty},${unitStr},${lineTotal}`
      );
    }
    lines.push('');
    lines.push(`Subtotal,, , ,${invoice.subtotal.toFixed(2)}`);
    lines.push(`Tax,, , ,${invoice.tax.toFixed(2)}`);
    lines.push(`Total,, , ,${invoice.total.toFixed(2)}`);

    const csv = lines.join('\n');
    // Set strong no-cache headers to avoid 304 responses when downloading via XHR
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="invoice_${invoice.id}.csv"`);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    // Ensure Express does not serve a 304 based on ETag freshness
    if ((res as any).removeHeader) {
      res.removeHeader('ETag');
    }
    return res.status(200).send(csv);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Utility to build a very simple one-page PDF with Helvetica text content
function buildSimplePdf(title: string, lines: string[]): Buffer {
  function escapePdfText(s: string): string {
    return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }
  const objects: string[] = [];
  // 1: Catalog
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  // 2: Pages
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  // 5: Font
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  // 4: Content stream (to be filled)
  const marginLeft = 40;
  const startY = 760;
  const lineHeight = 16;
  const contentParts: string[] = [];
  contentParts.push('BT');
  contentParts.push('/F1 12 Tf');
  contentParts.push(`1 0 0 1 ${marginLeft} ${startY} Tm`);
  contentParts.push(`(${escapePdfText(title)}) Tj`);
  contentParts.push(`0 -${lineHeight * 2} Td`);
  for (const ln of lines) {
    contentParts.push(`(${escapePdfText(ln)}) Tj`);
    contentParts.push(`0 -${lineHeight} Td`);
  }
  contentParts.push('ET');
  const contentStream = contentParts.join('\n');
  const content = `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj\n`;
  objects.push(content);
  // 3: Page
  objects.push(
    '3 0 obj\n' +
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\n' +
      'endobj\n'
  );
  // Assemble with xref
  const header = '%PDF-1.4\n';
  let body = '';
  const offsets: number[] = [0]; // object 0
  let cursor = header.length;
  for (const obj of objects) {
    offsets.push(cursor);
    body += obj;
    cursor += Buffer.byteLength(obj, 'utf8');
  }
  const xrefStart = cursor;
  const xrefLines = ['xref', `0 ${offsets.length}`, '0000000000 65535 f '];
  for (let i = 1; i < offsets.length; i++) {
    const off = offsets[i];
    xrefLines.push(`${off.toString().padStart(10, '0')} 00000 n `);
  }
  const trailer =
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  const pdf = header + body + xrefLines.join('\n') + '\n' + trailer;
  return Buffer.from(pdf, 'utf8');
}

// GET /invoices/:id/export.pdf — BILLING, ADMIN; PATIENT self
router.get('/:id/export.pdf', requireAuth(['BILLING', 'ADMIN', 'PATIENT']), async (req, res) => {
  const paramParsed = idParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    return res.status(400).json({ error: 'Validation error', issues: paramParsed.error.issues });
  }
  const { id } = paramParsed.data;

  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        patientId: true,
        itemsJson: true,
        subtotal: true,
        tax: true,
        total: true,
        status: true,
        createdAt: true,
        patient: { select: { userId: true, name: true } },
      },
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (req.user!.role === 'PATIENT') {
      if (!invoice.patient?.userId || invoice.patient.userId !== req.user!.id) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    let items: InvoiceItem[] = [];
    try {
      const parsed = JSON.parse(invoice.itemsJson);
      if (Array.isArray(parsed)) {
        items = parsed as InvoiceItem[];
      }
    } catch {
      items = [];
    }
    const title = `Invoice #${invoice.id} — Patient #${invoice.patientId}${invoice.patient?.name ? ` (${invoice.patient.name})` : ''}`;
    const lines: string[] = [];
    lines.push(`Status: ${invoice.status}`);
    lines.push(`Created: ${new Date(invoice.createdAt).toLocaleString()}`);
    lines.push('');
    lines.push('Items:');
    for (const it of items) {
      const lineTotal = (it.qty * it.unitPrice).toFixed(2);
      const label = `${it.code ? `${it.code} · ` : ''}${it.description}`;
      lines.push(` • ${label} — qty ${it.qty} × $${it.unitPrice.toFixed(2)} = $${lineTotal}`);
    }
    lines.push('');
    lines.push(`Subtotal: $${invoice.subtotal.toFixed(2)}`);
    lines.push(`Tax: $${invoice.tax.toFixed(2)}`);
    lines.push(`Total: $${invoice.total.toFixed(2)}`);

    const pdf = buildSimplePdf(title, lines);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice_${invoice.id}.pdf"`);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.status(200).send(pdf);
  } catch (_err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;


