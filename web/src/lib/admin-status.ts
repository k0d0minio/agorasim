/**
 * The tone of an admin status badge, and the one style each tone wears.
 *
 * A status record (`*Meta` in `admin-format.ts`, `messageBadgeMeta` in
 * `admin-messages.ts`) says which tone a state has; every status badge reads
 * its look from the `StatusTone` mapping below, so no page picks a colour of
 * its own. The colours are the status tokens in `globals.css`; their contrast
 * is in `docs/brand.md`.
 */
export type StatusTone = "success" | "warning" | "info" | "danger" | "neutral";

/** The badge classes of each tone, laid over `<Badge>`. */
export const StatusTone: Record<StatusTone, string> = {
  success: "bg-success/10 text-success-foreground",
  warning: "bg-warning/10 text-warning-foreground",
  info: "bg-info/10 text-info-foreground",
  danger: "bg-destructive/10 text-destructive",
  neutral: "bg-muted text-muted-foreground",
};
