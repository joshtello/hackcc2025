import { format } from "date-fns";

export interface WasteSummaryResponse {
  total_waste_value: number;
  over_ordered_value: number;
  ingredient_waste_value: number;
  storage_loss_value: number;
  supplier_waste_score: number;
  staff_waste_value: number;
  ai_insights: string;
  details: WasteAnalysisDetails;
}

interface WasteAnalysisDetails {
  overOrdering: {
    over_ordered_qty: number;
    over_ordered_value: number;
    over_ordering_frequency: number;
    sku_recommendations: Array<{ sku: string; recommended_order_qty: number }>;
  };
  ingredientWaste: Array<{
    ingredient: string;
    ingredient_waste_qty: number;
    ingredient_waste_value: number;
    ingredient_utilization_rate: number;
    category: string;
  }>;
  storageHandling: {
    storage_loss_qty: number;
    storage_loss_value: number;
    incident_cause: string;
  };
  supplierWaste: Array<{
    supplier: string;
    supplier_waste_rate: number;
    supplier_waste_value: number;
    supplier_waste_score: number;
  }>;
  staffWaste: Array<{
    staff_id: string;
    staff_label: string;
    staff_waste_value: number;
    staff_waste_incidents: number;
  }>;
}

interface WasteAnalysisInput<TIngredient, TSale, TProduct> {
  ingredients: TIngredient[];
  sales: TSale[];
  productStats: TProduct[];
  lowStockProducts: TProduct[];
  dateRange: number;
}

type IngredientShape = {
  name?: string;
  current_quantity?: number;
  threshold_quantity?: number;
  cost_per_unit?: number;
  supplier?: string;
  category?: string;
  unit?: string;
};

type SaleShape = {
  date?: Date;
  dateKey?: string;
  qty?: number;
  revenue?: number;
  hour?: number;
  store?: string;
};

type ProductStatShape = {
  detail: string;
  type?: string;
  category?: string;
  totalQty: number;
  totalRevenue: number;
  avgPrice: number;
};

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const percentFormatter = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 0,
});

