"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  listSections,
  listStudents,
  type SectionItem,
  type StudentItem,
} from "@/lib/phase3-api";
import {
  listTransportAllocations,
  listTransportBuses,
  listTransportCharges,
  listTransportRoutes,
  listTransportSchedules,
  type TransportAllocationRecord,
  type TransportBusItem,
  type TransportRouteItem,
  type TransportScheduleRecord,
  type TransportStopChargeItem,
} from "@/lib/redesign-api";

type TransportTab =
  | "bus_routes"
  | "bus_charges"
  | "manage_bus"
  | "bus_schedule"
  | "allocate_students";

const TRANSPORT_TABS: Array<{ id: TransportTab; label: string; desc: string }> = [
  {
    id: "bus_routes",
    label: "Bus Routes",
    desc: "Assign routes of buses.",
  },
  {
    id: "bus_charges",
    label: "Bus Charges",
    desc: "Assign charges according to routes/locations.",
  },
  {
    id: "manage_bus",
    label: "Manage Bus",
    desc: "Manage school buses and reports.",
  },
  {
    id: "bus_schedule",
    label: "Bus Schedule",
    desc: "Track bus schedules and maintenance.",
  },
  {
    id: "allocate_students",
    label: "Allocate Students to Bus",
    desc: "Assign students to their respective buses.",
  },
];

