"use client";

import { DataExportCard } from "@/components/admin/DataExportCard";
import { DeviceThemeSettingsCard } from "@/components/admin/DeviceThemeSettingsCard";
import { RoleVisibilitySettingsCard } from "@/components/admin/RoleVisibilitySettingsCard";
import { SubscriptionCard } from "@/components/admin/SubscriptionCard";
import { SchoolBrandingCard } from "@/components/admin/SchoolBrandingCard";
import { SchoolSupportAccessCard } from "@/components/admin/SchoolSupportAccessCard";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { AdminMigrationPanel } from "@/components/admin/AdminMigrationPanel";
import { apiRequest } from "@/lib/api-client";
import {
  archiveProfileField,
  createProfileField,
  listProfileFields,
  updateProfileField,
  type ProfileFieldItem,
} from "@/lib/redesign-api";

export function AdminSettingsAndProfileFields() {
  const [entityType, setEntityType] = useState<"teacher" | "student">("teacher");
  const [fields, setFields] = useState<ProfileFieldItem[]>([]);
  const [label, setLabel] = useState("");
  const [fieldType, setFieldType] = useState<
    "text" | "number" | "date" | "select" | "boolean" | "textarea"
  >("text");
  const [displayOrder, setDisplayOrder] = useState("1");
  const [isRequired, setIsRequired] = useState(false);

  // School config
  const [attendanceMode, setAttendanceMode] = useState("both");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [currencyCode, setCurrencyCode] = useState("INR");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pfList, cfg] = await Promise.all([
        listProfileFields(entityType, true),
        apiRequest<{
          attendance_mode: string;
          timezone: string;
          currency_code: string;
        }>("/school/settings").catch(() => null),
      ]);
      setFields(pfList);
      if (cfg) {
        setAttendanceMode(cfg.attendance_mode);
        setTimezone(cfg.timezone);
        setCurrencyCode(cfg.currency_code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings.");
    }
  }, [entityType]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAddField(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createProfileField({
        entity_type: entityType,
        label: label.trim(),
        field_type: fieldType,
        display_order: Number(displayOrder) || 0,
        is_required: isRequired,
        is_visible: true,
      });
      setLabel("");
      setNotice(`Added "${label}" to ${entityType} profiles.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create profile field.");
    }
  }

  async function handleSaveSchoolSettings(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/school/settings", {
        method: "PATCH",
        body: JSON.stringify({
          attendance_mode: attendanceMode,
          timezone: timezone.trim(),
          currency_code: currencyCode.trim().toUpperCase(),
        }),
      });
      setNotice("School configuration updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save school settings.");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Profile Field Management"
        subtitle="Configure school defaults and customize Teacher & Student profile fields safely"
      />

      <DeviceThemeSettingsCard />
      <SchoolBrandingCard />
      <SubscriptionCard />
      <DataExportCard />

      {error ? <Alert title="Settings error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* Profile Field Customization */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">
              Profile Field Management (Teacher &amp; Student)
            </h3>
            <p className="text-xs text-slate-500">
              Renaming or archiving a field preserves all existing historical profile values.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={entityType === "teacher" ? "primary" : "secondary"}
              onClick={() => setEntityType("teacher")}
            >
              Teacher Fields
            </Button>
            <Button
              size="sm"
              variant={entityType === "student" ? "primary" : "secondary"}
              onClick={() => setEntityType("student")}
            >
              Student Fields
            </Button>
          </div>
        </div>

        <form onSubmit={handleAddField} className="grid gap-3 md:grid-cols-5">
          <Input
            label="Field Label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={entityType === "teacher" ? "Department / Experience" : "Previous School"}
            required
          />
          <Select
            label="Field Type"
            value={fieldType}
            onChange={(e) => setFieldType(e.target.value as typeof fieldType)}
          >
            <option value="text">Text</option>
            <option value="number">Number</option>
            <option value="date">Date</option>
            <option value="textarea">Long Text</option>
            <option value="boolean">Yes / No</option>
          </Select>
          <Input
            label="Order"
            type="number"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(e.target.value)}
          />
          <label className="flex items-center gap-2 pt-5 text-xs font-medium">
            <input
              type="checkbox"
              checked={isRequired}
              onChange={(e) => setIsRequired(e.target.checked)}
            />
            Required Field
          </label>
          <div className="flex items-end">
            <Button type="submit" className="w-full">
              Add Field
            </Button>
          </div>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-semibold">Order</th>
                <th className="px-3 py-2 font-semibold">Label</th>
                <th className="px-3 py-2 font-semibold">Stable Key</th>
                <th className="px-3 py-2 font-semibold">Type</th>
                <th className="px-3 py-2 font-semibold">Visibility</th>
                <th className="px-3 py-2 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {fields.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                    No custom fields configured for {entityType} profiles yet.
                  </td>
                </tr>
              ) : (
                fields.map((f) => (
                  <tr key={f.id}>
                    <td className="px-3 py-2 tabular-nums">{f.display_order}</td>
                    <td className="px-3 py-2 font-medium">
                      {editingId === f.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editLabel}
                            onChange={(e) => setEditLabel(e.target.value)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                          <Button
                            size="sm"
                            onClick={async () => {
                              await updateProfileField(f.id, { label: editLabel.trim() });
                              setEditingId(null);
                              await load();
                            }}
                          >
                            Save
                          </Button>
                        </div>
                      ) : (
                        <span>
                          {f.label}{" "}
                          {f.is_required ? <Badge tone="blue">Required</Badge> : null}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                      {f.field_key}
                    </td>
                    <td className="px-3 py-2">{f.field_type}</td>
                    <td className="px-3 py-2">
                      {f.is_archived ? (
                        <Badge tone="amber">Archived (Data Preserved)</Badge>
                      ) : f.is_visible ? (
                        <Badge tone="green">Visible</Badge>
                      ) : (
                        <Badge>Hidden</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditingId(f.id);
                            setEditLabel(f.label);
                          }}
                        >
                          Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            await updateProfileField(f.id, { is_visible: !f.is_visible });
                            await load();
                          }}
                        >
                          {f.is_visible ? "Hide" : "Show"}
                        </Button>
                        {!f.is_archived ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  `Archive field "${f.label}"? Existing stored values will be preserved.`
                                )
                              ) {
                                return;
                              }
                              await archiveProfileField(f.id);
                              await load();
                            }}
                          >
                            Archive
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* General School Configuration */}
      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">General School Configuration</h3>
        <form onSubmit={handleSaveSchoolSettings} className="grid gap-3 md:grid-cols-4">
          <Select
            label="Attendance Mode"
            value={attendanceMode}
            onChange={(e) => setAttendanceMode(e.target.value)}
          >
            <option value="both">Daily &amp; Period-wise</option>
            <option value="daily">Daily Only</option>
            <option value="period">Period-wise Only</option>
          </Select>
          <Input label="Timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
          <Input
            label="Currency Code"
            value={currencyCode}
            onChange={(e) => setCurrencyCode(e.target.value)}
          />
          <div className="flex items-end">
            <Button type="submit" className="w-full">
              Save Configuration
            </Button>
          </div>
        </form>
      </Card>

      <RoleVisibilitySettingsCard />

      <SchoolSupportAccessCard />

      <AdminMigrationPanel />
    </div>
  );
}
