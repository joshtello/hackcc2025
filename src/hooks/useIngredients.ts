import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import * as XLSX from "xlsx";

type InventoryRow = {
  id: string;
  name: string;
  current_quantity: number;
  threshold_quantity: number;
  cost_per_unit: number;
  unit: string;
  total_amount_formatted?: string;
  ai_recommendation_quantity: number;
  ai_recommendation_display: string;
};

async function fetchInventoryFromWorkbook(): Promise<InventoryRow[]> {
  const response = await fetch("/Inventory.xlsx");
  if (!response.ok) {
    throw new Error("Failed to load Inventory.xlsx");
  }

  const buffer = await response.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array" });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, string | number | null>>(sheet, { defval: null });

  return rows
    .map((row, index) => {
      const name = String(row["Ingredient"] ?? "").trim();
      const totalAmountRaw = String(row["Total Amount"] ?? "0").trim();
      const unitPriceRaw = String(row["Unit Price"] ?? "0").trim();
      const unitType = String(row["Unit Type"] ?? "units").trim();

      if (!name) {
        return null;
      }

      const { quantity: current_quantity, unit } = parseTotalAmount(totalAmountRaw);
      const cost_per_unit = parseUnitPrice(unitPriceRaw);
      const threshold = current_quantity * 0.35;

      return {
        id: `inventory-${index}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}`,
        name,
        current_quantity,
        threshold_quantity: threshold,
        cost_per_unit,
        unit: unit || unitType,
        total_amount_formatted: totalAmountRaw,
        ai_recommendation_quantity: 0,
        ai_recommendation_display: "",
      } satisfies InventoryRow;
    })
    .filter((row): row is InventoryRow => Boolean(row));
}

function parseTotalAmount(value: string) {
  if (!value) {
    return { quantity: 0, unit: "units" };
  }

  const cleaned = value.replace(/,/g, "").trim();
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*(.*)$/);

  if (!match) {
    return { quantity: 0, unit: "units" };
  }

  const quantity = Number(match[1]) || 0;
  const unit = match[2]?.trim() || "units";

  return { quantity, unit };
}

function parseUnitPrice(value: string) {
  if (!value) return 0;

  const cleaned = value.replace(/\$/g, "").trim();
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*(?:\/)?\s*(.*)$/);

  if (!match) return 0;

  const price = Number(match[1]) || 0;
  return price;
}

const SALES_DATA_PATH = "/data/coffee-sales-manhattan.json";

type SalesStats = {
  avgByCategory: Map<string, number>;
  avgByDetail: Map<string, number>;
  totalDailyDrinks: number;
};

let salesStatsCache: SalesStats | null = null;

async function fetchSalesStats(): Promise<SalesStats> {
  if (salesStatsCache) return salesStatsCache;

  const response = await fetch(SALES_DATA_PATH);
  if (!response.ok) {
    throw new Error("Failed to load coffee sales data");
  }

  const rows = (await response.json()) as Array<{
    transaction_date: string;
    transaction_qty: string;
    product_category: string;
    product_detail: string;
  }>;

  const dateSet = new Set<string>();
  const totalsByCategory = new Map<string, number>();
  const totalsByDetail = new Map<string, number>();
  let totalQty = 0;

  for (const row of rows) {
    const qty = Number(row.transaction_qty) || 0;
    const category = row.product_category?.trim();
    const detail = row.product_detail?.trim();

    dateSet.add(row.transaction_date);
    totalQty += qty;

    if (category) {
      totalsByCategory.set(category, (totalsByCategory.get(category) || 0) + qty);
    }

    if (detail) {
      totalsByDetail.set(detail, (totalsByDetail.get(detail) || 0) + qty);
    }
  }

  const dayCount = Math.max(dateSet.size, 1);
  const avgByCategory = new Map<string, number>();
  for (const [category, sum] of totalsByCategory.entries()) {
    avgByCategory.set(category, sum / dayCount);
  }

  const avgByDetail = new Map<string, number>();
  for (const [detail, sum] of totalsByDetail.entries()) {
    avgByDetail.set(detail, sum / dayCount);
  }

  salesStatsCache = {
    avgByCategory,
    avgByDetail,
    totalDailyDrinks: totalQty / dayCount,
  };

  return salesStatsCache;
}

type RecommendationConfig = {
  categories?: string[];
  details?: string[];
  perServing: number;
  bufferDays?: number;
  unit?: string;
  fallbackMultiplier?: number;
};

const RECOMMENDATION_CONFIG: Record<string, RecommendationConfig> = {
  "Coffee Beans": { categories: ["Coffee"], perServing: 18, bufferDays: 7, unit: "g" },
  Water: { categories: ["Coffee", "Tea", "Drinking Chocolate"], perServing: 250, bufferDays: 7, unit: "ml" },
  Milk: { categories: ["Coffee", "Drinking Chocolate"], perServing: 120, bufferDays: 7, unit: "ml" },
  "Chocolate Powder": { categories: ["Drinking Chocolate"], perServing: 12, bufferDays: 7, unit: "g" },
  "Matcha Powder": { categories: ["Tea"], perServing: 6, bufferDays: 7, unit: "g" },
  "Chai Tea Bag": { details: ["Chai"], perServing: 1, bufferDays: 7, unit: "bags", fallbackMultiplier: 0.9 },
  "Tea Bag": { categories: ["Tea"], perServing: 1, bufferDays: 7, unit: "bags" },
  Ice: { categories: ["Coffee", "Drinking Chocolate"], perServing: 80, bufferDays: 5, unit: "g" },
  Cups: { categories: ["Coffee", "Tea", "Drinking Chocolate"], perServing: 1, bufferDays: 7, unit: "units" },
};

