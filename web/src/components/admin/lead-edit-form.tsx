"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Save } from "lucide-react";
import { updateTourRequest, type TourRequestEditState } from "@/app/admin/actions";
import type { EnquiryKind } from "@/db/schema";
import { ENQUIRY_KINDS, enquiryKindMeta } from "@/lib/admin-format";
import { experienceIcon, type ExperienceIconKey } from "@/lib/experience-icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FormActionBar } from "@/components/admin/form-action-bar";

/** One catalogue entry, reduced to what this form needs to draw a choice. */
export type CatalogueOption = {
  slug: string;
  label: string;
  icon: ExperienceIconKey;
  kind: "signature" | "complement";
  /** Archived entries still appear when the lead already references them. */
  active: boolean;
};

export type LeadValues = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: EnquiryKind;
  experienceSlug: string | null;
  addOns: string[];
  partySize: number | null;
  preferredDate: string | null;
  message: string | null;
  internalNotes: string | null;
};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" disabled={pending}>
      <Save />
      {pending ? "A guardar…" : "Guardar alterações"}
    </Button>
  );
}

/**
 * Editing a lead.
 *
 * Everything the team learns after the form was submitted lands here: the real
 * party size, the date they actually want, the address that was mistyped, and
 * the notes about where the conversation got to. Before this page existed the
 * only editable thing about an enquiry was its status, so those corrections
 * lived in someone's head or in a WhatsApp thread.
 *
 * The message the guest wrote is editable too, which looks odd until you have
 * had to paste in what someone said on the phone. What is *not* editable is the
 * consent record — that has to keep saying what it said at the time.
 */
export function LeadEditForm({
  lead,
  options,
}: {
  lead: LeadValues;
  options: CatalogueOption[];
}) {
  const [state, formAction] = useActionState<TourRequestEditState, FormData>(
    updateTourRequest,
    {},
  );

  /** The experience and the extras are what a tour is sold from. */
  const tourLead = lead.kind === "tour";
  const experiences = options.filter(
    (option) => option.active || option.slug === lead.experienceSlug,
  );
  const addOns = options.filter(
    (option) =>
      option.kind === "complement" && (option.active || lead.addOns.includes(option.slug)),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Detalhes</CardTitle>
        <CardDescription>
          Corrija o que o formulário trouxe errado e guarde aqui as notas da equipa, em
          vez de as ter no telemóvel.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={formAction}
          className="flex flex-col gap-5 max-md:[&_:is(input,select,textarea)]:scroll-mb-[calc(8.125rem+env(safe-area-inset-bottom))]"
          noValidate
        >
          <input type="hidden" name="id" value={lead.id} />

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Nome</Label>
              {/* This form edits the *guest's* record, so the operator's own
                  autofill (their name, their email) would only ever be wrong. */}
              <Input
                id="name"
                name="name"
                defaultValue={lead.name}
                autoComplete="off"
                enterKeyHint="next"
                required
              />
              {state.fieldErrors?.name ? (
                <p className="text-sm text-destructive" role="alert">
                  {state.fieldErrors.name}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                defaultValue={lead.email}
                autoComplete="off"
                enterKeyHint="next"
                required
              />
              {state.fieldErrors?.email ? (
                <p className="text-sm text-destructive" role="alert">
                  {state.fieldErrors.email}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="phone">Telefone</Label>
              <Input
                id="phone"
                name="phone"
                type="tel"
                defaultValue={lead.phone ?? ""}
                autoComplete="off"
                enterKeyHint="next"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kind">Tipo</Label>
              <Select id="kind" name="kind" defaultValue={lead.kind}>
                {ENQUIRY_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {enquiryKindMeta[kind].label}
                  </option>
                ))}
              </Select>
            </div>

            {tourLead ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="experienceSlug">Experiência</Label>
                <Select
                  id="experienceSlug"
                  name="experienceSlug"
                  defaultValue={lead.experienceSlug ?? ""}
                >
                  <option value="">Por decidir</option>
                  {experiences.map((option) => (
                    <option key={option.slug} value={option.slug}>
                      {option.label}
                      {option.active ? "" : " (arquivada)"}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="partySize">Número de pessoas</Label>
              <Input
                id="partySize"
                name="partySize"
                type="number"
                min={1}
                inputMode="numeric"
                enterKeyHint="next"
                defaultValue={lead.partySize ?? ""}
              />
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="preferredDate">Data preferida</Label>
              {/* Deliberately prose, not a date input — "fim do verão, flexível"
                  is a real answer here, so no date keyboard (spec §8 E2). */}
              <Input
                id="preferredDate"
                name="preferredDate"
                defaultValue={lead.preferredDate ?? ""}
                enterKeyHint="done"
                placeholder="15 de agosto, fim do verão, flexível…"
              />
            </div>
          </div>

          {tourLead ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Extras</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {addOns.map((option) => {
                  const Icon = experienceIcon(option.icon).icon;
                  return (
                    <label
                      key={option.slug}
                      className="flex min-h-11 items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        name="addOns"
                        value={option.slug}
                        defaultChecked={lead.addOns.includes(option.slug)}
                        className="size-4 rounded border-border accent-primary"
                      />
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      {option.label}
                      {option.active ? null : (
                        <span className="text-xs text-muted-foreground">(arquivada)</span>
                      )}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <>
              {/* A wedding or event is quoted line by line, so the tour pickers
                  stay off its form. The values ride along unchanged: the save
                  reads a missing field as "cleared", and a lead whose kind was
                  changed from a tour would lose its route and extras. */}
              <input type="hidden" name="experienceSlug" value={lead.experienceSlug ?? ""} />
              {lead.addOns.map((slug) => (
                <input key={slug} type="hidden" name="addOns" value={slug} />
              ))}
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="message">O que o cliente escreveu</Label>
            <Textarea id="message" name="message" rows={4} defaultValue={lead.message ?? ""} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="internalNotes">
              Notas da equipa{" "}
              <span className="text-muted-foreground">(nunca são mostradas ao cliente)</span>
            </Label>
            <Textarea
              id="internalNotes"
              name="internalNotes"
              rows={4}
              defaultValue={lead.internalNotes ?? ""}
              placeholder="Que carro foi prometido, o que ficou combinado ao telefone, porque é que o cliente deixou de responder…"
            />
          </div>

          {state.error ? (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          ) : null}
          {state.ok ? (
            <p className="text-sm text-primary" role="status">
              {state.message ?? "Guardado."}
            </p>
          ) : null}

          <FormActionBar>
            <SubmitButton />
          </FormActionBar>
        </form>
      </CardContent>
    </Card>
  );
}
