"use client";

import { useId, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Field, Input } from "@/components/ui/input";
import { RpcError } from "@/lib/errors";
import { formatNumber } from "@/lib/format";
import { publicApi, type PublicStats } from "@/lib/plans";
import { cn } from "@/lib/utils";
import { ArrowRightIcon, CheckCircleIcon, WarningCircleIcon } from "./icons";
import { mkButton } from "./ui";
import { publicStatsKey } from "./use-public-stats";

type Values = { email: string; name: string; company: string; website: string };
type FieldName = "email" | "name" | "company";
type Joined = { joined: boolean; position: number; waitlist_count: number };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const inputClass = "h-10 rounded-xl px-3 body-3 transition-colors duration-300 ease-base hover:border-foreground/20";

/** Waitlist state shared by both layouts: validation, the join call and the cached counter. */
function useWaitlist() {
  const ids = { email: useId(), name: useId(), company: useId(), form: useId() };
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>({ email: "", name: "", company: "", website: "" });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<Joined | null>(null);

  const join = useMutation({
    mutationFn: (v: Values) =>
      publicApi.joinWaitlist({
        email: v.email.trim(),
        name: v.name.trim() || undefined,
        company: v.company.trim() || undefined,
        website: v.website,
      }),
    onSuccess: (data) => {
      setResult(data);
      queryClient.setQueryData<PublicStats>(publicStatsKey, (old) =>
        old ? { ...old, waitlist_count: Math.max(old.waitlist_count, data.waitlist_count) } : old,
      );
      void queryClient.invalidateQueries({ queryKey: publicStatsKey });
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : "Something went wrong. Please try again.";
      const field = err instanceof RpcError ? err.field : undefined;
      if (field === "email" || field === "name" || field === "company") {
        setFieldErrors({ [field]: message });
        document.getElementById(ids[field])?.focus();
      } else {
        setFormError(message);
      }
    },
  });

  const set = (key: keyof Values) => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setValues((v) => ({ ...v, [key]: value }));
    if (key !== "website" && fieldErrors[key]) setFieldErrors((f) => ({ ...f, [key]: undefined }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const email = values.email.trim();
    if (!email) {
      setFieldErrors({ email: "Enter your work email" });
      document.getElementById(ids.email)?.focus();
      return;
    }
    if (!EMAIL_RE.test(email)) {
      setFieldErrors({ email: "Enter a valid email address, like you@company.in" });
      document.getElementById(ids.email)?.focus();
      return;
    }
    setFieldErrors({});
    join.mutate(values);
  };

  const reset = () => {
    setResult(null);
    join.reset();
  };

  return { ids, values, fieldErrors, formError, result, join, set, onSubmit, reset };
}

function Honeypot({ value, onChange }: { value: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void }) {
  // People never see or fill this; bots often do.
  return (
    <div aria-hidden="true" className="sr-only">
      <label>
        Website
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={value} onChange={onChange} />
      </label>
    </div>
  );
}

function FormError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} role="alert" className="body-6 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-left text-danger">
      <WarningCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

function SubmitButton({ pending, className }: { pending: boolean; className?: string }) {
  return (
    <button type="submit" disabled={pending} aria-busy={pending || undefined} className={mkButton({ variant: "brand", className })}>
      {pending ? "Joining the waitlist" : "Join the waitlist"}
      {!pending && <ArrowRightIcon aria-hidden />}
    </button>
  );
}

/**
 * Email waitlist, live against the public-signup function.
 * "card": the full form with optional name and company (final call to action).
 * "inline": one email field and the button on one row (hero).
 */
