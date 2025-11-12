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

function startOfDayUTC(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0));
}

function endOfDayUTC(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

function getDatesInclusiveUTC(from: Date, to: Date): Date[] {
    const dates: Date[] = [];
    const cursor = startOfDayUTC(from);
    const end = startOfDayUTC(to);
    while (cursor.getTime() <= end.getTime()) {
        dates.push(new Date(cursor));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
}

function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
    return aStart < bEnd && aEnd > bStart;
}

/**
 * Generate open slot start ISO timestamps for a doctor within [from, to] (inclusive days).
 * - Uses weekly availability templates (dayOfWeek, startTime, endTime, slotMinutes)
 * - Excludes any slots that overlap with existing BOOKED appointments
 */
export async function generateOpenSlots(
    doctorId: number,
    from: string,
    to: string,
    prisma: PrismaClient
): Promise<string[]> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        throw new Error('from/to must be YYYY-MM-DD');
    }

    const fromDate = new Date(`${from}T00:00:00Z`);
    const toDate = new Date(`${to}T00:00:00Z`);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        throw new Error('Invalid from/to dates');
    }
    if (toDate.getTime() < fromDate.getTime()) {
        throw new Error('to must be on or after from');
    }

    // Guard: max 31 days inclusive
    const oneDayMs = 24 * 60 * 60 * 1000;
    const diffDays = Math.floor((startOfDayUTC(toDate).getTime() - startOfDayUTC(fromDate).getTime()) / oneDayMs) + 1;
    if (diffDays > 31) {
        throw new Error('Range too large; must be 31 days or fewer');
    }

    const [availabilities, appointments] = await Promise.all([
        prisma.availability.findMany({
            where: { doctorId },
            orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        }),
        prisma.appointment.findMany({
            where: {
                doctorId,
                status: 'BOOKED',
                startDateTime: { lt: endOfDayUTC(toDate) },
                endDateTime: { gt: startOfDayUTC(fromDate) },
            },
            select: { startDateTime: true, endDateTime: true },
        }),
    ]);

    const result: string[] = [];
    const days = getDatesInclusiveUTC(fromDate, toDate);

    for (const day of days) {
        const dow = day.getUTCDay(); // 0-6
        const dayAvail = availabilities.filter((a: { dayOfWeek: number }) => a.dayOfWeek === dow);
        if (dayAvail.length === 0) continue;

        for (const avail of dayAvail) {
            const startMinutes = parseHHMMToMinutes(avail.startTime);
            const endMinutes = parseHHMMToMinutes(avail.endTime);
            if (endMinutes <= startMinutes) {
                // Bad template row - skip rather than crash
                continue;
            }
            if (avail.slotMinutes <= 0) {
                continue;
            }

            const slotSpanMinutes = avail.slotMinutes;
            const dayStart = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, 0, 0, 0));
            const windowStart = addMinutes(dayStart, startMinutes);
            const windowEnd = addMinutes(dayStart, endMinutes);

            let slotStart = new Date(windowStart);
            let slotEnd = addMinutes(slotStart, slotSpanMinutes);

            while (slotEnd.getTime() <= windowEnd.getTime()) {
                // Check overlap with appointments
                const conflicts = appointments.some((appt: { startDateTime: Date | string; endDateTime: Date | string }) => {
                    // Coerce to Date in case the underlying driver returns ISO strings
                    const apptStart =
                        appt.startDateTime instanceof Date
                            ? appt.startDateTime
                            : new Date((appt as unknown as { startDateTime: string }).startDateTime);
                    const apptEnd =
                        appt.endDateTime instanceof Date
                            ? appt.endDateTime
                            : new Date((appt as unknown as { endDateTime: string }).endDateTime);
                    return rangesOverlap(slotStart, slotEnd, apptStart, apptEnd);
                });
                if (!conflicts) {
                    result.push(slotStart.toISOString());
                }
                slotStart = addMinutes(slotStart, slotSpanMinutes);
                slotEnd = addMinutes(slotEnd, slotSpanMinutes);
            }
        }
    }

    return result;
}

export default generateOpenSlots;


