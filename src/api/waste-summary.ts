import { calculateWasteSummary, type WasteSummaryResponse } from "@/lib/wasteAnalysis";

interface WasteSummaryRequest {
  ingredients: any[];
  sales: any[];
  productStats: any[];
  lowStockProducts: any[];
  dateRange: number;
}

export async function getWasteSummary(payload: WasteSummaryRequest): Promise<WasteSummaryResponse> {
  return calculateWasteSummary(payload);
}
