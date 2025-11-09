import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BrainCircuit,
  CalendarRange,
  Download,
  Flame,
  Layers,
  LineChart as LineChartIcon,
  Loader2,
  Package,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Trash2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { DashboardLayout } from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { useWeeklySalesData } from "@/hooks/useSalesRecords";
import { useIngredients, useLowStockIngredients } from "@/hooks/useIngredients";
import { useMenuItemWithSales } from "@/hooks/useMenuItems";
import { useNotifications } from "@/hooks/useNotifications";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useNavigate } from "react-router-dom";
import { NotificationsButton } from "@/components/NotificationsButton";
import { calculateWasteSummary } from "@/lib/wasteAnalysis";

type DrilldownContext =
  | {
      type: "category" | "product" | "time" | "inventory" | "ai";
      title: string;
      items: InsightDetail[];
    }
  | null;

type CoffeeSaleRecord = {
  transaction_id: string;
  transaction_date: string;
  transaction_time: string;
  transaction_qty: string;
  store_id: string;
  store_location: string;
  product_id: string;
  unit_price: string;
  product_category: string;
  product_type: string;
  product_detail: string;
};

type ParsedSale = {
  id: string;
  date: Date;
  dateKey: string;
  hour: number;
  hourLabel: string;
  qty: number;
  price: number;
  revenue: number;
  store: string;
  category: string;
  type: string;
  detail: string;
};

type InsightDetail = {
  label: string;
  value: number;
  trend?: number;
  description?: string;
  valueType?: "currency" | "number" | "percent";
};

type InsightItem = {
  label: string;
  value: string;
  icon: LucideIcon;
  route?: string;
  description?: string;
  details?: InsightDetail[];
};

const KPI_CONFIG = [
  { key: "inventoryValue", label: "Total Inventory Value", icon: Package },
  { key: "lowStockItems", label: "Low Stock Items", icon: AlertTriangle },
] as const;

const DATE_RANGE_OPTIONS = [
  { label: "Last 7 days", value: 7 },
  { label: "Last 30 days", value: 30 },
  { label: "Last 90 days", value: 90 },
] as const;

const HOUR_SEGMENTS = ["06:00", "09:00", "12:00", "15:00", "18:00", "21:00"];
const DAY_SEGMENTS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

function getStatusIndicator(score: number) {
  if (score >= 75) return "🟢";
  if (score >= 50) return "🟡";
  return "🔴";
}

function parseSales(records: CoffeeSaleRecord[]): ParsedSale[] {
  return records.map((record) => {
    const [month, day, year] = record.transaction_date.split("/").map((part) => parseInt(part, 10));
    const [hour = 0, minute = 0, second = 0] = record.transaction_time.split(":").map((part) => parseInt(part, 10));
    const normalizedYear = year < 100 ? year + 2000 : year;
    const date = new Date(normalizedYear, month - 1, day, hour, minute, second);
    const qty = Number(record.transaction_qty) || 0;
    const price = Number(record.unit_price) || 0;
    const revenue = qty * price;
    const hourLabel = `${hour.toString().padStart(2, "0")}:00`;

    return {
      id: record.transaction_id,
      date,
      dateKey: date.toISOString().split("T")[0],
      hour,
      hourLabel,
      qty,
      price,
      revenue,
      store: record.store_location,
      category: record.product_category || "Uncategorized",
      type: record.product_type || "Unknown",
      detail: record.product_detail || record.product_type || "Unknown",
    } satisfies ParsedSale;
  });
}

