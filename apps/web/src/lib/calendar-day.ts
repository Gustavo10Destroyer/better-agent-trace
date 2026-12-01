const format = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });

export function calendarDay(date = new Date()) {
  return format.format(date);
}
