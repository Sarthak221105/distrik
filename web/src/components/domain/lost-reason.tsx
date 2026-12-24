"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, NativeSelect } from "@/components/ui/input";

/** The same reasons the agent records and the Ads page counts. */
export const LOST_REASONS = [
  { value: "price", label: "Price too high", short: "Price" },
  { value: "area", label: "We don't deliver there", short: "Area" },
  { value: "moq", label: "Minimum order too big", short: "Minimum" },
  { value: "product", label: "Not the right product", short: "Product" },
  { value: "no_reply", label: "No reply", short: "No reply" },
  { value: "other", label: "Something else", short: "Other" },
] as const;

export function LostReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Why did they not buy?" htmlFor="lost-reason" hint="Shown by campaign on the Ads page, so the next ads bring better leads.">
      <NativeSelect id="lost-reason" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">I don&apos;t know</option>
        {LOST_REASONS.map((r) => (
          <option key={r.value} value={r.value}>{r.label}</option>
        ))}
      </NativeSelect>
    </Field>
  );
}

/** Asked once, when a lead is marked lost. `name` opens it. */
export function LostDialog({ name, onClose, onConfirm }: { name: string | null; onClose: () => void; onConfirm: (reason?: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog
      open={name !== null}
      onOpenChange={(o) => {
        if (o) return;
        setReason("");
        onClose();
      }}
    >
      <DialogContent title={`Mark ${name ?? "this lead"} as lost?`} description="Follow-ups to this buyer stop.">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(reason || undefined);
            setReason("");
          }}
        >
          <LostReasonField value={reason} onChange={setReason} />
          <Button type="submit" className="justify-self-end">Mark as lost</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
