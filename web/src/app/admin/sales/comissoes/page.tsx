import { AdminShell } from "@/components/admin/admin-shell";
import { requireAdmin } from "@/lib/admin-auth";
import {
  COMMISSION_CATEGORY_LABELS,
  COMMISSION_CATEGORY_ORDER,
  type CommissionSums,
} from "@/lib/commission-report";
import { readCommissionReport } from "@/lib/commission-report-read";
import { formatAdminPrice } from "@/lib/money";

// Reads live data — never prerender at build time.
export const dynamic = "force-dynamic";

/**
 * "Comissões" (JAM-699): the commission paid to the platform, month by month,
 * across the tours booked on the site and every quote (tours, weddings and
 * events), with the total.
 *
 * Diogo asked on 12/10 where to see the commissions already paid. Every figure
 * is the application fee Stripe took, as recorded on the payment
 * (`lib/commission-report.ts`), so it matches the Stripe dashboard.
 */
export default async function CommissionsPage() {
  await requireAdmin();
  const report = await readCommissionReport();

  return (
    <AdminShell>
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">Comissões</h1>
          <p className="text-sm text-muted-foreground">
            A comissão da plataforma em cada pagamento por Stripe: 4% nos passeios (mínimo 10 €,
            máximo 50 €) e 6% nos casamentos e eventos. Os valores são os que a Stripe cobrou. Como
            na Stripe, a comissão conta no mês do pagamento e a comissão devolvida num reembolso
            conta no mês do reembolso.
          </p>
        </header>

        <section
          aria-labelledby="total"
          className="flex flex-col gap-2 rounded-xl border bg-background p-4"
        >
          <h2 id="total" className="font-semibold">
            Total
          </h2>
          <Totals sums={report.total} />
          {report.withoutFee > 0 ? (
            <p className="text-xs text-muted-foreground">
              {report.withoutFee === 1
                ? "1 pagamento sem comissão registada"
                : `${report.withoutFee} pagamentos sem comissão registada`}{" "}
              (feitos antes de a Stripe Connect estar ligada).
            </p>
          ) : null}
        </section>

        {report.months.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            Ainda não há pagamentos com comissão.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {report.months.map((month) => (
              <li
                key={month.month}
                className="flex flex-col gap-3 rounded-xl border bg-background p-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold first-letter:uppercase">{month.label}</h2>
                  <p className="font-semibold">{formatAdminPrice(month.total.netCents)}</p>
                </div>
                {/* Phone: one stacked block per category; the table from sm up. */}
                <div className="flex flex-col text-sm sm:hidden">
                  {COMMISSION_CATEGORY_ORDER.filter(
                    (category) =>
                      month.byCategory[category].count > 0 ||
                      month.byCategory[category].refundedFeeCents > 0,
                  ).map((category) => {
                    const sums = month.byCategory[category];
                    return (
                      <div key={category} className="flex flex-col gap-1 border-t py-1.5">
                        <h3>{COMMISSION_CATEGORY_LABELS[category]}</h3>
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                          <dt className="text-xs text-muted-foreground">Pagamentos</dt>
                          <dd className="text-right tabular-nums">{sums.count}</dd>
                          <dt className="text-xs text-muted-foreground">Comissão</dt>
                          <dd className="text-right tabular-nums">
                            {formatAdminPrice(sums.feeCents)}
                          </dd>
                          <dt className="text-xs text-muted-foreground">Devolvida no mês</dt>
                          <dd className="text-right tabular-nums">
                            {sums.refundedFeeCents > 0
                              ? `−${formatAdminPrice(sums.refundedFeeCents)}`
                              : "—"}
                          </dd>
                        </dl>
                      </div>
                    );
                  })}
                </div>
                <table className="hidden w-full text-sm sm:table">
                  <caption className="sr-only">Comissões de {month.label}, por tipo</caption>
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-1 font-medium">
                        Tipo
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        Pagamentos
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        Comissão
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        Devolvida no mês
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMMISSION_CATEGORY_ORDER.filter(
                      (category) =>
                        month.byCategory[category].count > 0 ||
                        month.byCategory[category].refundedFeeCents > 0,
                    ).map((category) => {
                      const sums = month.byCategory[category];
                      return (
                        <tr key={category} className="border-t">
                          <th scope="row" className="py-1.5 text-left font-normal">
                            {COMMISSION_CATEGORY_LABELS[category]}
                          </th>
                          <td className="py-1.5 text-right tabular-nums">{sums.count}</td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatAdminPrice(sums.feeCents)}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">
                            {sums.refundedFeeCents > 0
                              ? `−${formatAdminPrice(sums.refundedFeeCents)}`
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {month.withoutFee > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {month.withoutFee === 1
                      ? "Mais 1 pagamento sem comissão registada."
                      : `Mais ${month.withoutFee} pagamentos sem comissão registada.`}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </AdminShell>
  );
}

function Totals({ sums }: { sums: CommissionSums }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      <dt className="text-muted-foreground">Pagamentos</dt>
      <dd className="tabular-nums">
        {sums.count} · {formatAdminPrice(sums.paidCents)}
      </dd>
      <dt className="text-muted-foreground">Comissão cobrada</dt>
      <dd className="tabular-nums">{formatAdminPrice(sums.feeCents)}</dd>
      <dt className="text-muted-foreground">Devolvida em reembolsos</dt>
      <dd className="tabular-nums">
        {sums.refundedFeeCents > 0 ? `−${formatAdminPrice(sums.refundedFeeCents)}` : "—"}
      </dd>
      <dt className="font-medium">Comissão líquida</dt>
      <dd className="font-semibold tabular-nums">{formatAdminPrice(sums.netCents)}</dd>
    </dl>
  );
}