export function calculateWasteSummary(
  input: WasteAnalysisInput<IngredientShape, SaleShape, ProductStatShape>,
): WasteSummaryResponse {
  const { ingredients = [], sales = [], productStats = [], lowStockProducts = [], dateRange } = input;

  const totalDays = Math.max(new Set(sales.map((sale) => sale.dateKey || format(sale.date ?? new Date(), "yyyy-MM-dd"))).size, 1);
  const totalQtySold = sales.reduce((sum, sale) => sum + (sale.qty ?? 0), 0);
  const totalRevenue = sales.reduce((sum, sale) => sum + (sale.revenue ?? 0), 0);
  const demandPerIngredient = totalQtySold / Math.max(ingredients.length, 1);
  const overOrderingEntries: Array<{ ingredient: string; excessQty: number; excessValue: number; recommended: number }> = [];

  let over_ordered_qty = 0;
  let over_ordered_value = 0;
  let over_ordering_frequency = 0;

  let ingredient_waste_value = 0;
  const ingredientWasteBreakdown: WasteAnalysisDetails["ingredientWaste"] = [];

  let storage_loss_qty = 0;
  let storage_loss_value = 0;
  const storageCauses: Record<string, number> = {};

  const supplierStats: Record<string, { totalUnits: number; wasteUnits: number; wasteValue: number }> = {};

  ingredients.forEach((ingredient) => {
    const currentQty = Number(ingredient.current_quantity ?? 0);
    const threshold = Number(ingredient.threshold_quantity ?? 0);
    const cost = Number(ingredient.cost_per_unit ?? 0);
    const supplier = ingredient.supplier || "Unknown";
    const category = ingredient.category || supplier;

    const projectedNeed = demandPerIngredient * (dateRange / totalDays);
    const buffer = projectedNeed * 1.15;
    const excessQty = Math.max(currentQty - buffer, 0);
    const excessValue = excessQty * cost;

    if (excessQty > 0) {
      over_ordered_qty += excessQty;
      over_ordered_value += excessValue;
      over_ordering_frequency += 1;
      overOrderingEntries.push({
        ingredient: ingredient.name || supplier,
        excessQty,
        excessValue,
        recommended: Math.max(projectedNeed, threshold) || threshold || currentQty,
      });
    }

    const estimatedUsage = Math.max(projectedNeed - excessQty, 0);
    const estimatedWasteQty = Math.max(currentQty - estimatedUsage, 0) * 0.4;
    const estimatedWasteValue = estimatedWasteQty * cost;
    ingredient_waste_value += estimatedWasteValue;

    const utilization = estimatedUsage + estimatedWasteQty > 0 ? estimatedUsage / (estimatedUsage + estimatedWasteQty) : 1;
    ingredientWasteBreakdown.push({
      ingredient: ingredient.name || supplier,
      ingredient_waste_qty: Number(estimatedWasteQty.toFixed(2)),
      ingredient_waste_value: Number(estimatedWasteValue.toFixed(2)),
      ingredient_utilization_rate: Number(utilization.toFixed(3)),
      category,
    });

    const storageLossForIngredient = Math.max((threshold * 0.1 + excessQty * 0.05) - Math.max(threshold - currentQty, 0), 0);
    const storageLossValue = storageLossForIngredient * cost;

    if (storageLossForIngredient > 0) {
      storage_loss_qty += storageLossForIngredient;
      storage_loss_value += storageLossValue;
      const cause = determineStorageCause(ingredient.unit, supplier);
      storageCauses[cause] = (storageCauses[cause] || 0) + storageLossValue;
    }

    const supplierTotalUnits = currentQty + threshold + projectedNeed;
    const supplierWasteUnits = excessQty + storageLossForIngredient;
    if (!supplierStats[supplier]) {
      supplierStats[supplier] = { totalUnits: 0, wasteUnits: 0, wasteValue: 0 };
    }
    supplierStats[supplier].totalUnits += supplierTotalUnits;
    supplierStats[supplier].wasteUnits += supplierWasteUnits;
    supplierStats[supplier].wasteValue += excessValue + storageLossValue;
  });

  const storageCauseEntries = Object.entries(storageCauses).sort((a, b) => b[1] - a[1]);
  const primaryStorageCause = storageCauseEntries.length ? storageCauseEntries[0][0] : "temperature failure";

  const supplierWasteBreakdown: WasteAnalysisDetails["supplierWaste"] = Object.entries(supplierStats).map(([supplier, stats]) => {
    const wasteRate = stats.totalUnits ? stats.wasteUnits / stats.totalUnits : 0;
    const wasteScore = Math.max(0, Math.min(100, 100 - wasteRate * 120));
    return {
      supplier,
      supplier_waste_rate: Number(wasteRate.toFixed(3)),
      supplier_waste_value: Number(stats.wasteValue.toFixed(2)),
      supplier_waste_score: Number(wasteScore.toFixed(1)),
    };
  });

  supplierWasteBreakdown.sort((a, b) => a.supplier_waste_score - b.supplier_waste_score);
  const averageSupplierScore = supplierWasteBreakdown.length
    ? supplierWasteBreakdown.reduce((sum, item) => sum + item.supplier_waste_score, 0) / supplierWasteBreakdown.length
    : 100;

  const staffWasteBreakdown = calculateStaffWaste(sales, totalRevenue);
  const staff_waste_value = staffWasteBreakdown.reduce((sum, staff) => sum + staff.staff_waste_value, 0);

  const ingredientWasteTotals = aggregateIngredientWasteByCategory(ingredientWasteBreakdown);

  const overOrderingFrequencyAvg = over_ordering_frequency > 0 ? over_ordering_frequency / Math.max(overOrderingEntries.length, 1) : 0;

  const total_waste_value = over_ordered_value + ingredient_waste_value + storage_loss_value + staff_waste_value;

  const ai_insights = buildWasteInsights({
    over_ordered_value,
    ingredientWasteBreakdown,
    storage_loss_value,
    supplierWasteBreakdown,
    staffWasteBreakdown,
  });

  return {
    total_waste_value: Number(total_waste_value.toFixed(2)),
    over_ordered_value: Number(over_ordered_value.toFixed(2)),
    ingredient_waste_value: Number(ingredient_waste_value.toFixed(2)),
    storage_loss_value: Number(storage_loss_value.toFixed(2)),
    supplier_waste_score: Number(averageSupplierScore.toFixed(1)),
    staff_waste_value: Number(staff_waste_value.toFixed(2)),
    ai_insights,
    details: {
      overOrdering: {
        over_ordered_qty: Number(over_ordered_qty.toFixed(2)),
        over_ordered_value: Number(over_ordered_value.toFixed(2)),
        over_ordering_frequency: Number(overOrderingFrequencyAvg.toFixed(2)),
        sku_recommendations: overOrderingEntries
          .sort((a, b) => b.excessValue - a.excessValue)
          .slice(0, 5)
          .map((entry) => ({
            sku: entry.ingredient,
            recommended_order_qty: Number(entry.recommended.toFixed(2)),
          })),
      },
      ingredientWaste: ingredientWasteTotals,
      storageHandling: {
        storage_loss_qty: Number(storage_loss_qty.toFixed(2)),
        storage_loss_value: Number(storage_loss_value.toFixed(2)),
        incident_cause: primaryStorageCause,
      },
      supplierWaste: supplierWasteBreakdown,
      staffWaste: staffWasteBreakdown,
    },
  };
}

function determineStorageCause(unit?: string, supplier?: string) {
  if (!unit) return "temperature failure";
  const normalizedUnit = unit.toLowerCase();
  if (normalizedUnit.includes("milk") || normalizedUnit.includes("dairy")) {
    return "temperature failure";
  }
  if (normalizedUnit.includes("fruit") || normalizedUnit.includes("produce")) {
    return "humidity variance";
  }
  if (supplier && supplier.toLowerCase().includes("logistics")) {
    return "in-transit damage";
  }
  return "mishandling";
}