export function WaitlistForm({ variant = "card", className }: { variant?: "card" | "inline"; className?: string }) {
  const w = useWaitlist();
  const emailErrorId = `${w.ids.email}-error`;

  if (w.result) {
    const { joined, position, waitlist_count } = w.result;
    const headline = `${joined ? "You're" : "You're already"} #${formatNumber(position)} on the waitlist`;
    const detail = `${formatNumber(waitlist_count)} ${waitlist_count === 1 ? "manufacturer has" : "manufacturers have"} joined so far. We will email ${w.values.email.trim()} when your spot opens.`;

    if (variant === "inline") {
      return (
        <div role="status" className={cn("flex w-full max-w-[480px] items-start gap-3 rounded-2xl border border-success/30 bg-success-soft p-4 text-left", className)}>
          <CheckCircleIcon className="mt-0.5 size-5 shrink-0 text-success" weight="fill" aria-hidden />
          <div className="grid gap-1">
            <p className="body-4 text-foreground">{headline}</p>
            <p className="body-6 text-muted-foreground">{detail}</p>
            <Link href="/#pricing" className="body-5 mt-1 inline-flex w-fit items-center gap-1 text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
              See plans and pricing
            </Link>
          </div>
        </div>
      );
    }

    return (
      <div role="status" className={cn("grid justify-items-center gap-4 rounded-3xl border border-success/30 bg-success-soft p-8 text-center text-foreground", className)}>
        <CheckCircleIcon className="size-10 text-success" weight="fill" aria-hidden />
        <div className="grid gap-2">
          <p className="heading-6 text-foreground">{headline}</p>
          <p className="body-6 text-pretty text-muted-foreground">{detail}</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/#pricing" className={mkButton()}>
            Choose a plan
          </Link>
          <button type="button" onClick={w.reset} className={mkButton({ variant: "secondary" })}>
            Add another email
          </button>
        </div>
      </div>
    );
  }

  if (variant === "inline") {
    return (
      <form
        noValidate
        onSubmit={w.onSubmit}
        aria-describedby={w.formError ? `${w.ids.form}-error` : undefined}
        className={cn("grid w-full max-w-[480px] gap-2", className)}
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor={w.ids.email} className="sr-only">
            Work email
          </label>
          <Input
            id={w.ids.email}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            placeholder="Your work email"
            value={w.values.email}
            onChange={w.set("email")}
            aria-invalid={w.fieldErrors.email ? true : undefined}
            aria-describedby={w.fieldErrors.email ? emailErrorId : undefined}
            className={cn(inputClass, "sm:flex-1")}
          />
          <SubmitButton pending={w.join.isPending} />
        </div>
        {w.fieldErrors.email && (
          <p id={emailErrorId} role="alert" className="caption-2 text-left text-danger">
            {w.fieldErrors.email}
          </p>
        )}
        <Honeypot value={w.values.website} onChange={w.set("website")} />
        {w.formError && <FormError id={`${w.ids.form}-error`} message={w.formError} />}
      </form>
    );
  }

  return (
    <form
      noValidate
      onSubmit={w.onSubmit}
      aria-describedby={w.formError ? `${w.ids.form}-error` : undefined}
      className={cn("grid gap-4 rounded-3xl border border-border bg-surface p-6 text-foreground sm:p-8", className)}
    >
      <Field label="Work email" htmlFor={w.ids.email} error={w.fieldErrors.email}>
        <Input
          id={w.ids.email}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="you@company.in"
          value={w.values.email}
          onChange={w.set("email")}
          aria-invalid={w.fieldErrors.email ? true : undefined}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your name (optional)" htmlFor={w.ids.name} error={w.fieldErrors.name}>
          <Input
            id={w.ids.name}
            name="name"
            autoComplete="name"
            value={w.values.name}
            onChange={w.set("name")}
            aria-invalid={w.fieldErrors.name ? true : undefined}
            className={inputClass}
          />
        </Field>
        <Field label="Company (optional)" htmlFor={w.ids.company} error={w.fieldErrors.company}>
          <Input
            id={w.ids.company}
            name="company"
            autoComplete="organization"
            value={w.values.company}
            onChange={w.set("company")}
            aria-invalid={w.fieldErrors.company ? true : undefined}
            className={inputClass}
          />
        </Field>
      </div>

      <Honeypot value={w.values.website} onChange={w.set("website")} />
      {w.formError && <FormError id={`${w.ids.form}-error`} message={w.formError} />}

      <SubmitButton pending={w.join.isPending} className="w-full" />
      <p className="caption-5 text-center text-pretty text-muted-foreground">
        We use your email only to contact you about Distrik. See our{" "}
        <Link href="/policies/privacy" className="font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
          privacy notice
        </Link>
        .
      </p>
    </form>
  );
}