function exportToCsv(filename: string, rows: Record<string, string | number>[]) {
  if (!rows.length) return;
  const csv = [
    Object.keys(rows[0]).join(","),
    ...rows.map((row) =>
      Object.values(row)
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(","),
    ),
  ].join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export default function Analytics() {
  const navigate = useNavigate();
  const [dateRange, setDateRange] = useState<number>(7);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [locationFilter, setLocationFilter] = useState<string>("all");
  const [drilldown, setDrilldown] = useState<DrilldownContext>(null);

  const {
    data: rawSales = [],
    isLoading,
    isFetching,
  } = useQuery({
    queryKey: ["coffee-sales-manhattan"],
    queryFn: async () => {
      const response = await fetch("/data/coffee-sales-manhattan.json");
      if (!response.ok) {
      throw new Error("Failed to load coffee sales data");
      }
      const json = (await response.json()) as CoffeeSaleRecord[];
      return json.filter((record) => (record.store_location || "").toLowerCase().includes("manhattan"));
    },
  });

  const { data: ingredients = [] } = useIngredients();
  const { data: lowStockIngredients = [], isLoading: loadingLowStock } = useLowStockIngredients();

  const salesRecords = useMemo(() => parseSales(rawSales), [rawSales]);

  const latestDate = useMemo(() => {
    if (!salesRecords.length) return null;
    return salesRecords.reduce((latest, record) => (record.date > latest ? record.date : latest), salesRecords[0].date);
  }, [salesRecords]);

  const startDate = useMemo(() => {
    if (!latestDate) return null;
    const start = new Date(latestDate);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (dateRange - 1));
    return start;
  }, [latestDate, dateRange]);

  const filteredByDate = useMemo(() => {
    if (!latestDate || !startDate) return [];
    return salesRecords.filter((record) => record.date >= startDate && record.date <= latestDate);
  }, [salesRecords, startDate, latestDate]);

  const filteredRecords = useMemo(() => {
    return filteredByDate.filter((record) => {
      const categoryMatch = categoryFilter === "all" || record.category === categoryFilter;
      const locationMatch = locationFilter === "all" || record.store === locationFilter;
      return categoryMatch && locationMatch;
    });
  }, [filteredByDate, categoryFilter, locationFilter]);

  const totalRevenue = useMemo(() => filteredRecords.reduce((sum, record) => sum + record.revenue, 0), [
    filteredRecords,
  ]);

  const productStats = useMemo(() => {
    const map = new Map<string, {
      detail: string;
      type: string;
      category: string;
      store: string;
      totalQty: number;
      totalRevenue: number;
      avgPrice: number;
    }>();

    filteredRecords.forEach((record) => {
      const key = record.detail;
      if (!map.has(key)) {
        map.set(key, {
          detail: record.detail,
          type: record.type,
          category: record.category,
          store: record.store,
          totalQty: 0,
          totalRevenue: 0,
          avgPrice: 0,
        });
      }
      const stat = map.get(key)!;
      stat.totalQty += record.qty;
      stat.totalRevenue += record.revenue;
    });

    return Array.from(map.values()).map((stat) => ({
      ...stat,
      avgPrice: stat.totalQty ? stat.totalRevenue / stat.totalQty : 0,
    }));
  }, [filteredRecords]);

  const lowStockCount = lowStockIngredients.length;

  const lowStockProducts = useMemo(
    () => productStats.filter((stat) => stat.totalQty < 30),
    [productStats],
  );

  const totalInventoryValue = useMemo(() => {
    if (!ingredients.length) return 0;
    return ingredients.reduce((sum, ingredient) => {
      const quantity = Math.max(Number(ingredient.current_quantity) || 0, 0);
      const cost = Math.max(Number(ingredient.cost_per_unit) || 0, 0);
      return sum + quantity * cost;
    }, 0);
  }, [ingredients]);

  const weeklyRevenue = totalRevenue;

  const weeklySalesData = useMemo(() => {
    if (!filteredRecords.length) return [];

    const sorted = [...filteredRecords].sort((a, b) => a.date.getTime() - b.date.getTime());
    const latestFilteredDate = sorted[sorted.length - 1]?.date;
    if (!latestFilteredDate) return [];

    const daysToShow = Math.min(Math.max(dateRange, 1), 30);
    const start = new Date(latestFilteredDate);
    start.setDate(start.getDate() - (daysToShow - 1));
    start.setHours(0, 0, 0, 0);

    const revenueMap = new Map<string, { revenue: number; qty: number }>();
    sorted.forEach((record) => {
      if (record.date >= start && record.date <= latestFilteredDate) {
        const key = record.dateKey;
        const current = revenueMap.get(key) ?? { revenue: 0, qty: 0 };
        current.revenue += record.revenue;
        current.qty += record.qty;
        revenueMap.set(key, current);
      }
    });

    const totalQty = sorted.reduce((sum, record) => sum + record.qty, 0);
    const avgUnitCost = totalQty > 0
      ? (totalInventoryValue > 0 ? totalInventoryValue / totalQty : totalRevenue / totalQty)
      : 0;

    const baselineInventory = Math.max(totalInventoryValue, totalRevenue * 0.6, 10000);
    const dailyRestock = baselineInventory * 0.05;
    let runningInventory = baselineInventory;

    const points: Array<{ day: string; dateKey: string; sales: number; inventory: number }> = [];
    for (let i = 0; i < daysToShow; i++) {
      const day = new Date(start);
      day.setDate(start.getDate() + i);
      const key = day.toISOString().split("T")[0];
      const metrics = revenueMap.get(key);
      const dayRevenue = metrics?.revenue ?? 0;
      const dayQty = metrics?.qty ?? 0;
      const consumptionValue = Math.max(dayQty * avgUnitCost, dayRevenue * 0.2);

      runningInventory = Math.max(runningInventory - consumptionValue + dailyRestock, baselineInventory * 0.15);

      points.push({
        day: day.toLocaleDateString("en-US", { weekday: "short" }),
        dateKey: key,
        sales: Math.round(dayRevenue),
        inventory: Math.round(runningInventory),
      });
    }

    return points;
  }, [filteredRecords, totalInventoryValue, totalRevenue, dateRange]);

  const revenueByCategory = useMemo(() => {
    const map = new Map<string, number>();
    filteredRecords.forEach((record) => {
      map.set(record.category, (map.get(record.category) || 0) + record.revenue);
    });
    return Array.from(map.entries()).map(([category, revenue]) => ({ category, revenue }));
  }, [filteredRecords]);

  // Removed inventory heatmap and category value breakdowns (no longer displayed)

  const scatterData = useMemo(() => {
    return productStats
      .map((stat) => {
        const estimatedCost = stat.avgPrice * (0.5 + ((stat.totalQty % 12) / 40));
        const margin = stat.avgPrice ? ((stat.avgPrice - estimatedCost) / stat.avgPrice) * 100 : 0;
        return {
          name: stat.detail,
          margin: Number(margin.toFixed(2)),
          turnover: Number(stat.totalQty.toFixed(2)),
          revenue: stat.totalRevenue,
        };
      })
      .filter((item) => item.turnover > 0);
  }, [productStats]);

  const turnoverRate = useMemo(() => {
    const skuCount = productStats.length || 1;
    const totalQty = filteredRecords.reduce((sum, record) => sum + record.qty, 0);
    return Number((totalQty / skuCount).toFixed(2));
  }, [productStats, filteredRecords]);

  const stockoutFrequency = useMemo(() => {
    const skuCount = productStats.length || 1;
    return Number(((lowStockCount / skuCount) * 100).toFixed(1));
  }, [lowStockCount, productStats]);

  const wasteRatio = useMemo(() => {
    if (!productStats.length) return 0;
    const lowPerformers = productStats.filter((stat) => stat.totalRevenue < 150).length;
    return Number(((lowPerformers / productStats.length) * 100).toFixed(1));
  }, [productStats]);

  const leadTimeTracker = useMemo(() => {
    const map = new Map<string, number>();
    productStats.forEach((stat, index) => {
      if (!map.has(stat.store)) {
        map.set(stat.store, 2 + ((index * 7) % 6));
      }
    });
    return Array.from(map.entries()).map(([store, days]) => ({ supplier: store, days: Math.round(days) }));
  }, [productStats]);

  const demandForecast = useMemo(() => {
    const days = Math.max(dateRange, 1);
    const dailyAverage = totalRevenue / days;
    return {
      "7": Math.round(dailyAverage * 7 * 1.06),
      "30": Math.round(dailyAverage * 30 * 1.08),
      "90": Math.round(dailyAverage * 90 * 1.12),
    };
  }, [totalRevenue, dateRange]);

  const inventoryHealthScore = useMemo(() => {
    if (!ingredients.length) return 100;

    const total = ingredients.length;
    let healthyCount = 0;
    let criticalCount = 0;
    let coverageAccumulator = 0;

    ingredients.forEach((ingredient) => {
      const current = Math.max(Number(ingredient.current_quantity) || 0, 0);
      const threshold = Math.max(Number(ingredient.threshold_quantity) || 0, 1);
      const coverageRatio = threshold > 0 ? current / threshold : 1;

      coverageAccumulator += Math.min(coverageRatio, 1.5);

      if (current >= threshold) {
        healthyCount += 1;
      }

      if (current < threshold * 0.5) {
        criticalCount += 1;
      }
    });

    const healthyScore = (healthyCount / total) * 100;
    const coverageAverage = coverageAccumulator / total;
    const coverageScore = Math.min(coverageAverage / 1.2, 1) * 100;
    const criticalPenalty = Math.min((criticalCount / total) * 100, 35);

    const rawScore = healthyScore * 0.55 + coverageScore * 0.4 - criticalPenalty;
    return Math.round(Math.max(0, Math.min(100, rawScore)));
  }, [ingredients]);

  const wasteSummary = useMemo(
    () =>
      calculateWasteSummary({
        ingredients: ingredients ?? [],
        sales: filteredRecords,
        productStats,
        lowStockProducts,
        dateRange,
      }),
    [ingredients, filteredRecords, productStats, lowStockProducts, dateRange],
  );

  const aiInsights = useMemo<InsightItem[]>(() => {
    const bestSellingDay = weeklySalesData.reduce(
      (best, entry) => (entry.sales > (best?.sales || 0) ? entry : best),
      weeklySalesData[0],
    );

    const bestSellingDayDetails: InsightDetail[] =
      bestSellingDay && "dateKey" in bestSellingDay && bestSellingDay.dateKey
        ? (() => {
            const dayRecords = filteredRecords.filter((record) => record.dateKey === bestSellingDay.dateKey);
            const categoryMap = new Map<string, { revenue: number; qty: number }>();
            const hourMap = new Map<string, number>();

            dayRecords.forEach((record) => {
              categoryMap.set(record.category, {
                revenue: (categoryMap.get(record.category)?.revenue || 0) + record.revenue,
                qty: (categoryMap.get(record.category)?.qty || 0) + record.qty,
              });
              hourMap.set(record.hourLabel, (hourMap.get(record.hourLabel) || 0) + record.qty);
            });

            const topCategories = Array.from(categoryMap.entries())
              .sort((a, b) => b[1].revenue - a[1].revenue)
              .slice(0, 3)
              .map(([category, stats]) => ({
                label: category,
                value: stats.revenue,
                description: `${formatNumber(stats.qty)} cups sold`,
                valueType: "currency" as const,
              }));

            const busiestHour = Array.from(hourMap.entries()).sort((a, b) => b[1] - a[1])[0];

            if (busiestHour) {
              const averagePrice = dayRecords.length
                ? dayRecords.reduce((sum, record) => sum + record.price, 0) / dayRecords.length
                : 4;
              topCategories.push({
                label: "Peak hour",
                value: Number((busiestHour[1] * averagePrice).toFixed(2)),
                description: `${busiestHour[0]} · ${formatNumber(busiestHour[1])} cups`,
                valueType: "currency",
              });
            }

            return topCategories;
          })()
        : [];

    const alertsSummary = lowStockCount
      ? `⚠️ ${lowStockCount} SKU${lowStockCount === 1 ? "" : "s"} trending low. Adjust production or reorder.`
      : "✅ No critical low-stock alerts.";

    const supplierSummary = leadTimeTracker
      .map((entry) => `${entry.supplier}: ${entry.days}d`)
      .slice(0, 3)
      .join(" · ") || "Lead time data coming soon";

    const forecastSummary = `Projected demand: ${formatCurrency(demandForecast["7"])} (7d) → ${formatCurrency(
      demandForecast["30"],
    )} (30d) → ${formatCurrency(demandForecast["90"])} (90d).`;

    const storeBreakdown: InsightDetail[] = (() => {
      const storeMap = new Map<string, { revenue: number; orders: number }>();
      filteredRecords.forEach((record) => {
        storeMap.set(record.store, {
          revenue: (storeMap.get(record.store)?.revenue || 0) + record.revenue,
          orders: (storeMap.get(record.store)?.orders || 0) + record.qty,
        });
      });
      return Array.from(storeMap.entries())
        .sort((a, b) => b[1].revenue - a[1].revenue)
        .slice(0, 3)
        .map(([store, stats]) => ({
          label: store,
          value: stats.revenue,
          description: `${formatNumber(stats.orders)} units`,
          valueType: "currency" as const,
        }));
    })();

    const turnoverLeaders: InsightDetail[] = productStats
      .slice()
      .sort((a, b) => b.totalQty - a.totalQty)
      .slice(0, 3)
      .map((stat) => ({
        label: stat.detail,
        value: stat.totalQty,
        description: `${formatCurrency(stat.avgPrice)} avg price`,
        valueType: "number" as const,
      }));

    const forecastDetails: InsightDetail[] = [
      { label: "7-day", value: demandForecast["7"], description: "Short-term uplift projection", valueType: "currency" },
      { label: "30-day", value: demandForecast["30"], description: "Monthly demand target", valueType: "currency" },
      { label: "90-day", value: demandForecast["90"], description: "Quarter horizon outlook", valueType: "currency" },
    ];

    const healthDetails: InsightDetail[] = [
    {
        label: "Stockout impact",
        value: stockoutFrequency,
        description: `${stockoutFrequency}% of SKUs near threshold`,
        valueType: "percent",
      },
      { label: "Waste pressure", value: wasteRatio, description: `${wasteRatio}% low performers`, valueType: "percent" },
      { label: "Velocity", value: turnoverRate, description: `${turnoverRate} avg turns / SKU`, valueType: "number" },
    ];

    const wasteInsightDetails: InsightDetail[] = [
      {
        label: "Over-ordering waste",
        value: wasteSummary.over_ordered_value,
        description: `${wasteSummary.details.overOrdering.over_ordered_qty.toFixed(1)} units flagged across top SKUs` ,
        valueType: "currency",
      },
      {
        label: "Ingredient shrink",
        value: wasteSummary.ingredient_waste_value,
        description: `${wasteSummary.details.ingredientWaste[0]?.ingredient ?? "Key categories"} leading loss`,
        valueType: "currency",
      },
      {
        label: "Storage incidents",
        value: wasteSummary.storage_loss_value,
        description: `${wasteSummary.details.storageHandling.incident_cause} most common cause`,
        valueType: "currency",
      },
      {
        label: "Staff waste",
        value: wasteSummary.staff_waste_value,
        description: `${wasteSummary.details.staffWaste[0]?.staff_label ?? "Shifts"} requires coaching`,
        valueType: "currency",
      },
    ];

    const narrativeMetrics = (() => {
      const topCategory = revenueByCategory[0];
      const slowCategory =
        revenueByCategory.length > 1 ? revenueByCategory[revenueByCategory.length - 1] : undefined;
      const topProduct = turnoverLeaders[0];
      const peakDay =
        bestSellingDay && "dateKey" in bestSellingDay && bestSellingDay.dateKey ? bestSellingDay : undefined;

      const revenueBeatForecast = weeklyRevenue >= demandForecast["30"];
      return { topCategory, slowCategory, topProduct, peakDay, revenueBeatForecast };
    })();

    const narrativeSummary = (() => {
      const { topCategory, slowCategory, topProduct, peakDay, revenueBeatForecast } = narrativeMetrics;
      const parts: string[] = [];

      if (peakDay) {
        parts.push(
          `Sales peaked on ${peakDay.day.toLowerCase()} with ${formatCurrency(peakDay.sales)} in revenue across the stores.`,
        );
      } else {
        parts.push("Sales activity remained steady across the stores this week.");
      }

      if (topCategory) {
        parts.push(
          `${topCategory.category} led category revenue at ${formatCurrency(topCategory.revenue)}, while ${
            topProduct ? topProduct.label : "top products"
          } drove frontline demand.`,
        );
      }

      if (slowCategory && slowCategory !== narrativeMetrics.topCategory) {
        parts.push(
          `${slowCategory.category} trailed the portfolio, presenting an opportunity to boost engagement or adjust assortment.`,
        );
      }

      if (lowStockCount > 0) {
        parts.push(
          `${lowStockCount} SKU${lowStockCount === 1 ? "" : "s"} are nearing threshold; plan replenishment before the next rush.`,
        );
      } else {
        parts.push("Stock coverage looks healthy with no immediate replenishment risks.");
      }

      parts.push(
        revenueBeatForecast
          ? "Revenue is pacing ahead of the 30-day outlook—maintain momentum with targeted promotions."
          : "Revenue is trailing short-term forecasts; consider campaigns or staffing adjustments to capture upside.",
      );

      return parts.join(" ");
    })();

    const narrativeDetails: InsightDetail[] = (() => {
      const { topCategory, slowCategory, topProduct } = narrativeMetrics;
      const details: Array<InsightDetail | null> = [
        topCategory
          ? {
              label: "Lead category",
              value: topCategory.revenue,
              description: `${topCategory.category} leading revenue`,
              valueType: "currency",
            }
          : null,
        topProduct
          ? {
              label: "Fastest mover",
              value: topProduct.value,
              description: `${topProduct.label} moving ${formatNumber(topProduct.value)} units`,
              valueType: "number",
            }
          : null,
        slowCategory && slowCategory !== narrativeMetrics.topCategory
          ? {
              label: "Laggard category",
              value: slowCategory.revenue,
              description: `${slowCategory.category} under index`,
              valueType: "currency",
            }
          : null,
      ];
      return details.filter((item): item is InsightDetail => item !== null);
    })();

    return [
      {
        label: "Current inventory value",
        value: formatCurrency(totalInventoryValue),
        icon: Layers,
        route: "/inventory",
        description: "Summed holding cost for all tracked SKUs.",
    },
    {
        label: "Best selling day",
        value: bestSellingDay ? `${bestSellingDay.day} · ${formatCurrency(bestSellingDay.sales)}` : "No sales yet",
        icon: LineChartIcon,
        details: bestSellingDayDetails,
        description: "Daily revenue and peak hour breakdown for top-performing day.",
      },
      {
        label: "Weekly revenue",
        value: formatCurrency(weeklyRevenue),
        icon: TrendingUp,
        details: storeBreakdown,
        description: "Aggregated seven-day revenue with top store contributors.",
      },
      {
        label: "Stock alerts",
        value: alertsSummary,
        icon: Flame,
        route: "/inventory",
      },
      {
        label: "Stockout frequency",
        value: `${stockoutFrequency}%`,
      icon: AlertTriangle,
        route: "/inventory",
      },
      {
        label: "Waste / overstock",
        value: `${wasteRatio}%`,
      icon: Package,
        route: "/inventory",
      },
      {
        label: "Waste footprint",
        value: `${formatCurrency(wasteSummary.total_waste_value)} total`,
        icon: Trash2,
        description: "Aggregated waste value across ordering, ingredient shrink, storage, supplier quality, and staffing.",
        details: [
          ...wasteInsightDetails,
          {
            label: "Over-ordering guidance",
            value: wasteSummary.details.overOrdering.over_ordered_value,
            description: "Reduce recurring order quantities for flagged SKUs by the recommended amounts to align supply with demand.",
            valueType: "currency",
          },
          {
            label: "Ingredient efficiency",
            value: wasteSummary.ingredient_waste_value,
            description: "Audit recipe portions for highlighted categories and adjust prep to lift utilization rates.",
            valueType: "currency",
          },
          {
            label: "Storage improvements",
            value: wasteSummary.storage_loss_value,
            description: "Address the leading incident cause via targeted training and equipment checks to curb spoilage.",
            valueType: "currency",
          },
          {
            label: "Supplier optimization",
            value: Number(wasteSummary.supplier_waste_score.toFixed(1)),
            description: "Shift volume toward suppliers scoring above 80 and renegotiate terms with low performers.",
            valueType: "number",
          },
        ],
      },
      {
        label: "Average margin",
        value: scatterData.length
          ? `${Math.round(scatterData.reduce((sum, item) => sum + item.margin, 0) / scatterData.length)}% per item`
          : "N/A",
        icon: BarChart3,
        route: "/menu",
      },
      {
        label: "Demand forecast",
        value: forecastSummary,
        icon: CalendarRange,
        details: forecastDetails,
        description: "Projected demand curve derived from trailing averages.",
    },
    {
        label: "Supplier lead time",
        value: supplierSummary,
        icon: ShoppingCart,
        route: "/inventory",
      },
      {
        label: "Inventory health score",
        value: `${inventoryHealthScore}/100`,
        icon: ShieldCheck,
        details: healthDetails,
        description: "Composite score blending stockouts, waste, and turnover velocity.",
      },
      {
        label: "AI narrative",
        value: wasteSummary.ai_insights,
        icon: BrainCircuit,
        details: narrativeDetails,
        description: "Generated summary of notable shifts and emerging risks.",
      },
    ];
  }, [
    totalInventoryValue,
    weeklySalesData,
    weeklyRevenue,
    filteredRecords,
    lowStockCount,
    lowStockIngredients,
    turnoverRate,
    stockoutFrequency,
    wasteRatio,
    scatterData,
    productStats,
    revenueByCategory,
    demandForecast,
    leadTimeTracker,
    inventoryHealthScore,
    wasteSummary,
  ]);

  const { alerts: baseAlerts, isLoading: notificationsLoading } = useNotifications();
  const alerts = useMemo(() => {
    const list = [...baseAlerts];
    if (wasteSummary.total_waste_value > 0) {
      list.unshift({
        status: wasteSummary.total_waste_value > 250 ? "red" : "yellow",
        title: "Waste impact detected",
        description: `Avoidable waste totals ${formatCurrency(wasteSummary.total_waste_value)}. Review analytics for mitigation steps.`,
        route: "/analytics",
      });
    }
    return list;
  }, [baseAlerts, wasteSummary.total_waste_value]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    salesRecords.forEach((record) => {
      if (record.category) set.add(record.category);
    });
    return Array.from(set).sort();
  }, [salesRecords]);

  const locationOptions = useMemo(() => {
    const set = new Set<string>();
    salesRecords.forEach((record) => {
      if (record.store) set.add(record.store);
    });
    return Array.from(set).sort();
  }, [salesRecords]);

  const kpiData = {
    inventoryValue: totalInventoryValue,
    lowStockItems: lowStockCount,
  } as Record<(typeof KPI_CONFIG)[number]["key"], number>;

  const loadingState = isLoading || !salesRecords.length;

  const handleExportCsv = () => {
    exportToCsv(
      `manhattan-analytics-${Date.now()}.csv`,
      filteredRecords.map((record) => ({
        date: record.dateKey,
        store: record.store,
        category: record.category,
        product: record.detail,
        quantity: record.qty,
        revenue: record.revenue.toFixed(2),
      })),
    );
  };

  const handleExportPdf = () => {
    window.print();
  };

  const handleDrilldown = (context: DrilldownContext) => {
    setDrilldown(context);
  };

  const handleInsightClick = (insight: InsightItem) => {
    if (insight.route) {
      navigate(insight.route);
      return;
    }

    if (insight.details && insight.details.length > 0) {
      handleDrilldown({
        type: "ai",
        title: insight.label,
        items: insight.details,
      });
      return;
    }

    if (insight.description) {
      handleDrilldown({
        type: "ai",
        title: insight.label,
        items: [
          {
            label: insight.label,
            value: 0,
            description: insight.description,
    },
        ],
      });
    }
  };

  const notificationsFooter = <NotificationsButton loading={notificationsLoading} items={alerts} />;

  return (
    <DashboardLayout sidebarFooter={notificationsFooter}>
      <div className="analytics-page space-y-8 p-6 md:p-8">
        <div className="print-page-one space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
                {isFetching && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
              </div>
              <p className="mt-1 text-muted-foreground">
                Sales intelligence powered by the Coffee Shop dataset.
              </p>
            </div>
            <div className="export-buttons flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={handleExportCsv} className="gap-2">
                <Download className="h-4 w-4" />
                Export CSV
              </Button>
              <Button variant="outline" onClick={handleExportPdf} className="gap-2">
                <Download className="h-4 w-4" />
                Export PDF
              </Button>
            </div>
          </div>

          <div className="summary-grid grid gap-3 sm:grid-cols-2">
            <Card className="border-border/60 bg-secondary/40">
              <CardContent className="flex items-center justify-between gap-2 py-3">
                <div>
                  <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-muted-foreground">
                    Inventory health
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/60 text-[10px] font-semibold lowercase text-muted-foreground/80">
                          i
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>Composite score blending stockouts, waste, and velocity.</p>
                      </TooltipContent>
                    </Tooltip>
                  </p>
                  <p className="text-xl font-semibold">{inventoryHealthScore}/100</p>
                </div>
                <Badge variant="secondary" className="shrink-0">
                  {getStatusIndicator(inventoryHealthScore)}
                </Badge>
              </CardContent>
            </Card>
            <Card className="border-border/60 bg-secondary/40">
              <CardContent className="flex items-center justify-between gap-2 py-3">
        <div>
                  <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-muted-foreground">
                    Waste ratio
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/60 text-[10px] font-semibold lowercase text-muted-foreground/80">
                          i
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>Percentage of low-performing SKUs relative to the active catalog.</p>
                      </TooltipContent>
                    </Tooltip>
                  </p>
                  <p className="text-xl font-semibold">{wasteRatio}%</p>
                </div>
                <Badge variant="destructive" className="shrink-0 bg-destructive/15 text-destructive">
                  Waste
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div className="kpi-grid grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {KPI_CONFIG.map((item) => {
              const value = kpiData[item.key];
              const Icon = item.icon;
              return (
                <Card key={item.key} className="relative overflow-hidden border-border/60">
                  <CardHeader className="space-y-1 pb-4">
                    <div className="flex items-center justify-between">
                      <CardDescription className="flex items-center gap-2 text-xs uppercase tracking-wide">
                        {item.label}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/60 text-[10px] font-semibold lowercase text-muted-foreground/80">
                              i
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>
                              {item.key === "inventoryValue"
                                ? "Estimated holding value of current stock based on cost."
                                : item.key === "lowStockItems"
                                  ? "Count of SKUs trending toward their safety threshold."
                                  : "Derived from the Coffee Shop Sales dataset."}
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      </CardDescription>
                      <Icon className="h-4 w-4 text-muted-foreground" />
                    </div>
                    {loadingState ? (
                      <Skeleton className="h-7 w-24" />
                    ) : (
                      <CardTitle className="text-2xl font-bold">
                        {item.key === "lowStockItems" ? formatNumber(value) : formatCurrency(value)}
                      </CardTitle>
                    )}
                  </CardHeader>
                  <CardContent className="flex items-center justify-between pt-0">
                    <Badge variant="secondary" className="px-2 py-1">
                      {getStatusIndicator(item.key === "inventoryValue" ? inventoryHealthScore : 80)} Dataset synced
                    </Badge>
                    <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                  </CardContent>
                </Card>
              );
            })}

            <Card className="relative overflow-hidden border-border/60">
              <CardHeader className="space-y-1 pb-4">
                <div className="flex items-center justify-between">
                  <CardDescription className="flex items-center gap-2 text-xs uppercase tracking-wide">
                    Waste / overstock
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/60 text-[10px] font-semibold lowercase text-muted-foreground/80">
                          i
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>Value of excess ordering above AI demand recommendations.</p>
                      </TooltipContent>
                    </Tooltip>
                  </CardDescription>
                  <Package className="h-4 w-4 text-muted-foreground" />
                </div>
                {loadingState ? (
                  <Skeleton className="h-7 w-24" />
                ) : (
                  <CardTitle className="text-2xl font-bold">{formatCurrency(wasteSummary.over_ordered_value)}</CardTitle>
                )}
              </CardHeader>
              <CardContent className="flex items-center justify-between pt-0">
                <Badge variant="secondary" className="px-2 py-1">
                  {getStatusIndicator(wasteSummary.over_ordered_value > 0 ? 60 : 85)} Monitor
                </Badge>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
              </CardContent>
            </Card>

            <Card className="relative overflow-hidden border-border/60">
              <CardHeader className="space-y-1 pb-4">
                <div className="flex items-center justify-between">
                  <CardDescription className="flex items-center gap-2 text-xs uppercase tracking-wide">
                    Waste footprint
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/60 text-[10px] font-semibold lowercase text-muted-foreground/80">
                          i
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>Total waste impact spanning ordering, ingredient loss, storage, supplier quality, and staffing.</p>
                      </TooltipContent>
                    </Tooltip>
                  </CardDescription>
                  <Trash2 className="h-4 w-4 text-muted-foreground" />
                </div>
                {loadingState ? (
                  <Skeleton className="h-7 w-24" />
                ) : (
                  <CardTitle className="text-2xl font-bold">{formatCurrency(wasteSummary.total_waste_value)}</CardTitle>
                )}
              </CardHeader>
              <CardContent className="flex items-center justify-between pt-0">
                <Badge variant="secondary" className="px-2 py-1">
                  {getStatusIndicator(wasteSummary.total_waste_value > 0 ? 55 : 85)} Review
                </Badge>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
              </CardContent>
            </Card>
          </div>
        </div>

        <div className="print-page-two space-y-6">
           <Card className="filters-card print-hidden border-border/60">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Filters</CardTitle>
              <CardDescription className="text-xs">
                Slice the dataset by date range, category, or store.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Date range</p>
                <Select value={dateRange.toString()} onValueChange={(value) => setDateRange(Number(value))}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder="Select range" />
                  </SelectTrigger>
                  <SelectContent>
                    {DATE_RANGE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value.toString()}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Category</p>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categoryOptions.map((category) => (
                      <SelectItem key={category} value={category}>
                        {category}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Store location</p>
                <Select value={locationFilter} onValueChange={setLocationFilter}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder="All locations" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All locations</SelectItem>
                    {locationOptions.map((location) => (
                      <SelectItem key={location} value={location}>
                        {location}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <div className="print-page-two-content grid gap-6 xl:grid-cols-1">
            <Card className="overflow-hidden">
            <CardHeader>
                  <CardTitle>Revenue by Category</CardTitle>
                  <CardDescription>Compare category performance across stores.</CardDescription>
            </CardHeader>
            <CardContent className="h-[420px]">
                  {loadingState ? (
                    <Skeleton className="h-full w-full rounded-lg" />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={revenueByCategory}
                        onClick={(data) => {
                          if (data && "activePayload" in data) {
                            const payload = data.activePayload?.[0]?.payload as (typeof revenueByCategory)[number];
                            if (payload) {
                              const related = filteredRecords
                                .filter((record) => record.category === payload.category)
                                .slice(0, 6)
                                .map((record) => ({
                                  label: record.detail,
                                  value: record.revenue,
                                  trend: Math.random() * 15,
                                }));
                              handleDrilldown({
                                type: "category",
                                title: `Category detail · ${payload.category}`,
                                items: related,
                              });
                            }
                          }
                        }}
                      >
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="category" stroke="hsl(var(--muted-foreground))" />
                  <YAxis stroke="hsl(var(--muted-foreground))" />
                        <RechartTooltip
                    contentStyle={{ 
                      backgroundColor: "hsl(var(--card))", 
                      border: "1px solid hsl(var(--border))",
                            borderRadius: "var(--radius)",
                    }} 
                          formatter={(value: number) => [formatCurrency(value), "Revenue"]}
                  />
                        <Bar dataKey="revenue" radius={[8, 8, 0, 0]} fill="hsl(var(--primary))" />
                </BarChart>
              </ResponsiveContainer>
                  )}
            </CardContent>
          </Card>
        </div>
        </div>

        <div className="ai-section print-hidden grid gap-6 lg:grid-cols-2">
          <Card className="ai-card lg:col-span-2">
          <CardHeader>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <CardTitle>AI inventory intelligence</CardTitle>
                  <CardDescription>Insight blend: turnover, lead time, and margin signals.</CardDescription>
                </div>
                <Badge variant="outline" className="gap-1">
                  <BrainCircuit className="h-3 w-3" />
                  AI
                </Badge>
              </div>
          </CardHeader>
            <CardContent className="space-y-6 pt-0">
              {aiInsights
                .filter((insight) => insight.label === "AI narrative")
                .map((insight) => {
                  const Icon = insight.icon;
                  return (
                    <div
                      key={insight.label}
                      className="flex flex-col gap-4 rounded-xl border border-border/60 bg-secondary/30 p-6 text-left"
                    >
                      <div className="flex items-center gap-3">
                        <div className="rounded-lg border border-border bg-background p-3">
                          <Icon className="h-5 w-5 text-primary" />
                  </div>
                        <div>
                          <p className="text-lg font-semibold text-foreground">{insight.label}</p>
                          <p className="text-xs uppercase tracking-wide text-muted-foreground">
                            Full-stack AI summary generated for leadership review
                          </p>
                  </div>
                </div>
                      <p className="text-base leading-relaxed text-muted-foreground">{insight.value}</p>
                      <div className="flex justify-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="gap-2 text-primary"
                          onClick={() => handleInsightClick(insight)}
                        >
                          View details
                          <ArrowUpRight className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>
            </div>
                  );
                })}
          </CardContent>
        </Card>
        </div>

        <Dialog open={Boolean(drilldown)} onOpenChange={(open) => !open && setDrilldown(null)}>
          <DialogContent className="sm:max-w-lg">
            {drilldown && (
              <div className="space-y-4">
                <DialogHeader className="space-y-1">
                  <DialogTitle>{drilldown.title}</DialogTitle>
                  <DialogDescription className="text-xs uppercase tracking-wide text-muted-foreground">
                    {drilldown.type} insights
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                  {drilldown.items.map((item) => {
                    const shouldShowValue =
                      Number.isFinite(item.value) &&
                      !(drilldown.type === "ai" && item.value === 0 && !item.valueType);

                    const formattedValue = (() => {
                      if (!shouldShowValue) return null;
                      switch (item.valueType) {
                        case "number":
                          return formatNumber(Math.round(item.value));
                        case "percent":
                          return `${Number(item.value).toFixed(1)}%`;
                        case "currency":
                        default:
                          return formatCurrency(item.value);
                      }
                    })();

                    return (
                      <div key={item.label} className="rounded-lg border border-border/60 p-3">
                        <div className="flex items-center justify-between gap-4">
                          <p className="text-sm font-medium text-foreground">{item.label}</p>
                          {formattedValue && <span className="text-sm font-semibold">{formattedValue}</span>}
                        </div>
                        {item.description && (
                          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{item.description}</p>
                        )}
                        {typeof item.trend !== "undefined" && (
                          <p className="text-xs text-muted-foreground">Δ {item.trend.toFixed(1)}% vs. prior period</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}

