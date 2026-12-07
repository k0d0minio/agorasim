import { cn } from "@/lib/utils";

/**
 * The one section heading of an admin page. The page title is the `AdminShell`
 * app bar's `<h1>`, so a section is always an `<h2>`, in this one style.
 */
export function SectionHeading({
  id,
  className,
  children,
}: {
  id?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <h2 id={id} className={cn("font-heading text-base font-semibold", className)}>
      {children}
    </h2>
  );
}
