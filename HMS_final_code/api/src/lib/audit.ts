import { PrismaClient } from '@prisma/client';

export async function logAudit(
	prisma: PrismaClient,
	actorUserId: number | null,
	action: string,
	meta: unknown
) {
	try {
		await prisma.auditLog.create({
			data: {
				actorUserId: actorUserId ?? null,
				action,
				metaJson: JSON.stringify(meta ?? {}),
			},
		});
		// eslint-disable-next-line no-empty
	} catch {}
}

export default logAudit;



