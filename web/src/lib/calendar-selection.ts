import { addDays, isDateKey, type DateKey } from "@/lib/date-keys";

/**
 * The Agenda's selection: which days two taps pick (JAM-715).
 *
 * Pure, so the browser and the tests share it: no database, no React. The
 * calendar is one long scroll of months, so a stretch crosses a month the
 * same way it crosses a week — by tapping its two ends.
 */

/**
 * What is selected: the first tap, and the second when there has been one.
 * Sorted into a {@link Stretch} wherever it is used, so tap order never
 * matters.
 */
export type Selection = { anchor: DateKey; end: DateKey | null };

/** The selection as the two ends of the days it covers, inclusive. */
export type Stretch = { from: DateKey; to: DateKey };

export function stretchOf(selection: Selection): Stretch {
  const [from, to] = [selection.anchor, selection.end ?? selection.anchor].sort();
  return { from, to };
}

/**
 * The tap rule: the first tap selects a day, a second tap on another day
 * selects every day between the two, and a tap on the selection clears it. A
 * tap outside a whole stretch starts again from that day.
 */
export function afterTap(current: Selection | null, date: DateKey): Selection | null {
  if (current === null) return { anchor: date, end: null };
  if (current.end === null) {
    return current.anchor === date ? null : { anchor: current.anchor, end: date };
  }
  const { from, to } = stretchOf(current);
  return date >= from && date <= to ? null : { anchor: date, end: null };
}

/** Every day the selection covers, in order, both ends included. */
export function selectedDays(selection: Selection): DateKey[] {
  const { from, to } = stretchOf(selection);
  if (!isDateKey(from) || !isDateKey(to)) return [];
  const days: DateKey[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}
