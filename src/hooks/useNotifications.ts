import { useMemo } from "react";
import { useWeeklySalesData } from "@/hooks/useSalesRecords";
import { useLowStockIngredients } from "@/hooks/useIngredients";
import { useIngredients } from "@/hooks/useIngredients";

export interface NotificationAlert {
  status: "green" | "yellow" | "red";
  title: string;
  description: string;
  route: string;
}

export function useNotifications() {
  const { data: weeklyData, isLoading: loadingWeekly } = useWeeklySalesData();
  const { data: lowStockItems, isLoading: loadingLowStock } = useLowStockIngredients();
  const { data: ingredients, isLoading: loadingIngredients } = useIngredients();

  const alerts = useMemo<NotificationAlert[]>(() => {
    const result: NotificationAlert[] = [];

    const lowStockCount = lowStockItems?.length ?? 0;
    if (lowStockCount > 0) {
      result.push({
        status: lowStockCount > 5 ? "red" : lowStockCount > 2 ? "yellow" : "green",
        title: `${lowStockCount} items need restocking`,
        description: "Review reorder plan to prevent outages.",
        route: "/inventory",
      });
    }

    const weeklyTotals = weeklyData?.reduce((sum, day) => sum + (day.sales ?? 0), 0) ?? 0;
    if (weeklyTotals > 0) {
      result.push({
        status: "green",
        title: "Weekly revenue update",
        description: `Generated $${weeklyTotals.toLocaleString()} this week—explore analytics for category details.`,
        route: "/analytics",
      });
    }

    const expiring = (ingredients || []).filter((item) => Number(item.threshold_quantity ?? 0) > Number(item.current_quantity ?? 0));
    if (expiring.length) {
      result.push({
        status: "yellow",
        title: `${expiring.length} ingredients below threshold`,
        description: "Some items are trending toward stockout—consider redistribution.",
        route: "/inventory",
      });
    }

    if (!result.length) {
      result.push({
        status: "green",
        title: "All systems nominal",
        description: "Inventory levels and sales activity look stable today.",
        route: "/dashboard",
      });
    }

    return result;
  }, [ingredients, lowStockItems, weeklyData]);

  const isLoading = loadingWeekly || loadingLowStock || loadingIngredients;

  return { alerts: alerts.slice(0, 5), isLoading };
}
