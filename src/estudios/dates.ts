export const TZ = "Europe/Madrid";

/** A calendar day in Madrid, as "YYYY-MM-DD". */
export type DayKey = string;

const partsFormat = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
});

export interface Parts {
    y: number;
    m: number;
    d: number;
    h: number;
    min: number;
    s: number;
}

export function madridParts(date: Date): Parts {
    const p: Record<string, number> = {};
    for (const part of partsFormat.formatToParts(date)) if (part.type !== "literal") p[part.type] = Number(part.value);
    return { y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute, s: p.second };
}

function offsetMs(t: number) {
    const p = madridParts(new Date(t));
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(t / 1000) * 1000;
}

/** The instant a Madrid wall-clock time happens. */
export function madridDate(y: number, m: number, d: number, h = 0, min = 0): Date {
    const wall = Date.UTC(y, m - 1, d, h, min);
    const first = wall - offsetMs(wall);
    return new Date(wall - offsetMs(first));
}

export function dayKeyOf(date: Date): DayKey {
    const p = madridParts(date);
    return keyOf(p.y, p.m, p.d);
}

export function keyOf(y: number, m: number, d: number): DayKey {
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function splitKey(key: DayKey): [number, number, number] {
    const [y, m, d] = key.split("-").map(Number);
    return [y, m, d];
}

export function addDays(key: DayKey, n: number): DayKey {
    const [y, m, d] = splitKey(key);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** 0 = Monday … 6 = Sunday. */
export function weekday(key: DayKey): number {
    const [y, m, d] = splitKey(key);
    return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function startOfWeek(key: DayKey): DayKey {
    return addDays(key, -weekday(key));
}

export function dayStart(key: DayKey): Date {
    const [y, m, d] = splitKey(key);
    return madridDate(y, m, d);
}

/** The Monday-to-Sunday weeks that cover a month. */
export function monthGrid(y: number, m: number): DayKey[] {
    const first = keyOf(y, m, 1);
    const last = addDays(keyOf(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1), -1);
    const days: DayKey[] = [];
    let day = startOfWeek(first);
    while (day <= last || weekday(day) !== 0) {
        days.push(day);
        day = addDays(day, 1);
    }
    return days;
}

/** Every Madrid day an event touches, from its start to its end. */
export function daysCovered(inicio: Date, fin: Date | null): DayKey[] {
    const first = dayKeyOf(inicio);
    const lastInstant = fin && fin > inicio ? new Date(fin.getTime() - 1) : inicio;
    const last = dayKeyOf(lastInstant);
    const days: DayKey[] = [];
    for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
    return days;
}

export function timeOf(date: Date): string {
    const p = madridParts(date);
    return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

export const WEEKDAY_SHORT = ["L", "M", "X", "J", "V", "S", "D"];

export function monthName(m: number) {
    return MONTHS[m - 1];
}

export function longDay(key: DayKey) {
    const [, m, d] = splitKey(key);
    return `${WEEKDAYS[weekday(key)]} ${d} de ${MONTHS[m - 1]}`;
}
