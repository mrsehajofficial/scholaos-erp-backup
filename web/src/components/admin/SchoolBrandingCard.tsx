"use client";

import { ImagePlus, Trash2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { brandingFromUser } from "@/lib/school-branding";

const MAX_SIDE = 256;
const MAX_CHARS = 400_000;

/** Resize an uploaded image in the browser so the stored logo stays small. */
async function fileToLogoDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error("Please choose a PNG, JPEG or WebP image.");
  }
  const raw = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read the image."));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not open the image."));
    el.src = raw;
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image processing is not available in this browser.");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  let out = canvas.toDataURL("image/png");
  if (out.length > MAX_CHARS) out = canvas.toDataURL("image/jpeg", 0.85);
  if (out.length > MAX_CHARS) throw new Error("Image is too detailed. Please use a simpler logo.");
  return out;
}

export function SchoolBrandingCard() {
  const { user, refreshUser } = useAuth();
  const initial = brandingFromUser(user);
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Re-sync only when the saved profile really changes (not on every new `user` object).
  const savedKey = JSON.stringify(brandingFromUser(user));
  useEffect(() => {
    setForm(JSON.parse(savedKey));
  }, [savedKey]);

  if (!user?.school) return null;

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function onPickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      set("logo", await fileToLogoDataUrl(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not use this image.");
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/school/branding", {
        method: "PUT",
        body: JSON.stringify({
          school_name: form.name,
          tagline: form.tagline,
          address: form.address,
          phone: form.phone,
          email: form.email,
          website: form.website,
          affiliation_no: form.affiliationNo,
          receipt_footer: form.receiptFooter,
          primary_color: form.primaryColor,
          logo_data_url: form.logo,
        }),
      });
      await refreshUser();
      setNotice("School profile saved. Receipts, messages and the login page now use it.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save school profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div>
        <h3 className="text-sm font-extrabold text-slate-900">School Profile &amp; Branding</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Shown on fee receipts, reports, WhatsApp messages, the AI assistant and your login page
          (school code: <strong>{user.school.slug}</strong>).
        </p>
      </div>
      {error ? <Alert title="School profile">{error}</Alert> : null}
      {notice ? (
        <Alert title="School profile" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          {form.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={form.logo} alt="School logo" className="max-h-full max-w-full object-contain" />
          ) : (
            <ImagePlus className="h-6 w-6 text-slate-400" />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            aria-label="Upload school logo"
            onChange={(e) => void onPickLogo(e)}
          />
          <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
            <ImagePlus className="h-3.5 w-3.5" />
            <span>{form.logo ? "Change Logo" : "Upload Logo"}</span>
          </Button>
          {form.logo ? (
            <Button size="sm" variant="ghost" onClick={() => set("logo", "")}>
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remove</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="School Name" value={form.name} onChange={(e) => set("name", e.target.value)} />
        <Input
          label="Tagline (optional)"
          value={form.tagline}
          onChange={(e) => set("tagline", e.target.value)}
        />
        <Input
          label="Address"
          value={form.address}
          onChange={(e) => set("address", e.target.value)}
        />
        <Input label="Phone" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
        <Input
          label="School Email"
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
        />
        <Input
          label="Website"
          value={form.website}
          onChange={(e) => set("website", e.target.value)}
        />
        <Input
          label="Affiliation / Registration No."
          value={form.affiliationNo}
          onChange={(e) => set("affiliationNo", e.target.value)}
        />
        <Input
          label="Receipt Footer Note"
          value={form.receiptFooter}
          onChange={(e) => set("receiptFooter", e.target.value)}
          placeholder="e.g. Fees once paid are non-refundable."
        />
        <div className="space-y-1.5">
          <label htmlFor="brand-color" className="block text-[11px] font-semibold text-slate-600">
            Brand Colour
          </label>
          <input
            id="brand-color"
            type="color"
            value={form.primaryColor || "#2563eb"}
            onChange={(e) => set("primaryColor", e.target.value)}
            className="h-9 w-20 cursor-pointer rounded-lg border border-slate-200 bg-white p-1"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button disabled={saving || form.name.trim().length < 2} onClick={() => void save()}>
          {saving ? "Saving..." : "Save School Profile"}
        </Button>
      </div>
    </Card>
  );
}
