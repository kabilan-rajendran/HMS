import { PrismaClient } from '@prisma/client';

function parseHHMMToMinutes(value: string): number {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    if (!match) {
        throw new Error('Time must be in HH:mm format');
    }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
        throw new Error('Invalid time value');
    }
    return hours * 60 + minutes;
}

function addMinutes(date: Date, minutes: number): Date {
    return new Date(date.getTime() + minutes * 60_000);
}

/**
 * Compute an appointment end time based on the doctor's availability slot on the same day.
 * - If the start falls within an availability window, use that row's slotMinutes.
 * - Otherwise default to 30 minutes.
 * - If the computed end exceeds the availability window end, it is clamped to the window end.
 */
export async function computeEndTime(
    doctorId: number,
    startDateTime: Date,
    prisma: PrismaClient
): Promise<Date> {
    const dayOfWeek = startDateTime.getUTCDay();
    const availabilities = await prisma.availability.findMany({
        where: { doctorId, dayOfWeek },
        orderBy: [{ startTime: 'asc' }],
    });

    for (const avail of availabilities) {
        const startMinutes = parseHHMMToMinutes(avail.startTime);
        const endMinutes = parseHHMMToMinutes(avail.endTime);
        if (endMinutes <= startMinutes) {
            continue;
        }

        const dayStart = new Date(
            Date.UTC(
                startDateTime.getUTCFullYear(),
                startDateTime.getUTCMonth(),
                startDateTime.getUTCDate(),
                0,
                0,
                0,
                0
            )
        );
        const windowStart = addMinutes(dayStart, startMinutes);
        const windowEnd = addMinutes(dayStart, endMinutes);

        if (startDateTime.getTime() >= windowStart.getTime() && startDateTime.getTime() < windowEnd.getTime()) {
            const slot = Math.max(1, avail.slotMinutes);
            const proposedEnd = addMinutes(startDateTime, slot);
            const clampedEnd =
                proposedEnd.getTime() > windowEnd.getTime() ? new Date(windowEnd) : new Date(proposedEnd);
            if (clampedEnd.getTime() > startDateTime.getTime()) {
                return clampedEnd;
            }
        }
    }

    // Default duration if no matching availability row
    return addMinutes(startDateTime, 30);
}

/**
 * Returns true if there exists an overlapping BOOKED appointment for the doctor in [start, end).
 */
export async function hasConflict(
    doctorId: number,
    startDateTime: Date,
    endDateTime: Date,
    prisma: PrismaClient,
    excludeAppointmentId?: number
): Promise<boolean> {
    const conflicting = await prisma.appointment.findFirst({
        where: {
            doctorId,
            status: 'BOOKED',
            ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
            startDateTime: { lt: endDateTime },
            endDateTime: { gt: startDateTime },
        },
        select: { id: true },
    });
    return Boolean(conflicting);
}

export default { computeEndTime, hasConflict };






