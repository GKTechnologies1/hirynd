import React, { useState, useEffect, useCallback } from "react";
import { jobScraperApi } from "@/services/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import {
  DollarSign,
  TrendingUp,
  Layers,
  Users,
  RefreshCw,
  Calendar,
  Globe,
  Briefcase,
  ShieldAlert,
  ExternalLink,
  CheckCircle2,
  Cpu,
} from "lucide-react";

interface ScrapingCostAnalyticsModalProps {
  open: boolean;
  onClose: () => void;
}

export const ScrapingCostAnalyticsModal: React.FC<ScrapingCostAnalyticsModalProps> = ({
  open,
  onClose,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [data, setData] = useState<any>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedPortal, setSelectedPortal] = useState("all");

  const loadCostData = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const params: any = {};
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
      if (selectedPortal !== "all") params.portal = selectedPortal;
      if (forceRefresh) params.refresh = true;

      const res = await jobScraperApi.costReports(params);
      setData(res.data);
    } catch (err) {
      console.error("Failed to load cost analytics:", err);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, selectedPortal]);

  const handleReconcileWithApify = async () => {
    setReconciling(true);
    try {
      const res = await jobScraperApi.reconcileCosts();
      toast({
        title: "Synced with Apify Billing",
        description: `Updated ${res.data?.updated_records || 0} cost record(s) across ${res.data?.updated_executions || 0} session(s) (delta: $${Number(res.data?.total_cost_delta_usd || 0).toFixed(4)}).`,
      });
      await loadCostData(true);
    } catch (err: any) {
      toast({
        title: "Apify Sync Failed",
        description: err.response?.data?.error || err.message,
        variant: "destructive",
      });
    } finally {
      setReconciling(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadCostData();
    }
  }, [open, loadCostData]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 bg-emerald-50 rounded-lg text-emerald-700">
                <DollarSign className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-slate-900">
                  Scraping Financial & Cost Analytics
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Metered infrastructure & API provider expenditures across sessions and roles. (Strictly Admin-Only)
                </DialogDescription>
              </div>
            </div>
            <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200 text-xs">
              Confidential Admin
            </Badge>
          </div>
        </DialogHeader>

        {/* Filter Controls Bar */}
        <div className="flex flex-wrap items-center gap-2.5 p-2.5 bg-slate-50 rounded-lg border border-slate-200 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">From:</span>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 text-xs w-36 bg-white"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">To:</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 text-xs w-36 bg-white"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Portal:</span>
            <select
              value={selectedPortal}
              onChange={(e) => setSelectedPortal(e.target.value)}
              className="h-8 text-xs bg-white border border-slate-200 rounded px-2"
            >
              <option value="all">All Portals</option>
              <option value="linkedin, indeed, glassdoor">Multi-Board (LinkedIn/Indeed/Glassdoor)</option>
              <option value="linkedin">LinkedIn</option>
              <option value="indeed">Indeed</option>
              <option value="glassdoor">Glassdoor</option>
              <option value="dice">Dice</option>
              <option value="monster">Monster</option>
              <option value="ziprecruiter">ZipRecruiter</option>
              <option value="ats_direct">Direct Company Portals (Free ATS)</option>
            </select>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={handleReconcileWithApify}
              disabled={reconciling || loading}
              className="h-8 text-xs font-semibold border-indigo-200 text-indigo-700 hover:bg-indigo-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${reconciling ? "animate-spin" : ""}`} />
              {reconciling ? "Syncing Apify..." : "Sync Costs from Apify"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadCostData(true)}
              disabled={loading}
              className="h-8 text-xs font-semibold"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
              Apply Filters
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="py-20 text-center text-slate-400">
            <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
            Aggregating audited provider usage records...
          </div>
        ) : (
          <div className="space-y-4 py-1 text-xs">
            {/* Apify Account Billing Reconciliation Card */}
            {data?.apify_billing?.configured && !data?.apify_billing?.error && (
              <Card className={`p-3.5 border ${Math.abs(data.apify_billing.discrepancy_usd || 0) > 1 ? "bg-amber-50/70 border-amber-300" : "bg-slate-50 border-slate-200"}`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-indigo-700" />
                    <span className="font-bold text-slate-900 text-xs">
                      Apify Live Billing Cycle Reconciliation
                      {data.apify_billing.cycle_start && data.apify_billing.cycle_end && (
                        <span className="font-normal text-slate-500 ml-1.5">
                          ({data.apify_billing.cycle_start.slice(0, 10)} → {data.apify_billing.cycle_end.slice(0, 10)})
                        </span>
                      )}
                    </span>
                  </div>
                  {Math.abs(data.apify_billing.discrepancy_usd || 0) > 0.05 ? (
                    <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-300 text-[10px]">
                      Variance: ${Number(data.apify_billing.discrepancy_usd).toFixed(4)}
                      {data.apify_billing.unreconciled_underbilled_count > 0 ? ` (${data.apify_billing.unreconciled_underbilled_count} unsettled rows)` : ""}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3" /> Matched to Apify
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="bg-white rounded border p-2">
                    <span className="text-[10px] text-slate-500 block">Apify Account Total</span>
                    <span className="font-bold text-slate-900">${Number(data.apify_billing.apify_cycle_total_usd || 0).toFixed(4)}</span>
                  </div>
                  <div className="bg-white rounded border p-2">
                    <span className="text-[10px] text-slate-500 block">Apify Actor Charges ({data.apify_billing.apify_actor_runs_count || 0} runs)</span>
                    <span className="font-bold text-indigo-700">${Number(data.apify_billing.apify_actor_spend_usd || 0).toFixed(4)}</span>
                  </div>
                  <div className="bg-white rounded border p-2">
                    <span className="text-[10px] text-slate-500 block">Hyrind DB Cycle Spend ({data.apify_billing.db_cycle_calls_count || 0} calls)</span>
                    <span className="font-bold text-emerald-700">${Number(data.apify_billing.db_cycle_total_usd || 0).toFixed(4)}</span>
                  </div>
                  <div className="bg-white rounded border p-2">
                    <span className="text-[10px] text-slate-500 block">Apify Monthly Cap</span>
                    <span className="font-bold text-slate-900">
                      {data.apify_billing.apify_monthly_limit_usd != null ? `$${Number(data.apify_billing.apify_monthly_limit_usd).toFixed(2)}` : "N/A"}
                    </span>
                  </div>
                </div>
              </Card>
            )}

            {/* Top Metric Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Card className="p-3.5 bg-gradient-to-br from-emerald-50 to-emerald-100/30 border-emerald-200">
                <span className="text-[11px] font-bold text-emerald-700 uppercase block">Total Metered Spend</span>
                <span className="text-2xl font-extrabold text-emerald-800">
                  ${Number(data?.total_spend_usd || 0).toFixed(4)}
                </span>
                <span className="text-[10px] text-emerald-600 block mt-0.5">USD billable usage</span>
              </Card>
              <Card className="p-3.5 bg-gradient-to-br from-blue-50 to-blue-100/30 border-blue-200">
                <span className="text-[11px] font-bold text-blue-700 uppercase block">Total API Calls</span>
                <span className="text-2xl font-extrabold text-blue-800">
                  {(data?.total_api_calls || 0).toLocaleString()}
                </span>
                <span className="text-[10px] text-blue-600 block mt-0.5">Actor execution runs</span>
              </Card>
              <Card className="p-3.5 bg-gradient-to-br from-purple-50 to-purple-100/30 border-purple-200">
                <span className="text-[11px] font-bold text-purple-700 uppercase block">Jobs Scraped</span>
                <span className="text-2xl font-extrabold text-purple-800">
                  {(data?.total_jobs_scraped || 0).toLocaleString()}
                </span>
                <span className="text-[10px] text-purple-600 block mt-0.5">
                  Avg ${(Number(data?.total_spend_usd || 0) / Math.max(1, data?.total_jobs_scraped || 1)).toFixed(4)} / job
                </span>
              </Card>
            </div>

            {/* Grid 2-cols: By Portal and By Profile */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {/* Cost by Portal */}
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Globe className="h-4 w-4 text-primary" />
                    Expenditure by Portal Source
                  </span>
                </div>
                <div className="max-h-52 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/50 border-b text-[11px] text-slate-600 font-medium">
                      <tr>
                        <th className="py-1.5 px-3">Portal</th>
                        <th className="py-1.5 px-3 text-right">Runs</th>
                        <th className="py-1.5 px-3 text-right">Collected</th>
                        <th className="py-1.5 px-3 text-right">Spend (USD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data?.by_portal || []).map((p: any) => (
                        <tr key={p.portal} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-semibold text-slate-900">{p.portal}</td>
                          <td className="py-2 px-3 text-right text-slate-600">{p.api_calls}</td>
                          <td className="py-2 px-3 text-right text-slate-600">{p.items_collected}</td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700">
                            ${Number(p.cost_usd).toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Cost by Initiating Profile */}
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Users className="h-4 w-4 text-primary" />
                    Attribution by Initiating Profile
                  </span>
                </div>
                <div className="max-h-52 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/50 border-b text-[11px] text-slate-600 font-medium">
                      <tr>
                        <th className="py-1.5 px-3">Profile</th>
                        <th className="py-1.5 px-3 text-right">Sessions</th>
                        <th className="py-1.5 px-3 text-right">API Calls</th>
                        <th className="py-1.5 px-3 text-right">Total Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data?.by_profile || []).map((prof: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-medium text-slate-900 truncate max-w-[150px]">
                            {prof.email}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-600">{prof.sessions_count}</td>
                          <td className="py-2 px-3 text-right text-slate-600">{prof.api_calls}</td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700">
                            ${Number(prof.cost_usd).toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Cost by Target Role */}
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b flex items-center gap-1.5">
                <Briefcase className="h-4 w-4 text-primary" />
                Top 10 Roles by Scraping Cost
              </div>
              <div className="max-h-52 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/50 border-b text-[11px] text-slate-600 font-medium">
                    <tr>
                      <th className="py-1.5 px-3">Role</th>
                      <th className="py-1.5 px-3 text-right">API Calls</th>
                      <th className="py-1.5 px-3 text-right">Jobs Collected</th>
                      <th className="py-1.5 px-3 text-right">Total Cost (USD)</th>
                      <th className="py-1.5 px-3 text-right">Cost / Job</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.by_role || []).map((r: any, i: number) => (
                      <tr key={i} className="hover:bg-slate-50/60">
                        <td className="py-2 px-3 font-semibold text-slate-900">{r.role}</td>
                        <td className="py-2 px-3 text-right text-slate-600">{r.api_calls}</td>
                        <td className="py-2 px-3 text-right text-slate-600">{r.items_collected}</td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-700">
                          ${Number(r.cost_usd).toFixed(4)}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-500">
                          ${(Number(r.cost_usd) / Math.max(1, r.items_collected || 1)).toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Apify Actors Breakdown */}
            {(data?.apify_billing?.by_apify_actor || []).length > 0 && (
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Cpu className="h-4 w-4 text-indigo-600" />
                    Actual Apify Spend by Actor (Current Cycle)
                  </span>
                  <span className="text-[10px] text-slate-500">Live from Apify /v2/actor-runs</span>
                </div>
                <div className="max-h-52 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/50 border-b text-[11px] text-slate-600 font-medium">
                      <tr>
                        <th className="py-1.5 px-3">Apify Actor</th>
                        <th className="py-1.5 px-3">Portal</th>
                        <th className="py-1.5 px-3 text-right">Runs (OK / Aborted)</th>
                        <th className="py-1.5 px-3 text-right">Apify Spend (USD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.apify_billing.by_apify_actor.map((a: any) => (
                        <tr key={a.actor_id} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-900">
                            {a.actor_name}
                            <span className="text-[10px] text-slate-400 ml-1">({a.actor_id})</span>
                          </td>
                          <td className="py-2 px-3 text-slate-700">{a.portal_label}</td>
                          <td className="py-2 px-3 text-right text-slate-600">
                            {a.runs_count} ({a.succeeded_count} / {a.aborted_or_failed_count})
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-indigo-700">
                            ${Number(a.total_usd).toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Recent Actor Run Ledger */}
            {(data?.recent_records || []).length > 0 && (
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Layers className="h-4 w-4 text-primary" />
                    Recent Actor Run Cost Ledger (Latest 50)
                  </span>
                </div>
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/50 border-b text-[11px] text-slate-600 font-medium">
                      <tr>
                        <th className="py-1.5 px-3">Date</th>
                        <th className="py-1.5 px-3">Role</th>
                        <th className="py-1.5 px-3">Portal</th>
                        <th className="py-1.5 px-3 text-right">Items</th>
                        <th className="py-1.5 px-3 text-right">Cost (USD)</th>
                        <th className="py-1.5 px-3 text-right">Apify Run</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recent_records.map((rec: any) => (
                        <tr key={rec.id} className="hover:bg-slate-50/60">
                          <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">{formatDateTime(rec.created_at)}</td>
                          <td className="py-1.5 px-3 font-medium text-slate-900 truncate max-w-[160px]">{rec.role_name}</td>
                          <td className="py-1.5 px-3 text-slate-600">{rec.source_portal}</td>
                          <td className="py-1.5 px-3 text-right text-slate-600">{rec.items_count}</td>
                          <td className="py-1.5 px-3 text-right font-semibold text-emerald-700">
                            ${Number(rec.cost_usd).toFixed(4)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono text-[10px]">
                            {rec.apify_console_url ? (
                              <a
                                href={rec.apify_console_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-primary hover:underline inline-flex items-center gap-1"
                              >
                                {rec.run_id?.slice(0, 10)} <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              <span className="text-slate-400">{rec.run_id || "—"}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="border-t pt-3 flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose} className="h-8 text-xs">
            Close Financial Analytics
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ScrapingCostAnalyticsModal;