export function AdminTransportSection() {
  const [activeTab, setActiveTab] = useState<TransportTab>("bus_routes");

  const [buses, setBuses] = useState<TransportBusItem[]>([]);
  const [routes, setRoutes] = useState<TransportRouteItem[]>([]);
  const [charges, setCharges] = useState<TransportStopChargeItem[]>([]);
  const [schedules, setSchedules] = useState<TransportScheduleRecord[]>([]);
  const [allocations, setAllocations] = useState<TransportAllocationRecord[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 1. Bus Routes Form & Filter
  const [rtCode, setRtCode] = useState("");
  const [rtName, setRtName] = useState("");
  const [rtStart, setRtStart] = useState("");
  const [rtEnd, setRtEnd] = useState("");
  const [rtBusId, setRtBusId] = useState("");
  const [rtVehicle, setRtVehicle] = useState("");
  const [rtDriver, setRtDriver] = useState("");
  const [rtDriverPhone, setRtDriverPhone] = useState("");
  const [rtCapacity, setRtCapacity] = useState("40");
  const [rtFee, setRtFee] = useState("1200");
  const [routeSearch, setRouteSearch] = useState("");

  // 2. Bus Charges (Locations / Stops) Form & Filter
  const [chRouteId, setChRouteId] = useState("");
  const [chLocation, setChLocation] = useState("");
  const [chDistance, setChDistance] = useState("");
  const [chFee, setChFee] = useState("1000");
  const [chPickupTime, setChPickupTime] = useState("07:30 AM");
  const [chDropTime, setChDropTime] = useState("02:30 PM");
  const [chargeRouteFilter, setChargeRouteFilter] = useState("all");
  const [chargeSearch, setChargeSearch] = useState("");

  // 3. Manage Bus Form & Filter
  const [busNum, setBusNum] = useState("");
  const [busReg, setBusReg] = useState("");
  const [busDriver, setBusDriver] = useState("");
  const [busDriverPh, setBusDriverPh] = useState("");
  const [busConductor, setBusConductor] = useState("");
  const [busConductorPh, setBusConductorPh] = useState("");
  const [busCap, setBusCap] = useState("42");
  const [busFuel, setBusFuel] = useState("Diesel");
  const [busInsuranceExp, setBusInsuranceExp] = useState("");
  const [busFitnessExp, setBusFitnessExp] = useState("");
  const [busSearch, setBusSearch] = useState("");
  const [busStatusFilter, setBusStatusFilter] = useState("all");

  // 4. Bus Schedule & Maintenance Form & Filter
  const [scType, setScType] = useState<"trip_schedule" | "maintenance">("trip_schedule");
  const [scBusId, setScBusId] = useState("");
  const [scRouteId, setScRouteId] = useState("");
  const [scShift, setScShift] = useState("Morning Pickup");
  const [scDepart, setScDepart] = useState("07:00 AM");
  const [scArrive, setScArrive] = useState("08:10 AM");
  const [scMaintType, setScMaintType] = useState("Routine Service");
  const [scDate, setScDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scCost, setScCost] = useState("0");
  const [scNotes, setScNotes] = useState("");
  const [scheduleTypeFilter, setScheduleTypeFilter] = useState<
    "all" | "trip_schedule" | "maintenance"
  >("all");
  const [scheduleSearch, setScheduleSearch] = useState("");

  // 5. Allocate Students to Bus Form & Filters
  const [allocRouteId, setAllocRouteId] = useState("");
  const [allocStopId, setAllocStopId] = useState("");
  const [allocCustomStop, setAllocCustomStop] = useState("");
  const [allocFee, setAllocFee] = useState("");
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [allocStudentSearch, setAllocStudentSearch] = useState("");
  const [allocClassFilter, setAllocClassFilter] = useState("all");
  const [allocSectionFilter, setAllocSectionFilter] = useState("all");
  const [allocStatusFilter, setAllocStatusFilter] = useState<
    "unallocated" | "all" | "allocated"
  >("unallocated");
  const [manifestRouteFilter, setManifestRouteFilter] = useState("all");
  const [manifestSearch, setManifestSearch] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [bList, rList, cList, scList, alList, stList, secList] = await Promise.all([
        listTransportBuses().catch(() => []),
        listTransportRoutes().catch(() => []),
        listTransportCharges().catch(() => []),
        listTransportSchedules().catch(() => []),
        listTransportAllocations().catch(() => []),
        listStudents().catch(() => []),
        listSections().catch(() => []),
      ]);
      setBuses(bList);
      setRoutes(rList);
      setCharges(cList);
      setSchedules(scList);
      setAllocations(alList);
      setStudents(stList);
      setSections(secList);

      if (rList.length > 0) {
        setChRouteId((prev) => prev || rList[0].id);
        setScRouteId((prev) => prev || rList[0].id);
        setAllocRouteId((prev) => prev || rList[0].id);
      }
      if (bList.length > 0) {
        setScBusId((prev) => prev || bList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transportation data.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Auto-update allocFee & stop list when allocRouteId or allocStopId changes
  const stopsForAllocRoute = useMemo(
    () => charges.filter((c) => c.route_id === allocRouteId),
    [charges, allocRouteId],
  );

  useEffect(() => {
    if (allocStopId) {
      const st = charges.find((c) => c.id === allocStopId);
      if (st) {
        setAllocFee(st.monthly_charge);
        setAllocCustomStop(st.location_name);
        return;
      }
    }
    const rt = routes.find((r) => r.id === allocRouteId);
    if (rt) {
      setAllocFee(rt.monthly_fee);
    }
  }, [allocRouteId, allocStopId, charges, routes]);

  const allocatedByStudentId = useMemo(
    () => new Map(allocations.map((a) => [a.student_id, a])),
    [allocations],
  );

  const distinctClasses = useMemo(
    () => Array.from(new Set(sections.map((s) => s.class_name).filter(Boolean))),
    [sections],
  );

  const filteredRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter(
      (r) =>
        r.route_code.toLowerCase().includes(q) ||
        r.route_name.toLowerCase().includes(q) ||
        (r.start_point ?? "").toLowerCase().includes(q) ||
        (r.end_point ?? "").toLowerCase().includes(q) ||
        (r.vehicle_number ?? "").toLowerCase().includes(q) ||
        (r.driver_name ?? "").toLowerCase().includes(q),
    );
  }, [routes, routeSearch]);

  const filteredCharges = useMemo(() => {
    const q = chargeSearch.trim().toLowerCase();
    return charges.filter((c) => {
      if (chargeRouteFilter !== "all" && c.route_id !== chargeRouteFilter) return false;
      if (!q) return true;
      return (
        c.location_name.toLowerCase().includes(q) ||
        c.route_code.toLowerCase().includes(q) ||
        c.route_name.toLowerCase().includes(q)
      );
    });
  }, [charges, chargeRouteFilter, chargeSearch]);

  const filteredBuses = useMemo(() => {
    const q = busSearch.trim().toLowerCase();
    return buses.filter((b) => {
      if (busStatusFilter !== "all" && b.status !== busStatusFilter) return false;
      if (!q) return true;
      return (
        b.bus_number.toLowerCase().includes(q) ||
        b.registration_no.toLowerCase().includes(q) ||
        b.driver_name.toLowerCase().includes(q) ||
        b.conductor_name.toLowerCase().includes(q)
      );
    });
  }, [buses, busSearch, busStatusFilter]);

  const filteredSchedules = useMemo(() => {
    const q = scheduleSearch.trim().toLowerCase();
    return schedules.filter((s) => {
      if (scheduleTypeFilter !== "all" && s.record_type !== scheduleTypeFilter) return false;
      if (!q) return true;
      return (
        s.bus_label.toLowerCase().includes(q) ||
        s.route_label.toLowerCase().includes(q) ||
        s.shift_label.toLowerCase().includes(q) ||
        s.maintenance_type.toLowerCase().includes(q) ||
        s.notes.toLowerCase().includes(q)
      );
    });
  }, [schedules, scheduleTypeFilter, scheduleSearch]);

  const filteredCandidateStudents = useMemo(() => {
    const q = allocStudentSearch.trim().toLowerCase();
    return students
      .filter((s) => s.status === "active")
      .filter((s) => {
        const isAlloc = allocatedByStudentId.has(s.id);
        if (allocStatusFilter === "unallocated" && isAlloc) return false;
        if (allocStatusFilter === "allocated" && !isAlloc) return false;
        if (allocClassFilter !== "all") {
          const cls = (s.section_label ?? "").split(" - ")[0] ?? "";
          if (cls !== allocClassFilter) return false;
        }
        if (allocSectionFilter !== "all" && s.section_id !== allocSectionFilter) return false;
        if (!q) return true;
        return (
          s.full_name.toLowerCase().includes(q) ||
          s.admission_no.toLowerCase().includes(q) ||
          (s.father_name ?? "").toLowerCase().includes(q) ||
          (s.phone ?? "").toLowerCase().includes(q) ||
          (s.address ?? "").toLowerCase().includes(q)
        );
      });
  }, [
    students,
    allocatedByStudentId,
    allocStatusFilter,
    allocClassFilter,
    allocSectionFilter,
    allocStudentSearch,
  ]);

  const filteredManifest = useMemo(() => {
    const q = manifestSearch.trim().toLowerCase();
    return allocations.filter((a) => {
      if (manifestRouteFilter !== "all" && a.route_id !== manifestRouteFilter) return false;
      if (!q) return true;
      return (
        a.student_name.toLowerCase().includes(q) ||
        a.admission_no.toLowerCase().includes(q) ||
        a.pickup_stop.toLowerCase().includes(q) ||
        a.route_code.toLowerCase().includes(q) ||
        a.route_name.toLowerCase().includes(q) ||
        a.section_label.toLowerCase().includes(q)
      );
    });
  }, [allocations, manifestRouteFilter, manifestSearch]);

  function downloadCsv(filename: string, lines: string[]) {
    const blob = new Blob(["\uFEFF" + lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const totalFleetSeats = buses.reduce((acc, b) => acc + b.capacity, 0);
  const totalMonthlyBusRevenue = allocations.reduce(
    (acc, a) => acc + Number(a.monthly_fee || 0),
    0,
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Transportation Management"
        subtitle="Bus routes, location-wise bus charges, school bus fleet & reports, schedules/maintenance, and student bus allocations"
        actions={
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="blue">{buses.length} Buses</Badge>
            <Badge tone="neutral">{routes.length} Routes</Badge>
            <Badge tone="green">{allocations.length} Students Allocated</Badge>
          </div>
        }
      />

      {/* 5 Gurukul Transportation Tabs */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {TRANSPORT_TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setError(null);
                setNotice(null);
              }}
              className={`rounded-lg border p-3 text-left transition-colors ${
                active
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
              }`}
            >
              <p className="text-xs font-bold">{t.label}</p>
              <p
                className={`mt-0.5 text-[11px] ${
                  active ? "text-blue-100" : "text-slate-500"
                }`}
              >
                {t.desc}
              </p>
            </button>
          );
        })}
      </div>

      {error ? <Alert title="Transportation error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* TAB 1: BUS ROUTES */}
      {activeTab === "bus_routes" ? (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">Assign New Bus Route</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                try {
                  await apiRequest("/operations/transport/routes", {
                    method: "POST",
                    body: JSON.stringify({
                      route_code: rtCode.trim(),
                      route_name: rtName.trim(),
                      bus_id: rtBusId || null,
                      start_point: rtStart.trim(),
                      end_point: rtEnd.trim(),
                      vehicle_number: rtVehicle.trim(),
                      driver_name: rtDriver.trim(),
                      driver_phone: rtDriverPhone.trim(),
                      capacity: Number(rtCapacity) || 40,
                      monthly_fee: rtFee || "0",
                    }),
                  });
                  setNotice(`Created bus route ${rtCode.trim().toUpperCase()} — ${rtName.trim()}.`);
                  setRtCode("");
                  setRtName("");
                  setRtStart("");
                  setRtEnd("");
                  await loadAll();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to create bus route.");
                }
              }}
              className="grid gap-3 md:grid-cols-4"
            >
              <Input
                label="Route Code"
                value={rtCode}
                onChange={(e) => setRtCode(e.target.value)}
                placeholder="RT-01"
                required
              />
              <Input
                label="Route Name"
                value={rtName}
                onChange={(e) => setRtName(e.target.value)}
                placeholder="Sirsa City — Ellenabad Road"
                required
              />
              <Input
                label="Start Point"
                value={rtStart}
                onChange={(e) => setRtStart(e.target.value)}
                placeholder="School Campus"
              />
              <Input
                label="End Point"
                value={rtEnd}
                onChange={(e) => setRtEnd(e.target.value)}
                placeholder="Rania Gate"
              />
              <Select
                label="Assign Registered Bus (optional)"
                value={rtBusId}
                onChange={(e) => {
                  const bid = e.target.value;
                  setRtBusId(bid);
                  const b = buses.find((x) => x.id === bid);
                  if (b) {
                    setRtVehicle(b.registration_no || b.bus_number);
                    setRtDriver(b.driver_name);
                    setRtDriverPhone(b.driver_phone);
                    setRtCapacity(String(b.capacity));
                  }
                }}
              >
                <option value="">-- Manual Vehicle / Select Bus --</option>
                {buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bus_number} ({b.registration_no || "No Reg"} • {b.driver_name || "No Driver"})
                  </option>
                ))}
              </Select>
              <Input
                label="Vehicle #"
                value={rtVehicle}
                onChange={(e) => setRtVehicle(e.target.value)}
                placeholder="HR-24-PA-0011"
              />
              <Input
                label="Driver Name"
                value={rtDriver}
                onChange={(e) => setRtDriver(e.target.value)}
                placeholder="Driver Name"
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="Base Fee"
                  type="number"
                  value={rtFee}
                  onChange={(e) => setRtFee(e.target.value)}
                />
                <Input
                  label="Seats"
                  type="number"
                  value={rtCapacity}
                  onChange={(e) => setRtCapacity(e.target.value)}
                />
              </div>
              <div className="md:col-span-4 flex justify-end">
                <Button type="submit">+ Add Bus Route</Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Assigned Bus Routes ({filteredRoutes.length})
              </h3>
              <input
                type="text"
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder="Search route code, name, vehicle, driver..."
                className="w-72 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>
            {filteredRoutes.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No bus routes configured yet. Add your first bus route above.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Route Name</th>
                      <th className="px-3 py-2">Start → End</th>
                      <th className="px-3 py-2">Bus / Vehicle</th>
                      <th className="px-3 py-2">Driver</th>
                      <th className="px-3 py-2">Stops</th>
                      <th className="px-3 py-2">Students / Seats</th>
                      <th className="px-3 py-2 text-right">Base Fee</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredRoutes.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 font-mono font-semibold">{r.route_code}</td>
                        <td className="px-3 py-2 font-medium">{r.route_name}</td>
                        <td className="px-3 py-2 text-slate-500">
                          {r.start_point || r.end_point
                            ? `${r.start_point || "Campus"} → ${r.end_point || "End"}`
                            : "—"}
                        </td>
                        <td className="px-3 py-2">
                          {r.bus_number
                            ? `${r.bus_number} (${r.vehicle_number || "—"})`
                            : r.vehicle_number || "—"}
                        </td>
                        <td className="px-3 py-2">{r.driver_name || "—"}</td>
                        <td className="px-3 py-2 tabular-nums">{r.stops_count ?? 0}</td>
                        <td className="px-3 py-2 tabular-nums">
                          {r.allocated_students_count ?? 0} / {r.capacity}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          ₹{r.monthly_fee}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  `Delete bus route "${r.route_code} — ${r.route_name}"?`,
                                )
                              ) {
                                return;
                              }
                              await apiRequest(`/operations/transport/routes/${r.id}`, {
                                method: "DELETE",
                              });
                              setNotice(`Deleted route ${r.route_code}.`);
                              await loadAll();
                            }}
                          >
                            Delete
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* TAB 2: BUS CHARGES (LOCATIONS / STOPS) */}
      {activeTab === "bus_charges" ? (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">
              Assign Bus Charges by Route &amp; Location / Stop
            </h3>
            {routes.length === 0 ? (
              <p className="text-xs text-slate-500">
                Create at least one Bus Route in the <strong>Bus Routes</strong> tab first.
              </p>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  setNotice(null);
                  try {
                    await apiRequest("/operations/transport/charges", {
                      method: "POST",
                      body: JSON.stringify({
                        route_id: chRouteId,
                        location_name: chLocation.trim(),
                        distance_km: chDistance.trim() ? chDistance.trim() : null,
                        monthly_charge: chFee || "0",
                        pickup_time: chPickupTime.trim(),
                        drop_time: chDropTime.trim(),
                      }),
                    });
                    setNotice(
                      `Added bus charge ₹${chFee} for location "${chLocation.trim()}".`,
                    );
                    setChLocation("");
                    setChDistance("");
                    await loadAll();
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : "Failed to save location bus charge.",
                    );
                  }
                }}
                className="grid gap-3 md:grid-cols-6"
              >
                <Select
                  label="Bus Route"
                  value={chRouteId}
                  onChange={(e) => setChRouteId(e.target.value)}
                >
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.route_code} — {r.route_name}
                    </option>
                  ))}
                </Select>
                <Input
                  label="Location / Stop Name"
                  value={chLocation}
                  onChange={(e) => setChLocation(e.target.value)}
                  placeholder="Sector 20 / Village Stop"
                  required
                />
                <Input
                  label="Distance (km)"
                  type="number"
                  step="0.1"
                  value={chDistance}
                  onChange={(e) => setChDistance(e.target.value)}
                  placeholder="6.5"
                />
                <Input
                  label="Monthly Charge (₹)"
                  type="number"
                  step="0.01"
                  value={chFee}
                  onChange={(e) => setChFee(e.target.value)}
                  required
                />
                <Input
                  label="Pickup Time"
                  value={chPickupTime}
                  onChange={(e) => setChPickupTime(e.target.value)}
                  placeholder="07:25 AM"
                />
                <Input
                  label="Drop Time"
                  value={chDropTime}
                  onChange={(e) => setChDropTime(e.target.value)}
                  placeholder="02:35 PM"
                />
                <div className="md:col-span-6 flex justify-end">
                  <Button type="submit">+ Save Location Charge</Button>
                </div>
              </form>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Route &amp; Location Bus Charges ({filteredCharges.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={chargeSearch}
                  onChange={(e) => setChargeSearch(e.target.value)}
                  placeholder="Search location or route..."
                  className="w-56 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={chargeRouteFilter}
                  onChange={(e) => setChargeRouteFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="all">All Routes</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.route_code} — {r.route_name}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsv("Bus_Location_Charges.csv", [
                      "Route Code,Route Name,Location,Distance (km),Monthly Charge,Pickup Time,Drop Time,Students",
                      ...filteredCharges.map(
                        (c) =>
                          `"${c.route_code}","${c.route_name}","${c.location_name}","${c.distance_km ?? ""}","${c.monthly_charge}","${c.pickup_time}","${c.drop_time}",${c.allocated_students_count}`,
                      ),
                    ])
                  }
                >
                  Export Charges CSV
                </Button>
              </div>
            </div>
            {filteredCharges.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No location-wise bus charges added yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2">Route</th>
                      <th className="px-3 py-2">Location / Stop</th>
                      <th className="px-3 py-2">Distance</th>
                      <th className="px-3 py-2">Pickup / Drop</th>
                      <th className="px-3 py-2">Students</th>
                      <th className="px-3 py-2 text-right">Monthly Charge</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredCharges.map((c) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2 font-medium">
                          {c.route_code} — {c.route_name}
                        </td>
                        <td className="px-3 py-2 font-semibold">{c.location_name}</td>
                        <td className="px-3 py-2 tabular-nums">
                          {c.distance_km ? `${c.distance_km} km` : "—"}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {c.pickup_time || "—"} / {c.drop_time || "—"}
                        </td>
                        <td className="px-3 py-2 tabular-nums">{c.allocated_students_count}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums">
                          ₹{c.monthly_charge}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              await apiRequest(`/operations/transport/charges/${c.id}`, {
                                method: "DELETE",
                              });
                              setNotice(`Removed location charge "${c.location_name}".`);
                              await loadAll();
                            }}
                          >
                            Delete
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* TAB 3: MANAGE BUS & FLEET REPORTS */}
      {activeTab === "manage_bus" ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="space-y-1">
              <p className="text-xs text-slate-500">Total School Buses</p>
              <p className="text-2xl font-bold tabular-nums">{buses.length}</p>
              <p className="text-[11px] text-slate-500">
                Active: {buses.filter((b) => b.status === "active").length} • Maintenance:{" "}
                {buses.filter((b) => b.status === "maintenance").length}
              </p>
            </Card>
            <Card className="space-y-1">
              <p className="text-xs text-slate-500">Total Fleet Capacity</p>
              <p className="text-2xl font-bold tabular-nums">{totalFleetSeats} seats</p>
              <p className="text-[11px] text-slate-500">
                Allocated: {allocations.length} students
              </p>
            </Card>
            <Card className="space-y-1">
              <p className="text-xs text-slate-500">Active Routes &amp; Stops</p>
              <p className="text-2xl font-bold tabular-nums">
                {routes.length} / {charges.length}
              </p>
              <p className="text-[11px] text-slate-500">Routes / Priced stops</p>
            </Card>
            <Card className="space-y-1">
              <p className="text-xs text-slate-500">Monthly Transport Revenue</p>
              <p className="text-2xl font-bold tabular-nums text-emerald-600">
                ₹{totalMonthlyBusRevenue.toFixed(2)}
              </p>
              <p className="text-[11px] text-slate-500">From active student allocations</p>
            </Card>
          </div>

          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">Register School Bus</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                try {
                  await apiRequest("/operations/transport/buses", {
                    method: "POST",
                    body: JSON.stringify({
                      bus_number: busNum.trim(),
                      registration_no: busReg.trim(),
                      driver_name: busDriver.trim(),
                      driver_phone: busDriverPh.trim(),
                      conductor_name: busConductor.trim(),
                      conductor_phone: busConductorPh.trim(),
                      capacity: Number(busCap) || 40,
                      fuel_type: busFuel,
                      insurance_expiry: busInsuranceExp || null,
                      fitness_expiry: busFitnessExp || null,
                      status: "active",
                    }),
                  });
                  setNotice(`Registered school bus ${busNum.trim()}.`);
                  setBusNum("");
                  setBusReg("");
                  setBusDriver("");
                  setBusDriverPh("");
                  setBusConductor("");
                  setBusConductorPh("");
                  await loadAll();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to register bus.");
                }
              }}
              className="grid gap-3 md:grid-cols-5"
            >
              <Input
                label="Bus Number"
                value={busNum}
                onChange={(e) => setBusNum(e.target.value)}
                placeholder="Bus 01"
                required
              />
              <Input
                label="Registration No."
                value={busReg}
                onChange={(e) => setBusReg(e.target.value)}
                placeholder="HR-24-PA-4512"
              />
              <Input
                label="Driver Name"
                value={busDriver}
                onChange={(e) => setBusDriver(e.target.value)}
                placeholder="Ramesh Kumar"
              />
              <Input
                label="Driver Phone"
                value={busDriverPh}
                onChange={(e) => setBusDriverPh(e.target.value)}
                placeholder="9812000001"
              />
              <Input
                label="Conductor / Helper"
                value={busConductor}
                onChange={(e) => setBusConductor(e.target.value)}
                placeholder="Suresh"
              />
              <Input
                label="Conductor Phone"
                value={busConductorPh}
                onChange={(e) => setBusConductorPh(e.target.value)}
                placeholder="9812000002"
              />
              <Input
                label="Seating Capacity"
                type="number"
                value={busCap}
                onChange={(e) => setBusCap(e.target.value)}
              />
              <Select
                label="Fuel Type"
                value={busFuel}
                onChange={(e) => setBusFuel(e.target.value)}
              >
                <option value="Diesel">Diesel</option>
                <option value="CNG">CNG</option>
                <option value="Electric">Electric</option>
              </Select>
              <Input
                label="Insurance Expiry"
                type="date"
                value={busInsuranceExp}
                onChange={(e) => setBusInsuranceExp(e.target.value)}
              />
              <Input
                label="Fitness Expiry"
                type="date"
                value={busFitnessExp}
                onChange={(e) => setBusFitnessExp(e.target.value)}
              />
              <div className="md:col-span-5 flex justify-end">
                <Button type="submit">+ Register Bus</Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                School Bus Fleet &amp; Occupancy Report ({filteredBuses.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={busSearch}
                  onChange={(e) => setBusSearch(e.target.value)}
                  placeholder="Search bus no, reg #, driver..."
                  className="w-56 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={busStatusFilter}
                  onChange={(e) => setBusStatusFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="maintenance">In Maintenance</option>
                  <option value="inactive">Inactive</option>
                </select>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsv("Bus_Fleet_Report.csv", [
                      "Bus No,Registration,Driver,Driver Phone,Conductor,Capacity,Allocated,Available,Monthly Revenue,Status",
                      ...filteredBuses.map(
                        (b) =>
                          `"${b.bus_number}","${b.registration_no}","${b.driver_name}","${b.driver_phone}","${b.conductor_name}",${b.capacity},${b.allocated_students_count},${b.available_seats},"${b.monthly_revenue}","${b.status}"`,
                      ),
                    ])
                  }
                >
                  Export Bus Report
                </Button>
              </div>
            </div>
            {filteredBuses.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No buses registered yet. Add your school buses above to track fleet occupancy and reports.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2">Bus</th>
                      <th className="px-3 py-2">Reg. No</th>
                      <th className="px-3 py-2">Driver &amp; Helper</th>
                      <th className="px-3 py-2">Assigned Routes</th>
                      <th className="px-3 py-2">Occupancy</th>
                      <th className="px-3 py-2">Compliance Expiry</th>
                      <th className="px-3 py-2 text-right">Revenue</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredBuses.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-bold">{b.bus_number}</td>
                        <td className="px-3 py-2 font-mono">{b.registration_no || "—"}</td>
                        <td className="px-3 py-2">
                          <div>{b.driver_name || "—"} {b.driver_phone ? `(${b.driver_phone})` : ""}</div>
                          {b.conductor_name ? (
                            <div className="text-[11px] text-slate-500">
                              Helper: {b.conductor_name}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {b.assigned_routes.join(", ") || "Unassigned"}
                        </td>
                        <td className="px-3 py-2 tabular-nums">
                          {b.allocated_students_count} / {b.capacity} ({b.available_seats} free)
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-500">
                          <div>Ins: {b.insurance_expiry || "—"}</div>
                          <div>Fit: {b.fitness_expiry || "—"}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          ₹{b.monthly_revenue}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              b.status === "active"
                                ? "green"
                                : b.status === "maintenance"
                                  ? "amber"
                                  : "neutral"
                            }
                          >
                            {b.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                const nextStatus =
                                  b.status === "active" ? "maintenance" : "active";
                                await apiRequest(`/operations/transport/buses/${b.id}`, {
                                  method: "PATCH",
                                  body: JSON.stringify({ status: nextStatus }),
                                });
                                await loadAll();
                              }}
                            >
                              {b.status === "active" ? "Set Maintenance" : "Set Active"}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={async () => {
                                if (!window.confirm(`Delete bus "${b.bus_number}"?`)) return;
                                await apiRequest(`/operations/transport/buses/${b.id}`, {
                                  method: "DELETE",
                                });
                                await loadAll();
                              }}
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* TAB 4: BUS SCHEDULE & MAINTENANCE */}
      {activeTab === "bus_schedule" ? (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Add Bus Trip Schedule or Maintenance Log
              </h3>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setScType("trip_schedule")}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    scType === "trip_schedule"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600"
                  }`}
                >
                  Daily Bus Timings
                </button>
                <button
                  type="button"
                  onClick={() => setScType("maintenance")}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    scType === "maintenance"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600"
                  }`}
                >
                  Maintenance / Service Log
                </button>
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                try {
                  await apiRequest("/operations/transport/schedules", {
                    method: "POST",
                    body: JSON.stringify({
                      record_type: scType,
                      bus_id: scBusId || null,
                      route_id: scType === "trip_schedule" ? scRouteId || null : null,
                      shift_label: scShift,
                      departure_time: scType === "trip_schedule" ? scDepart.trim() : "",
                      arrival_time: scType === "trip_schedule" ? scArrive.trim() : "",
                      maintenance_type: scType === "maintenance" ? scMaintType.trim() : "",
                      scheduled_date: scType === "maintenance" ? scDate : null,
                      cost: scType === "maintenance" ? scCost || "0" : "0",
                      status: scType === "trip_schedule" ? "on_time" : "scheduled",
                      notes: scNotes.trim(),
                    }),
                  });
                  setNotice(
                    scType === "trip_schedule"
                      ? "Saved bus shift schedule."
                      : "Logged bus maintenance entry.",
                  );
                  setScNotes("");
                  await loadAll();
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : "Failed to save schedule/maintenance.",
                  );
                }
              }}
              className="grid gap-3 md:grid-cols-5"
            >
              <Select
                label="Select Bus"
                value={scBusId}
                onChange={(e) => setScBusId(e.target.value)}
              >
                <option value="">-- Optional Bus --</option>
                {buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bus_number} ({b.registration_no || "Fleet"})
                  </option>
                ))}
              </Select>

              {scType === "trip_schedule" ? (
                <>
                  <Select
                    label="Bus Route"
                    value={scRouteId}
                    onChange={(e) => setScRouteId(e.target.value)}
                  >
                    <option value="">-- Select Route --</option>
                    {routes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.route_code} — {r.route_name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="Shift"
                    value={scShift}
                    onChange={(e) => setScShift(e.target.value)}
                  >
                    <option value="Morning Pickup">Morning Pickup</option>
                    <option value="Afternoon Drop">Afternoon Drop</option>
                    <option value="Special / Exam Trip">Special / Exam Trip</option>
                  </Select>
                  <Input
                    label="Departure Time"
                    value={scDepart}
                    onChange={(e) => setScDepart(e.target.value)}
                    placeholder="07:00 AM"
                    required
                  />
                  <Input
                    label="Arrival Time"
                    value={scArrive}
                    onChange={(e) => setScArrive(e.target.value)}
                    placeholder="08:10 AM"
                    required
                  />
                </>
              ) : (
                <>
                  <Select
                    label="Maintenance Type"
                    value={scMaintType}
                    onChange={(e) => setScMaintType(e.target.value)}
                  >
                    <option value="Routine Service">Routine Service / Oil Change</option>
                    <option value="Tyre / Brake Check">Tyre &amp; Brake Service</option>
                    <option value="Fitness / RTO Inspection">Fitness / RTO Inspection</option>
                    <option value="Mechanical Repair">Mechanical Repair</option>
                  </Select>
                  <Input
                    label="Scheduled Date"
                    type="date"
                    value={scDate}
                    onChange={(e) => setScDate(e.target.value)}
                    required
                  />
                  <Input
                    label="Estimated / Actual Cost (₹)"
                    type="number"
                    value={scCost}
                    onChange={(e) => setScCost(e.target.value)}
                  />
                  <Input
                    label="Remarks / Workshop Notes"
                    value={scNotes}
                    onChange={(e) => setScNotes(e.target.value)}
                    placeholder="Brake pads & filter..."
                  />
                </>
              )}

              <div className="md:col-span-5 flex justify-end">
                <Button type="submit">
                  {scType === "trip_schedule" ? "+ Save Bus Schedule" : "+ Save Maintenance Log"}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Bus Schedules &amp; Maintenance Tracker ({filteredSchedules.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={scheduleSearch}
                  onChange={(e) => setScheduleSearch(e.target.value)}
                  placeholder="Search bus, route, shift, service..."
                  className="w-60 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={scheduleTypeFilter}
                  onChange={(e) =>
                    setScheduleTypeFilter(
                      e.target.value as "all" | "trip_schedule" | "maintenance",
                    )
                  }
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="all">All Records</option>
                  <option value="trip_schedule">Bus Trip Schedules</option>
                  <option value="maintenance">Maintenance &amp; Service</option>
                </select>
              </div>
            </div>
            {filteredSchedules.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No bus schedules or maintenance records logged yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Bus</th>
                      <th className="px-3 py-2">Route / Service Details</th>
                      <th className="px-3 py-2">Timing / Date</th>
                      <th className="px-3 py-2 text-right">Cost</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredSchedules.map((s) => (
                      <tr key={s.id}>
                        <td className="px-3 py-2">
                          <Badge tone={s.record_type === "trip_schedule" ? "blue" : "amber"}>
                            {s.record_type === "trip_schedule" ? "Trip Timing" : "Maintenance"}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 font-medium">{s.bus_label || "—"}</td>
                        <td className="px-3 py-2">
                          {s.record_type === "trip_schedule" ? (
                            <div>
                              <span className="font-semibold">{s.shift_label}</span>
                              {s.route_label ? ` • ${s.route_label}` : ""}
                            </div>
                          ) : (
                            <div>
                              <span className="font-semibold">{s.maintenance_type}</span>
                              {s.notes ? ` — ${s.notes}` : ""}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 tabular-nums">
                          {s.record_type === "trip_schedule"
                            ? `${s.departure_time || "—"} → ${s.arrival_time || "—"}`
                            : s.scheduled_date || "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {s.record_type === "maintenance" ? `₹${s.cost}` : "—"}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              s.status === "on_time" || s.status === "completed"
                                ? "green"
                                : s.status === "delayed"
                                  ? "amber"
                                  : "neutral"
                            }
                          >
                            {s.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex gap-1.5">
                            {s.record_type === "maintenance" && s.status !== "completed" ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={async () => {
                                  await apiRequest(`/operations/transport/schedules/${s.id}`, {
                                    method: "PATCH",
                                    body: JSON.stringify({ status: "completed" }),
                                  });
                                  await loadAll();
                                }}
                              >
                                Mark Completed
                              </Button>
                            ) : s.record_type === "trip_schedule" ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={async () => {
                                  const next = s.status === "on_time" ? "delayed" : "on_time";
                                  await apiRequest(`/operations/transport/schedules/${s.id}`, {
                                    method: "PATCH",
                                    body: JSON.stringify({ status: next }),
                                  });
                                  await loadAll();
                                }}
                              >
                                {s.status === "on_time" ? "Mark Delayed" : "Mark On Time"}
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={async () => {
                                await apiRequest(`/operations/transport/schedules/${s.id}`, {
                                  method: "DELETE",
                                });
                                await loadAll();
                              }}
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* TAB 5: ALLOCATE STUDENTS TO BUS */}
      {activeTab === "allocate_students" ? (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Assign Students to Bus Route &amp; Stop</h3>
                <p className="text-xs text-slate-500">
                  Filter students by class/section, choose their bus route and pickup location, and allocate in bulk.
                </p>
              </div>
              <Badge tone="blue">{selectedStudentIds.size} student(s) selected</Badge>
            </div>

            {routes.length === 0 ? (
              <p className="text-xs text-slate-500">
                Add at least one route in the <strong>Bus Routes</strong> tab first.
              </p>
            ) : (
              <>
                <div className="grid gap-3 md:grid-cols-4">
                  <Select
                    label="Target Bus Route"
                    value={allocRouteId}
                    onChange={(e) => {
                      setAllocRouteId(e.target.value);
                      setAllocStopId("");
                    }}
                  >
                    {routes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.route_code} — {r.route_name} ({r.vehicle_number || "Bus"})
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="Location / Pickup Stop"
                    value={allocStopId}
                    onChange={(e) => setAllocStopId(e.target.value)}
                  >
                    <option value="">-- Route Base Fee / Custom Stop --</option>
                    {stopsForAllocRoute.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.location_name} (₹{st.monthly_charge})
                      </option>
                    ))}
                  </Select>
                  <Input
                    label="Stop Label (if custom)"
                    value={allocCustomStop}
                    onChange={(e) => setAllocCustomStop(e.target.value)}
                    placeholder="Main Chowk / Village Stop"
                  />
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Input
                        label="Monthly Charge (₹)"
                        type="number"
                        step="0.01"
                        value={allocFee}
                        onChange={(e) => setAllocFee(e.target.value)}
                      />
                    </div>
                    <Button
                      disabled={selectedStudentIds.size === 0 || !allocRouteId}
                      onClick={async () => {
                        setError(null);
                        setNotice(null);
                        try {
                          const res = await apiRequest<{
                            allocated_count: number;
                            route_code: string;
                            monthly_fee: string;
                          }>("/operations/transport/allocations/bulk", {
                            method: "POST",
                            body: JSON.stringify({
                              route_id: allocRouteId,
                              student_ids: Array.from(selectedStudentIds),
                              stop_id: allocStopId || null,
                              pickup_stop: allocCustomStop.trim(),
                              monthly_fee: allocFee ? allocFee : null,
                            }),
                          });
                          setSelectedStudentIds(new Set());
                          setNotice(
                            `Allocated ${res.allocated_count} student(s) to route ${res.route_code} at ₹${res.monthly_fee}/month.`,
                          );
                          await loadAll();
                        } catch (err) {
                          setError(
                            err instanceof Error
                              ? err.message
                              : "Failed to allocate students to bus.",
                          );
                        }
                      }}
                    >
                      Allocate ({selectedStudentIds.size})
                    </Button>
                  </div>
                </div>

                {/* Candidate Student Filters */}
                <div className="grid gap-2 pt-2 sm:grid-cols-2 lg:grid-cols-5">
                  <input
                    type="text"
                    value={allocStudentSearch}
                    onChange={(e) => setAllocStudentSearch(e.target.value)}
                    placeholder="Search student, adm #, father, address..."
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                  <select
                    value={allocClassFilter}
                    onChange={(e) => {
                      setAllocClassFilter(e.target.value);
                      setAllocSectionFilter("all");
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="all">All Classes</option>
                    {distinctClasses.map((cn) => (
                      <option key={cn} value={cn}>
                        Class: {cn}
                      </option>
                    ))}
                  </select>
                  <select
                    value={allocSectionFilter}
                    onChange={(e) => setAllocSectionFilter(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="all">All Sections</option>
                    {sections
                      .filter(
                        (sec) =>
                          allocClassFilter === "all" || sec.class_name === allocClassFilter,
                      )
                      .map((sec) => (
                        <option key={sec.id} value={sec.id}>
                          {sec.class_name} - {sec.name}
                        </option>
                      ))}
                  </select>
                  <select
                    value={allocStatusFilter}
                    onChange={(e) =>
                      setAllocStatusFilter(
                        e.target.value as "unallocated" | "all" | "allocated",
                      )
                    }
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="unallocated">Not Allocated Yet</option>
                    <option value="all">All Active Students</option>
                    <option value="allocated">Already Allocated (Reassign)</option>
                  </select>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const next = new Set(selectedStudentIds);
                        for (const s of filteredCandidateStudents.slice(0, 100)) {
                          next.add(s.id);
                        }
                        setSelectedStudentIds(next);
                      }}
                    >
                      Select Shown
                    </Button>
                    {selectedStudentIds.size > 0 ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedStudentIds(new Set())}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="px-3 py-2">Select</th>
                        <th className="px-3 py-2">Adm #</th>
                        <th className="px-3 py-2">Student Name</th>
                        <th className="px-3 py-2">Father</th>
                        <th className="px-3 py-2">Class &amp; Section</th>
                        <th className="px-3 py-2">Address / Current Bus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCandidateStudents.slice(0, 120).map((s) => {
                        const existingAlloc = allocatedByStudentId.get(s.id);
                        return (
                          <tr key={s.id}>
                            <td className="px-3 py-1.5">
                              <input
                                type="checkbox"
                                checked={selectedStudentIds.has(s.id)}
                                onChange={(e) => {
                                  const next = new Set(selectedStudentIds);
                                  if (e.target.checked) next.add(s.id);
                                  else next.delete(s.id);
                                  setSelectedStudentIds(next);
                                }}
                              />
                            </td>
                            <td className="px-3 py-1.5 font-mono">{s.admission_no}</td>
                            <td className="px-3 py-1.5 font-medium">{s.full_name}</td>
                            <td className="px-3 py-1.5 text-slate-500">{s.father_name || "—"}</td>
                            <td className="px-3 py-1.5">{s.section_label || "Unassigned"}</td>
                            <td className="px-3 py-1.5 text-slate-500">
                              {existingAlloc
                                ? `${existingAlloc.route_code} (${existingAlloc.pickup_stop || "Route"})`
                                : s.address || "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Allocated Students Bus Manifest ({filteredManifest.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={manifestSearch}
                  onChange={(e) => setManifestSearch(e.target.value)}
                  placeholder="Search student, adm #, stop, route..."
                  className="w-60 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={manifestRouteFilter}
                  onChange={(e) => setManifestRouteFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="all">All Bus Routes</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.route_code} — {r.route_name}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsv("Student_Bus_Allocations.csv", [
                      "Admission No,Student Name,Father Name,Class & Section,Phone,Route Code,Route Name,Vehicle,Pickup Stop,Monthly Charge",
                      ...filteredManifest.map(
                        (a) =>
                          `"${a.admission_no}","${a.student_name}","${a.father_name}","${a.section_label}","${a.phone}","${a.route_code}","${a.route_name}","${a.vehicle_number}","${a.pickup_stop}","${a.monthly_fee}"`,
                      ),
                    ])
                  }
                >
                  Export Manifest CSV
                </Button>
              </div>
            </div>
            {filteredManifest.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No students allocated to school buses yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2">Adm #</th>
                      <th className="px-3 py-2">Student</th>
                      <th className="px-3 py-2">Class</th>
                      <th className="px-3 py-2">Phone</th>
                      <th className="px-3 py-2">Bus Route</th>
                      <th className="px-3 py-2">Pickup Location</th>
                      <th className="px-3 py-2 text-right">Monthly Fee</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredManifest.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2 font-mono">{a.admission_no}</td>
                        <td className="px-3 py-2 font-semibold">{a.student_name}</td>
                        <td className="px-3 py-2">{a.section_label || "—"}</td>
                        <td className="px-3 py-2 font-mono">{a.phone || "—"}</td>
                        <td className="px-3 py-2">
                          <span className="font-medium">{a.route_code}</span> — {a.route_name}
                        </td>
                        <td className="px-3 py-2">{a.pickup_stop || "—"}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          ₹{a.monthly_fee}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              await apiRequest(`/operations/transport/allocations/${a.id}`, {
                                method: "DELETE",
                              });
                              setNotice(`Removed ${a.student_name} from route ${a.route_code}.`);
                              await loadAll();
                            }}
                          >
                            Remove
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