function formatQuantity(quantity: number, unit: string) {
  const rounded = Math.max(Math.round(quantity), 0);
  return `${rounded.toLocaleString()} ${unit}`.trim();
}

function generateRecommendation(
  item: InventoryRow,
  stats: SalesStats,
): { quantity: number; display: string } {
  const config = RECOMMENDATION_CONFIG[item.name] ?? null;
  const unit = item.unit || config?.unit || "units";

  if (!config) {
    const fallbackQty = Math.max(item.threshold_quantity * 1.5, item.current_quantity * 1.2);
    return {
      quantity: fallbackQty,
      display: formatQuantity(fallbackQty, unit),
    };
  }

  const { categories = [], details = [], perServing, bufferDays = 7 } = config;
  let demand = 0;

  for (const category of categories) {
    demand += stats.avgByCategory.get(category) || 0;
  }

  for (const detail of details) {
    const matches = Array.from(stats.avgByDetail.entries()).filter(([name]) =>
      name.toLowerCase().includes(detail.toLowerCase()),
    );
    for (const [, value] of matches) {
      demand += value;
    }
  }

  if (demand === 0) {
    demand = stats.totalDailyDrinks * (config.fallbackMultiplier ?? 1.0) * 0.15;
  }

  const baseQuantity = demand * perServing * bufferDays;
  const randomized = baseQuantity * (0.9 + Math.random() * 0.25);

  return {
    quantity: randomized,
    display: formatQuantity(randomized, unit),
  };
}

async function enrichWithRecommendations(items: InventoryRow[]): Promise<InventoryRow[]> {
  try {
    const stats = await fetchSalesStats();
    return items.map((item) => {
      const recommendation = generateRecommendation(item, stats);
      return {
        ...item,
        ai_recommendation_quantity: recommendation.quantity,
        ai_recommendation_display: recommendation.display,
      };
    });
  } catch (error) {
    console.error("Failed to compute AI recommendations", error);
    return items.map((item) => {
      const fallbackQty = Math.max(item.threshold_quantity * 1.5, item.current_quantity * 1.2);
      return {
        ...item,
        ai_recommendation_quantity: fallbackQty,
        ai_recommendation_display: formatQuantity(fallbackQty, item.unit || "units"),
      };
    });
  }
}

export function useIngredients() {
  return useQuery({
    queryKey: ["ingredients"],
    queryFn: async () => {
      const { data, error } = await supabase.from("ingredients").select("*").order("name");

      if (error) throw error;

      let items: InventoryRow[];

      if (data && data.length) {
        items = data.map((item) => ({
          id: item.id ?? item.name,
          name: item.name,
          current_quantity: Number(item.current_quantity) || 0,
          threshold_quantity: Number(item.threshold_quantity) || 0,
          cost_per_unit: Number(item.cost_per_unit) || 0,
          unit: item.unit || "units",
          ai_recommendation_quantity: Number(item.ai_recommendation_quantity) || 0,
          ai_recommendation_display: item.ai_recommendation_display || "",
        } satisfies InventoryRow));
      }

      if (!data || data.length === 0) {
        const seeded = await fetchInventoryFromWorkbook();
        const upsertPayload = seeded.map((item) => ({
          id: item.id,
          name: item.name,
          current_quantity: item.current_quantity,
          threshold_quantity: item.threshold_quantity,
          cost_per_unit: item.cost_per_unit,
          unit: item.unit,
        }));
        await supabase.from("ingredients").upsert(upsertPayload, { onConflict: "id" });
        items = seeded;
      }

      const enriched = await enrichWithRecommendations(items);
      try {
        const payload = enriched.map((item) => ({
          id: item.id,
          name: item.name,
          current_quantity: item.current_quantity,
          threshold_quantity: item.threshold_quantity,
          cost_per_unit: item.cost_per_unit,
          unit: item.unit,
          ai_recommendation_quantity: item.ai_recommendation_quantity,
          ai_recommendation_display: item.ai_recommendation_display,
        }));
        await supabase.from("ingredients").upsert(payload, { onConflict: "id" });
      } catch (error) {
        console.error("Failed to persist inventory recommendations", error);
      }
      return enriched;
    },
    staleTime: 1000 * 60 * 5,
  });
}

export function useLowStockIngredients() {
  return useQuery({
    queryKey: ["low-stock-ingredients"],
    queryFn: async () => {
      const { data, error } = await supabase.from("ingredients").select("*").order("name");
      if (error) throw error;

      let items: InventoryRow[] = [];

      if (data && data.length) {
        items = data.map((item) => ({
          id: item.id ?? item.name,
          name: item.name,
          current_quantity: Number(item.current_quantity) || 0,
          threshold_quantity: Number(item.threshold_quantity) || 0,
          cost_per_unit: Number(item.cost_per_unit) || 0,
          unit: item.unit || "units",
          ai_recommendation_quantity: Number(item.ai_recommendation_quantity) || 0,
          ai_recommendation_display: item.ai_recommendation_display || "",
        }));
      } else {
        items = await fetchInventoryFromWorkbook();
      }

      const enriched = await enrichWithRecommendations(items);

      return enriched.filter((item) => item.current_quantity < item.threshold_quantity);
    },
    staleTime: 1000 * 60 * 5,
  });
}
