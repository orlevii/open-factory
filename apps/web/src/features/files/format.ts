const UNITS = ["B", "KB", "MB", "GB", "TB"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 1024-based size: whole bytes below 1 KB, then one decimal under 10 (4300 → "4.2 KB", 1 MB → "1 MB"). */
export const formatSize = (bytes: number): string => {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${bytes} B`;
  const text = value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value).toString();
  return `${text} ${UNITS[unit]}`;
};

/** "30 Nov, 14:32" in the same year as `now`, "30 Nov 2025, 14:32" otherwise, in local time. */
export const formatModified = (iso: string, now: Date): string => {
  const date = new Date(iso);
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const year = date.getFullYear() === now.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${day}${year}, ${time}`;
};

/** Thousands separators: 31204 → "31,204". */
export const formatCount = (n: number): string => n.toLocaleString("en-US");
