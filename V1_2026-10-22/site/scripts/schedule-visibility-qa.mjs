import assert from "node:assert/strict";
import { isCurrentSchedule, isTripStartDateFuture } from "../src/schedule-visibility.mjs";

const midday = Date.parse("2026-12-02T12:00:00Z");
assert.equal(isCurrentSchedule({ start: "2026-12-02T08:00", end: "2026-12-02T10:00" }, midday), true, "A trip stays listed for its scheduled day.");
assert.equal(isCurrentSchedule({ scheduleType: "heritage-trip", start: "2026-12-01T08:00", end: "2026-12-03T17:00" }, midday), false, "A trip is hidden once its Pakistan start date has arrived, even if it spans more days.");
assert.equal(isCurrentSchedule({ scheduleType: "heritage-trip", start: "2026-12-02T21:00", end: "2026-12-04T17:00" }, midday), false, "A trip starting later today is no longer listed on its start date.");
assert.equal(isCurrentSchedule({ scheduleType: "heritage-trip", start: "2026-12-03T08:00", end: "2026-12-05T17:00" }, midday), true, "A trip starting tomorrow remains listed.");
assert.equal(isCurrentSchedule({ start: "2026-12-01T08:00", end: "2026-12-03T17:00" }, midday), true, "Non-trip activities retain their end-date visibility rule.");
assert.equal(isCurrentSchedule({ start: "2026-12-01T08:00", end: "2026-12-01T17:00" }, midday), false, "Past trips are hidden.");
assert.equal(isCurrentSchedule({ start: "2026-12-03T08:00" }, midday), true, "Upcoming schedules are listed.");
assert.equal(isCurrentSchedule({ start: "invalid" }, midday), false, "Invalid dates do not create public cards.");
assert.equal(isTripStartDateFuture({ start: "2026-12-02T08:00" }, Date.parse("2026-12-02T18:59:59Z")), false, "A trip is no longer bookable throughout its start day in Pakistan.");
assert.equal(isTripStartDateFuture({ start: "2026-12-03T08:00" }, Date.parse("2026-12-02T18:59:59Z")), true, "A trip remains eligible until midnight before its Pakistan start date.");
assert.equal(isCurrentSchedule({ start: "2026-12-02T08:00", end: "2026-12-02T10:00" }, Date.parse("2026-12-02T18:59:59Z")), true, "Non-trip activities remain current through their Pakistan calendar day.");
assert.equal(isCurrentSchedule({ start: "2026-12-02T08:00", end: "2026-12-02T10:00" }, Date.parse("2026-12-02T19:00:00Z")), false, "Non-trip schedules expire at the start of the next Pakistan calendar day.");
console.log("Schedule visibility checks passed.");
