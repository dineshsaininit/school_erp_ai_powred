"use client";
import { Bus, MapPin, Navigation, Phone, Route, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Card, PageHeader, Progress, Skeleton, StatCard } from "@/components/ui";

export default function TransportPage() {
  const { user } = useAuth();
  const r = useApi(() => api.transport.routes());
  // Routes are not linked to students yet, so a parent is not shown a bus that may not be their child's.
  if (user?.role === "PARENT" || user?.role === "STUDENT") return (
    <>
      <PageHeader title="Transport" subtitle="School bus" />
      <Card className="p-8 text-center text-sm text-muted"><Bus className="mx-auto mb-3 h-8 w-8 text-subtle" />Bus routes are not linked to students in the app yet. Please ask the school office for your child&apos;s bus, stop and timings.</Card>
    </>
  );
  const routes = r.data;
  return (
    <>
      <PageHeader title="Transport" subtitle="Routes, vehicles and drivers" />
      {(
        <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatCard label="Routes" value={r.data?.length ?? "–"} icon={<Route className="h-5 w-5" />} />
          <StatCard label="Students using transport" value={r.data?.reduce((a, x) => a + x.students, 0) ?? "–"} icon={<Users className="h-5 w-5" />} accent="violet" />
          <StatCard label="Seat utilisation" value={r.data?.length ? `${Math.round((100 * r.data.reduce((a, x) => a + x.students, 0)) / Math.max(1, r.data.reduce((a, x) => a + x.capacity, 0)))}%` : "–"} icon={<Bus className="h-5 w-5" />} accent="info" />
          <StatCard label="Total seats" value={r.data?.reduce((a, x) => a + x.capacity, 0) ?? "–"} icon={<Navigation className="h-5 w-5" />} accent="success" hint="Live bus tracking is not connected" />
        </div>
      )}
      {!routes ? <Skeleton className="h-96 rounded-2xl" /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {routes.map((x) => (
            <Card key={x.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-lg shadow-orange-500/20"><Bus className="h-6 w-6" /></span>
                  <div><p className="font-display font-semibold">{x.name}</p><p className="font-mono text-xs text-muted">{x.vehicleNo}</p></div>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-between rounded-xl bg-surface-2 p-3 text-sm">
                <div><p className="text-xs text-muted">Driver</p><p className="font-semibold">{x.driver}</p></div>
                <a href={`tel:${x.driverPhone}`} className="flex items-center gap-1.5 text-sm font-semibold text-primary"><Phone className="h-4 w-4" /> {x.driverPhone}</a>
              </div>
              <ol className="relative mt-5 space-y-0">
                {x.stops.map((s, i) => {
                  const passed = false;
                  return (
                    <li key={s.name} className="relative flex items-center gap-3 pb-4 last:pb-0">
                      {i < x.stops.length - 1 && <span className={cn("absolute left-[7px] top-4 h-full w-0.5", passed ? "bg-success" : "bg-border")} />}
                      <span className={cn("relative z-[1] grid h-4 w-4 place-items-center rounded-full ring-4 ring-surface", passed ? "bg-success" : "bg-border")}></span>
                      <MapPin className="h-3.5 w-3.5 text-subtle" />
                      <span className={cn("flex-1 text-sm", i === x.stops.length - 1 && "font-semibold")}>{s.name}</span>
                      <span className="text-xs font-semibold tabular-nums text-muted">{s.time}</span>
                    </li>
                  );
                })}
              </ol>
              <div className="mt-5"><div className="mb-1 flex justify-between text-xs"><span className="text-muted">Occupancy</span><b>{x.students}/{x.capacity}</b></div><Progress value={(100 * x.students) / x.capacity} tone={x.students / x.capacity > 0.9 ? "warning" : "primary"} className="h-1.5" /></div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
