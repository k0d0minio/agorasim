"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { t, type Locale } from "@/i18n/config";
import { departureShortTime } from "@/content/logistics";
import { tourRequestContent } from "@/content/tour-request";
import type { PublicMonth, PublicSlot } from "@/lib/availability";
import { todayKey } from "@/lib/date-keys";
import {
  slotFitsParty,
  tourRunsDeparture,
  type SeatingMode,
  type VehicleCounts,
} from "@/lib/fleet";
import { applyOnlineNotice, monthPair, summaryLine } from "@/lib/public-calendar";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The public availability picker on `/reservar`.
 *
 * It replaces the free-text "preferred date" field with the days that are
 * actually for sale — the hardcoded August 2026 preview grid with its invented
 * busy days is gone, and so is the guesswork of a guest asking for a day the
 * car is booked.
 *
 * Three things it deliberately does:
 *
 * - **Posts into the field the caller names.** The enquiry form takes
 *   `preferredDate` and accepts the guest's own words; the checkout takes
 *   `date` and accepts only a real day. `name` is a required prop rather than
 *   a default precisely because getting it wrong is invisible: the form looks
 *   right, the guest picks a day, and the server never sees one.
 * - **Keeps a way out.** "None of these days work?" swaps the grid for a text
 *   box in an enquiry, and becomes a link to the contact page in a checkout. A
 *   calendar that can only say no is a booking page that throws away everyone
 *   whose holiday falls in the wrong week.
 * - **Pages without the network.** Every month is already in the payload, so
 *   the arrows are client state. `/reservar` is statically rendered and this
 *   keeps it that way; the admin's calendar pages through the URL because it is
 *   dynamic and its months are unbounded.
 *
 * **It asks the same question the server will.** Since AGORA-012 a departure is
 * not "N seats left"; it is a driver and a class of car, shared by every tour.
 * The payload carries those counts and this component runs `slotFitsParty` from
 * `lib/fleet.ts` over them — the very function the checkout action decides
 * with — so a day the browser offers is a day the server would accept. A
 * per-person party also fits an open car of its tour with the seats left. When
 * no party is named (the enquiry form), a day is offered if it could take
 * anyone at all: a free driver and car, or a free seat in an open car.
 *
 * **It re-reads the calendar's date in the browser.** The page is cached for
 * up to an hour, so just after midnight its payload can still offer tomorrow;
 * {@link useOnlineNotice} crosses out anything inside the two days' notice by
 * the browser's own clock (D-3), on top of what the payload says.
 *
 * The server checks the day again on submit (`checkSlotAvailable`) — this is a
 * convenience, never the guard.
 */
/**
 * Whether one departure could take this party.
 *
 * Two questions, and which one is asked depends on what the caller knows. A
 * checkout names the route and the party, so the answer is exact — the same
 * `slotFitsParty` the server will run. An enquiry names neither, so the answer
 * is the loose one: is anything at all still free on it.
 *
 * Exported because the checkout form has to ask it too. It owns the chosen day
 * (so that a party change cannot leave the two holding different ones), which
 * means it — not this component — decides whether that day still stands, and
 * the two must decide it by the same rule or the grid and the form disagree.
 */
export function departureUsable(
  slot: {
    slot?: string;
    driversLeft: number;
    vehiclesLeft: VehicleCounts;
    openSeats?: Readonly<Record<string, number>>;
  },
  experienceSlug?: string,
  partySize?: number,
  mode?: SeatingMode,
): boolean {
  if (experienceSlug && slot.slot !== undefined && !tourRunsDeparture(experienceSlug, slot.slot)) {
    return false;
  }
  if (!experienceSlug || !partySize) {
    const carFree =
      slot.driversLeft >= 1 && Object.values(slot.vehiclesLeft).some((free) => free > 0);
    const seatFree = Object.values(slot.openSeats ?? {}).some((free) => free > 0);
    return carFree || seatFree;
  }
  return slotFitsParty(slot, experienceSlug, partySize, mode);
}

