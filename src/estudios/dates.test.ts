import { describe, expect, it } from "vitest";
import { addDays, dayKeyOf, daysCovered, madridDate, monthGrid, startOfWeek, timeOf, weekday } from "./dates";

describe("Madrid dates", () => {
    it("converts wall-clock times to UTC across daylight saving", () => {
        expect(madridDate(2026, 1, 15, 9, 30).toISOString()).toBe("2026-01-15T08:30:00.000Z");
        expect(madridDate(2026, 7, 15, 9, 30).toISOString()).toBe("2026-07-15T07:30:00.000Z");
        expect(madridDate(2026, 3, 29).toISOString()).toBe("2026-03-28T23:00:00.000Z");
        expect(madridDate(2026, 3, 30).toISOString()).toBe("2026-03-29T22:00:00.000Z");
    });

    it("reads days and times in Madrid", () => {
        expect(dayKeyOf(new Date("2026-06-30T22:30:00Z"))).toBe("2026-07-01");
        expect(timeOf(new Date("2026-06-30T22:30:00Z"))).toBe("00:30");
    });

    it("does day arithmetic on keys", () => {
        expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
        expect(weekday("2026-12-07")).toBe(0);
        expect(startOfWeek("2026-12-03")).toBe("2026-11-30");
    });

    it("lays a month out in whole weeks", () => {
        const grid = monthGrid(2026, 2);
        expect(grid[0]).toBe("2026-01-26");
        expect(grid[grid.length - 1]).toBe("2026-03-01");
        expect(grid.length % 7).toBe(0);
    });

    it("spreads an event over the days it covers", () => {
        expect(daysCovered(madridDate(2026, 3, 10, 9), null)).toEqual(["2026-03-10"]);
        expect(daysCovered(madridDate(2026, 3, 10, 9), madridDate(2026, 3, 12, 14))).toEqual(["2026-03-10", "2026-03-11", "2026-03-12"]);
        expect(daysCovered(madridDate(2026, 3, 10), madridDate(2026, 3, 11))).toEqual(["2026-03-10"]);
    });
});