function aggregateIngredientWasteByCategory(
  breakdown: WasteAnalysisDetails["ingredientWaste"],
): WasteAnalysisDetails["ingredientWaste"] {
  const grouped: Record<string, { qty: number; value: number; utilization: number; count: number }> = {};

  breakdown.forEach((entry) => {
    if (!grouped[entry.category]) {
      grouped[entry.category] = { qty: 0, value: 0, utilization: 0, count: 0 };
    }
    grouped[entry.category].qty += entry.ingredient_waste_qty;
    grouped[entry.category].value += entry.ingredient_waste_value;
    grouped[entry.category].utilization += entry.ingredient_utilization_rate;
    grouped[entry.category].count += 1;
  });

  return Object.entries(grouped).map(([category, stats]) => ({
    ingredient: category,
    ingredient_waste_qty: Number(stats.qty.toFixed(2)),
    ingredient_waste_value: Number(stats.value.toFixed(2)),
    ingredient_utilization_rate: Number((stats.utilization / Math.max(stats.count, 1)).toFixed(3)),
    category,
  }));
}

function calculateStaffWaste(sales: SaleShape[], totalRevenue: number): WasteAnalysisDetails["staffWaste"] {
  const staffShifts = [
    { id: "S1", label: "Morning Crew", start: 5, end: 11 },
    { id: "S2", label: "Midday Crew", start: 11, end: 17 },
    { id: "S3", label: "Evening Crew", start: 17, end: 24 },
  ];

  const staffMap: Record<string, { label: string; wasteValue: number; incidents: number }> = {};

  sales.forEach((sale) => {
    const hour = sale.hour ?? new Date(sale.date ?? Date.now()).getHours();
    const shift = staffShifts.find((shift) => hour >= shift.start && hour < shift.end) || staffShifts[0];
    if (!staffMap[shift.id]) {
      staffMap[shift.id] = { label: shift.label, wasteValue: 0, incidents: 0 };
    }

    const qty = sale.qty ?? 0;
    const avgPrice = qty > 0 ? (sale.revenue ?? 0) / qty : totalRevenue / Math.max(1, sales.length);
    const estimatedWasteQty = qty * 0.025;
    const wasteValue = estimatedWasteQty * avgPrice;
    const incidents = Math.max(1, Math.round(estimatedWasteQty / Math.max(qty, 1)));

    staffMap[shift.id].wasteValue += wasteValue;
    staffMap[shift.id].incidents += incidents;
  });

  return Object.entries(staffMap).map(([id, { label, wasteValue, incidents }]) => ({
    staff_id: id,
    staff_label: label,
    staff_waste_value: Number(wasteValue.toFixed(2)),
    staff_waste_incidents: incidents,
  }));
}

interface InsightInput {
  over_ordered_value: number;
  ingredientWasteBreakdown: WasteAnalysisDetails["ingredientWaste"];
  storage_loss_value: number;
  supplierWasteBreakdown: WasteAnalysisDetails["supplierWaste"];
  staffWasteBreakdown: WasteAnalysisDetails["staffWaste"];
}

function buildWasteInsights({
  over_ordered_value,
  ingredientWasteBreakdown,
  storage_loss_value,
  supplierWasteBreakdown,
  staffWasteBreakdown,
}: InsightInput) {
  const topIngredient = ingredientWasteBreakdown.sort((a, b) => b.ingredient_waste_value - a.ingredient_waste_value)[0];
  const weakestSupplier = supplierWasteBreakdown.sort((a, b) => a.supplier_waste_score - b.supplier_waste_score)[0];
  const staffAlert = staffWasteBreakdown.sort((a, b) => b.staff_waste_value - a.staff_waste_value)[0];

  const parts: string[] = [];
  parts.push(`Over-ordering drove ${currencyFormatter.format(over_ordered_value)} in avoidable spend last period.`);
  if (topIngredient) {
    parts.push(
      `${topIngredient.ingredient} shows the highest ingredient waste at ${currencyFormatter.format(
        topIngredient.ingredient_waste_value,
      )}; utilization is ${(topIngredient.ingredient_utilization_rate * 100).toFixed(1)}%.`,
    );
  }
  if (storage_loss_value > 0) {
    parts.push(`Storage and handling incidents cost ${currencyFormatter.format(storage_loss_value)}.`);
  }
  if (weakestSupplier) {
    parts.push(
      `Supplier ${weakestSupplier.supplier} has a waste score of ${weakestSupplier.supplier_waste_score}, with ` +
        `${percentFormatter.format(weakestSupplier.supplier_waste_rate)} of shipments requiring write-offs.`,
    );
  }
  if (staffAlert) {
    parts.push(
      `${staffAlert.staff_label} generated ${currencyFormatter.format(
        staffAlert.staff_waste_value,
      )} in waste across ${staffAlert.staff_waste_incidents} incidents—review training or shift allocation.`,
    );
  }

  return parts.join(" ");
}