/** Re-reads the clock once a minute — how a tab left open over midnight catches up. */
function subscribeToClock(onChange: () => void) {
  const timer = window.setInterval(onChange, 60_000);
  return () => window.clearInterval(timer);
}

/** Today in Lisbon, by the browser's clock. */
const browserToday = () => todayKey();

/** The prerender has no "now" of its own: the payload stands as built. */
const noBrowserToday = () => null;

/**
 * The public calendar as it stands today, by the browser's clock.
 *
 * `/reservar` is rebuilt at most hourly, so the payload can be yesterday's:
 * this takes the days inside the two days' notice off sale (D-3) with
 * `applyOnlineNotice`. Subscribed rather than computed in render so the
 * prerendered HTML and the first client render agree — the server snapshot is
 * "no opinion", and the browser's answer arrives straight after hydration.
 *
 * Exported because the checkout form owns the chosen day and has to judge it
 * against the same calendar the grid draws — see {@link departureUsable}.
 */
export function useOnlineNotice(months: PublicMonth[]): PublicMonth[] {
  const today = useSyncExternalStore<string | null>(
    subscribeToClock,
    browserToday,
    noBrowserToday,
  );
  return useMemo(() => (today ? applyOnlineNotice(months, today) : months), [months, today]);
}

export function BookingDatePicker({
  locale,
  months: payload,
  name,
  allowFlexible = true,
  contactHref,
  /** Pre-fill after a failed submit, so a rejected day is not silently lost. */
  defaultValue,
  error,
  slotName,
  slotHeading,
  slotLabels,
  experienceSlug,
  partySize,
  mode,
  value,
  slotValue,
  dropped = false,
  droppedUnavailable = false,
  onSlotChange,
  onDateChange,
}: {
  locale: Locale;
  months: PublicMonth[];
  /**
   * The form field this posts into. **Required, deliberately.**
   *
   * Two forms use this picker and they want different names — the enquiry form
   * takes `preferredDate` (free text welcome), the checkout takes `date` (a
   * real day or nothing). It used to default to `preferredDate`, which meant
   * the checkout silently posted a field its schema never read: every booking
   * failed validation on a date the guest could plainly see they had chosen.
   * Making the caller say it is what stops that happening again.
   */
  name: string;
  /**
   * Whether "none of these days work?" swaps the grid for a text box.
   *
   * True for an enquiry, where "late August, flexible" is a fine answer. False
   * for a checkout, which cannot charge a card for a day nobody has picked —
   * there, the same prompt becomes a link to {@link contactHref}.
   */
  allowFlexible?: boolean;
  /** Where the "none of these days work?" link goes when not flexible. */
  contactHref?: string;
  defaultValue?: string;
  error?: string;
  /**
   * When set, picking a day reveals its departures as chips and the chosen one
   * posts into this field. The enquiry form leaves it unset — a preference does
   * not need a departure; a checkout does.
   */
  slotName?: string;
  /** "Pick your departure" — required whenever `slotName` is set. */
  slotHeading?: string;
  /** What each departure is called for the tour being booked. */
  slotLabels?: Record<"morning" | "afternoon", string>;
  /**
   * The route being booked, when one is known.
   *
   * With {@link partySize} it decides which class of car the party needs, and
   * therefore which departures can actually take them: Óbidos draws the touring
   * vehicle, a couple on the countryside route take a small classic, five take
   * the T3. Left unset by the enquiry form, which has no route to speak of yet
   * — there a day is usable if any car at all is free.
   */
  experienceSlug?: string;
  /** Everyone coming, infants included. Paired with {@link experienceSlug}. */
  partySize?: number;
  /**
   * Per person (`public`) or the group's own car (`private`). A per-person
   * party may take seats in an open car, and the car it opens is the VW T3
   * while the van is free (`carToOpen` in `lib/fleet.ts`), so more departures
   * fit it. Unset is `private`, the stricter answer.
   */
  mode?: SeatingMode;
  /**
   * The chosen day, when the caller owns it.
   *
   * Pass it (with {@link onDateChange}) to drive the picker from outside, the
   * way the checkout does: it has to be able to *put* a day back — the one a
   * guest picked before they left for Stripe — and it is the one that knows
   * whether a day still fits the party it is holding. Leave both unset and the
   * picker keeps the selection to itself, which is all the enquiry form needs.
   * `undefined` means uncontrolled; `null` means "nothing chosen", and the two
   * are not the same answer.
   */
  value?: string | null;
  /** The chosen departure, on the same terms as {@link value}. */
  slotValue?: "morning" | "afternoon" | null;
  /**
   * Say so when the day the guest had chosen was dropped rather than cleared by
   * them — the party grew and the car that fitted them no longer does. Decided
   * by whoever owns {@link value}, because only they can tell the difference
   * between a day taken away and a day nobody has picked yet.
   */
  dropped?: boolean;
  /**
   * Say so when the chosen day was dropped because it went off sale — the
   * browser's notice check ruled it out (a page left open over midnight, a
   * day restored from a cancelled checkout), or it filled up. Not the party's
   * doing, so not {@link dropped}'s sentence: a guest told their group is the
   * problem goes and changes their group.
   */
  droppedUnavailable?: boolean;
  /** Tells the form which slot is chosen, for its live summary. */
  onSlotChange?: (slot: "morning" | "afternoon" | null) => void;
  /** Tells the form which day is chosen — the add-on rules read the weekday. */
  onDateChange?: (date: string | null) => void;
}) {
  const c = tourRequestContent.calendar;
  const l = locale;
  const months = useOnlineNotice(payload);

  const slotUsable = (slot: PublicSlot) =>
    departureUsable(slot, experienceSlug, partySize, mode);

  const [ownDay, setOwnDay] = useState<string | null>(
    defaultValue && months.some((m) => m.days.some((d) => d.date === defaultValue))
      ? defaultValue
      : null,
  );
  const [ownSlot, setOwnSlot] = useState<"morning" | "afternoon" | null>(null);

  // Controlled when the caller passed a value, its own otherwise — see the prop
  // notes. Both are written on every choice so a caller can stop controlling
  // one without the picker forgetting what is chosen.
  //
  // A day the picker holds itself is dropped once the browser's notice check
  // rules it out; a controlled day is its owner's to judge, against the same
  // calendar (`useOnlineNotice`).
  const ownDayUsable = Boolean(
    ownDay &&
      months.some((m) => m.days.some((d) => d.date === ownDay && d.slots.some(slotUsable))),
  );
  const selected = value !== undefined ? value : ownDayUsable ? ownDay : null;
  // Said out loud, like a party change: an enquiry would otherwise post no day
  // at all with nothing on the page to say the guest's choice was cleared.
  // Not when the server's own error is already saying why.
  const ownDayDropped = value === undefined && Boolean(ownDay) && !ownDayUsable && !error;
  const selectedSlot = slotValue !== undefined ? slotValue : ownSlot;

  /*
   * Which month is on screen — derived, with the arrows as an override.
   *
   * Open on the first month that has something to offer, not blankly on this
   * one: in November, a calendar that opens on an empty November reads as
   * "closed" when the answer is "not until April". But follow the selection
   * when there is one, because a day restored from a cancelled checkout is
   * usually not in that first month, and a calendar showing April while
   * claiming a day in June is chosen is a calendar nobody believes.
   *
   * Deriving it rather than syncing it in an effect is what lets the restored
   * day land in the right month on the render it arrives — and `pagedTo` is
   * pinned on every choice, so clearing a day leaves the guest looking at the
   * month they were in rather than snapping back to the first open one.
   */
  const firstOpen = Math.max(
    0,
    months.findIndex((month) => month.hasOpenings),
  );
  const monthOfSelected = selected
    ? months.findIndex((m) => m.days.some((d) => d.date === selected))
    : -1;
  const [pagedTo, setPagedTo] = useState<number | null>(null);
  const monthIndex = pagedTo ?? (monthOfSelected >= 0 ? monthOfSelected : firstOpen);

  const chooseSlot = (slot: "morning" | "afternoon" | null) => {
    setOwnSlot(slot);
    onSlotChange?.(slot);
  };

  const chooseDay = (date: string | null) => {
    setPagedTo(monthIndex);
    setOwnDay(date);
    onDateChange?.(date);
    if (!slotName) return;
    // A day with one usable departure needs no second tap; a day with two
    // waits for the guest to say which.
    const day = date
      ? months.flatMap((m) => m.days).find((d) => d.date === date)
      : undefined;
    const usable = day ? day.slots.filter(slotUsable) : [];
    chooseSlot(usable.length === 1 ? (usable[0].slot as "morning" | "afternoon") : null);
  };
  // A guest whose day is not on the calendar types it instead — and one who
  // arrives back here with free text already entered keeps it. Never in a
  // checkout, which has no way to charge for "late August".
  //
  // Judged against the day as posted, not the one the notice check leaves: an
  // echoed key that has since gone off sale is a day that is gone, not free
  // text, and belongs on the calendar with the error under it.
  const [flexible, setFlexible] = useState(
    allowFlexible &&
      Boolean(defaultValue) &&
      defaultValue !== (value !== undefined ? value : ownDay),
  );

  const month = months[monthIndex];

  /**
   * The scarcity line under a departure chip.
   *
   * Only when the party's car is the last of its class free — which is the one
   * fact that is both true and useful to a guest deciding whether to finish the
   * form. It never says how many *other* cars are out: that is a sentence about
   * somebody else's booking, and none of the guest's business.
   */
  const lastCar = (slot: PublicSlot): boolean => {
    if (!experienceSlug || !partySize) return false;
    // A party that takes seats in an open car takes no car: nothing is last.
    if (mode === "public" && (slot.openSeats[experienceSlug] ?? 0) >= partySize) return false;
    const free = Object.values(slot.vehiclesLeft).reduce((sum, n) => sum + n, 0);
    return free === 1 && slotFitsParty(slot, experienceSlug, partySize, mode);
  };

  if (flexible) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={name}>
          {t(tourRequestContent.labels.preferredDate, l)}
        </Label>
        <Input
          id={name}
          name={name}
          defaultValue={defaultValue}
          placeholder={t(tourRequestContent.placeholders.preferredDate, l)}
          autoFocus
        />
        <Button
          type="button"
          variant="ghost"
          className="h-auto min-h-11 self-start whitespace-normal"
          onClick={() => setFlexible(false)}
        >
          {t(c.backToCalendar, l)}
        </Button>
      </div>
    );
  }

  // Every day of the window, not just the month on screen: on a laptop the
  // chosen day may sit in the second of the two months shown.
  const byDate = new Map(months.flatMap((m) => m.days).map((day) => [day.date, day]));

  /** The month's heading, with the arrows the caller says belong beside it. */
  const monthHeader = (
    label: string,
    previous: { disabled: boolean; onClick: () => void } | null,
    next: { disabled: boolean; onClick: () => void } | null,
  ) => (
    <div className="flex items-center justify-between gap-2">
      {previous ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t(c.previousMonth, l)}
          disabled={previous.disabled}
          onClick={previous.onClick}
        >
          <ChevronLeft className="size-5" />
        </Button>
      ) : (
        <span aria-hidden className="size-11" />
      )}
      <p aria-live="polite" className="font-heading text-base font-semibold">
        {label}
      </p>
      {next ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t(c.nextMonth, l)}
          disabled={next.disabled}
          onClick={next.onClick}
        >
          <ChevronRight className="size-5" />
        </Button>
      ) : (
        <span aria-hidden className="size-11" />
      )}
    </div>
  );

  /** One month's weekday row and day grid. */
  const monthGrid = (shown: PublicMonth) => (
    <>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
        {t(c.weekdays, l).map((initial, i) => (
          <span key={i} className="py-1">
            {initial}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {shown.grid.map((date, i) => {
          if (date === null) return <span key={`blank-${i}`} />;
          const day = byDate.get(date);
          const usable = Boolean(day && day.slots.some(slotUsable));
          const number = Number(date.slice(8));
          const chosen = selected === date;

          return (
            <button
              key={date}
              type="button"
              disabled={!usable}
              aria-pressed={chosen}
              onClick={() => chooseDay(chosen ? null : date)}
              className={cn(
                /*
                 * 44px floor, square-ish, still a grid at 320px.
                 *
                 * The focus ring is full-strength `ring-ring`, not the `/50`
                 * the shared `Button` softens it to: `Button` pairs that halo
                 * with an opaque `border-ring`, and these cells cannot — a
                 * chosen day already wears `border-primary`, so the border
                 * carries no focus signal and the halo is the whole
                 * indicator. At 50% over the card it measures 2.2:1, under
                 * the WCAG 1.4.11 3:1 floor; opaque it is 6.5:1. `z-10` on
                 * focus keeps the ring from being overpainted by the next
                 * cell, which sits only `gap-1` away.
                 */
                "relative flex min-h-11 touch-manipulation flex-col items-center justify-center rounded-lg border text-sm transition-colors focus-visible:z-10 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none",
                chosen
                  ? "border-primary bg-primary font-semibold text-primary-foreground"
                  : usable
                    ? "border-primary/40 text-foreground hover:bg-primary/10"
                    : // Crossed out, Airbnb-style (D-10): with most days open,
                      // a faint number alone was too easy to miss.
                      "cursor-not-allowed border-transparent text-muted-foreground/70 line-through decoration-muted-foreground/70",
              )}
            >
              <span>{number}</span>
            </button>
          );
        })}
      </div>
    </>
  );

  /*
   * Which months the laptop view shows: the month in focus and the next, or
   * the last two at the end of the window. One press moves one month.
   */
  const pair = monthPair(monthIndex, months.length);
  const shownPair = [pair.first, pair.second].filter(
    (index): index is number => index !== null,
  );
  const lastIndex = months.length - 1;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">{t(c.label, l)}</p>
      <p className="text-sm text-muted-foreground">{t(c.hint, l)}</p>

      {/* The values the form actually posts. The grid below is the control. */}
      <input type="hidden" name={name} value={selected ?? ""} />
      {slotName ? <input type="hidden" name={slotName} value={selectedSlot ?? ""} /> : null}

      <Card className="gap-3 p-3">
        {/*
          A phone shows one month and a laptop two side by side (D-10). Both
          are rendered and CSS shows one, so the prerendered page is already
          right at either width — no layout jump while a media query is read.
        */}
        <div className="flex flex-col gap-3 lg:hidden">
          {monthHeader(
            month.label,
            {
              disabled: monthIndex === 0,
              onClick: () => setPagedTo(Math.max(0, monthIndex - 1)),
            },
            {
              disabled: monthIndex === lastIndex,
              onClick: () => setPagedTo(Math.min(lastIndex, monthIndex + 1)),
            },
          )}
          {monthGrid(month)}
        </div>

        <div className="hidden gap-6 lg:grid lg:grid-cols-2">
          {shownPair.map((index, position) => (
            <div key={months[index].month} className="flex flex-col gap-3">
              {monthHeader(
                months[index].label,
                position === 0
                  ? {
                      disabled: pair.first === 0,
                      onClick: () => setPagedTo(Math.max(0, pair.first - 1)),
                    }
                  : null,
                position === shownPair.length - 1
                  ? {
                      disabled: index === lastIndex,
                      onClick: () => setPagedTo(Math.min(lastIndex, pair.first + 1)),
                    }
                  : null,
              )}
              {monthGrid(months[index])}
            </div>
          ))}
        </div>
      </Card>

      {/*
        The departures of the chosen day, when this picker is selling one. Two
        chips at most; a chip this party cannot be sold is shown disabled with
        the reason, because a missing option reads as a bug and a greyed one
        reads as a fact.
      */}
      {slotName && selected ? (
        <div className="flex flex-col gap-2">
          {slotHeading ? <p className="text-sm font-medium">{slotHeading}</p> : null}
          <div className="flex flex-wrap gap-2" role="group" aria-label={slotHeading}>
            {(byDate.get(selected)?.slots ?? [])
              // A departure the tour does not run is not a chip at all.
              .filter((slot) => !experienceSlug || tourRunsDeparture(experienceSlug, slot.slot))
              .map((slot) => {
              const usable = slotUsable(slot);
              const active = selectedSlot === slot.slot;
              const label =
                slotLabels?.[slot.slot as "morning" | "afternoon"] ?? slot.slot;
              return (
                <button
                  key={slot.slot}
                  type="button"
                  disabled={!usable}
                  aria-pressed={active}
                  onClick={() =>
                    chooseSlot(active ? null : (slot.slot as "morning" | "afternoon"))
                  }
                  className={cn(
                    "flex min-h-11 touch-manipulation flex-col items-start justify-center rounded-lg border px-4 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none",
                    active
                      ? "border-primary bg-primary font-semibold text-primary-foreground"
                      : usable
                        ? "border-primary/40 hover:bg-primary/10"
                        : "cursor-not-allowed border-border text-muted-foreground/50",
                  )}
                >
                  <span>{label}</span>
                  {usable && lastCar(slot) ? (
                    <span className="text-[0.625rem] leading-tight font-normal opacity-80">
                      {t(c.lastCar, l)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/*
        Said out loud, and to a screen reader too: the day the guest had chosen
        was taken away by a change they made somewhere else on the form, and the
        only thing worse than losing it is losing it silently.
      */}
      {dropped ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t(c.partyChanged, l)}
        </p>
      ) : droppedUnavailable || ownDayDropped ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t(c.dayUnavailable, l)}
        </p>
      ) : null}

      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {/*
        The choice, said back in one line — "Quarta, 14 de outubro · 10h00".
        The time only once a departure is picked, and only in a picker that
        sells one; the enquiry form's line is the day alone.
      */}
      {selected ? (
        <p className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="font-medium" aria-live="polite">
            {summaryLine(
              selected,
              l,
              slotName && selectedSlot
                ? t(departureShortTime(experienceSlug ?? "", selectedSlot), l)
                : null,
            )}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => chooseDay(null)}
          >
            {t(c.clear, l)}
          </Button>
        </p>
      ) : null}

      {/*
        The way out for someone whose day is not on the calendar. In an enquiry
        it swaps the grid for a text box; in a checkout it has to be a link,
        because a card cannot be charged for "late August" — but the way out
        still has to exist, or the booking page silently discards everyone
        whose holiday falls in the wrong week.
      */}
      {allowFlexible ? (
        <Button
          type="button"
          variant="ghost"
          className="h-auto min-h-11 self-start whitespace-normal"
          onClick={() => {
            chooseDay(null);
            setFlexible(true);
          }}
        >
          {t(c.flexible, l)}
        </Button>
      ) : contactHref ? (
        <Button asChild variant="ghost" className="h-auto min-h-11 self-start whitespace-normal">
          <Link href={contactHref}>{t(c.flexible, l)}</Link>
        </Button>
      ) : null}
    </div>
  );
}
