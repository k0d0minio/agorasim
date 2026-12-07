import { redirect } from "next/navigation";
import { ScrollText } from "lucide-react";
import { count } from "drizzle-orm";
import { db, auditLog } from "@/db";
import { requireOwner } from "@/lib/admin-auth";
import { listAuditLog } from "@/lib/audit";
import { auditActionLabel, auditDetails, formatDateTime } from "@/lib/admin-format";
import { lastPage, pageSlice, readPageParam } from "@/lib/admin-pagination";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminPagination } from "@/components/admin/pagination";
import { PlaceholderPanel } from "@/components/admin/placeholder-panel";
import { Card } from "@/components/ui/card";

// Reads live data — never prerender at build time.
export const dynamic = "force-dynamic";

/**
 * The full audit trail. Owner-only.
 *
 * Entries are rendered from the stored `before`/`after` JSON, each field
 * through its Portuguese label (`auditDetails`). Those payloads are written by `lib/audit.ts` and are redacted of guest identifiers
 * at write time — the log is not a back door into data the erasure screen just
 * removed.
 */
export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireOwner();

  const page = readPageParam((await searchParams).page);
  const { limit, offset } = pageSlice(page);

  const [[total], rows] = await Promise.all([
    db.select({ n: count() }).from(auditLog),
    listAuditLog({ limit, offset }),
  ]);

  const entries = total?.n ?? 0;
  if (entries > 0 && page > lastPage(entries)) {
    redirect(`/admin/settings/audit?page=${lastPage(entries)}`);
  }

  if (entries === 0) {
    return (
      <AdminShell>
        <PlaceholderPanel
          icon={ScrollText}
          title="Ainda não há registos"
          description="Todas as alterações feitas no painel — mudanças de estado, eliminações, alterações de contas — ficam aqui registadas, com quem as fez e quando."
        />
      </AdminShell>
    );
  }

  return (
    <AdminShell>
      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <ScrollText className="size-4" />
        <span>
          {entries} {entries === 1 ? "registo" : "registos"}
        </span>
      </div>

      <Card className="divide-y p-0">
        {rows.map((row) => {
          const details = [
            { title: "Antes", fields: auditDetails(row.before) },
            { title: "Depois", fields: auditDetails(row.after) },
          ].filter((part) => part.fields.length > 0);
          return (
            <div key={row.id} className="flex flex-col gap-1 px-4 py-3">
              {/* One sentence: who, what, when. A null actor means a
                  scheduled job, not an unknown person. */}
              <p className="text-sm">
                <span className="font-medium">{row.actorName ?? "Tarefa automática"}</span>{" "}
                {auditActionLabel(row.action)},{" "}
                <time dateTime={row.createdAt.toISOString()}>
                  {formatDateTime(row.createdAt)}
                </time>
                .
              </p>

              {details.length > 0 ? (
                <details className="text-xs text-muted-foreground">
                  <summary className="flex min-h-11 cursor-pointer touch-manipulation items-center">
                    Ver detalhes
                  </summary>
                  {details.map((part) => (
                    <div key={part.title} className="mt-1">
                      <p className="font-medium">{part.title}</p>
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                        {part.fields.map((field, index) => (
                          <div key={index} className="contents">
                            <dt>{field.label}</dt>
                            <dd className="break-words">{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  ))}
                </details>
              ) : null}
            </div>
          );
        })}
      </Card>

      <AdminPagination
        page={page}
        total={entries}
        label="Páginas do registo"
        hrefFor={(n) => `/admin/settings/audit?page=${n}`}
      />
    </AdminShell>
  );
}
