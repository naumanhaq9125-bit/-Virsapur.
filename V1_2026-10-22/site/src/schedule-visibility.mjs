export function isCurrentSchedule(item, now = Date.now()) {
  if (item?.status && item.status !== "published") return false;
  if (item?.registrationState === "cancelled") return false;
  const day = String(item?.end || item?.start || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  if (!Number.isFinite(Date.parse(`${day}T00:00:00Z`))) return false;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date(now));
  return day >= today;
}
