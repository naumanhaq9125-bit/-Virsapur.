import assert from "node:assert/strict";
import { isCurrentSchedule } from "../src/schedule-visibility.mjs";

const midday = Date.parse("2026-12-02T12:00:00Z");
assert.equal(isCurrentSchedule({ start: "2026-12-02T08:00", end: "2026-12-02T10:00" }, midday), true, "A trip stays listed for its scheduled day.");
assert.equal(isCurrentSchedule({ start: "2026-12-01T08:00", end: "2026-12-03T17:00" }, midday), true, "An ongoing multi-day trip stays listed.");
assert.equal(isCurrentSchedule({ start: "2026-12-01T08:00", end: "2026-12-01T17:00" }, midday), false, "Past trips are hidden.");
assert.equal(isCurrentSchedule({ start: "2026-12-03T08:00" }, midday), true, "Upcoming schedules are listed.");
assert.equal(isCurrentSchedule({ start: "invalid" }, midday), false, "Invalid dates do not create public cards.");
assert.equal(isCurrentSchedule({ start: "2026-12-02T08:00", end: "2026-12-02T10:00" }, Date.parse("2026-12-02T18:59:59Z")), true, "The schedule remains current through the end of its Pakistan calendar day.");
assert.equal(isCurrentSchedule({ start: "2026-12-02T08:00", end: "2026-12-02T10:00" }, Date.parse("2026-12-02T19:00:00Z")), false, "The schedule expires at the start of the next Pakistan calendar day.");
console.log("Schedule visibility checks passed.");
