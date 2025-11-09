import { useEffect, useMemo, useState } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Plus, AlertTriangle, Loader2, ClipboardEdit } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIngredients, useLowStockIngredients } from "@/hooks/useIngredients";
import { AddIngredientDialog } from "@/components/AddIngredientDialog";
import { ManualInventoryDialog } from "@/components/ManualInventoryDialog";
import { useToast } from "@/components/ui/use-toast";
import { useNotifications } from "@/hooks/useNotifications";
import { NotificationsButton } from "@/components/NotificationsButton";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";

export default function Inventory() {
  const { data: inventoryItems, isLoading } = useIngredients();
  const { data: lowStockItems } = useLowStockIngredients();
  const { alerts, isLoading: notificationsLoading } = useNotifications();
  const notificationsFooter = <NotificationsButton loading={notificationsLoading} items={alerts} />;
  const [isAddIngredientOpen, setIsAddIngredientOpen] = useState(false);
  const [isManualDialogOpen, setIsManualDialogOpen] = useState(false);
  const [manualInventory, setManualInventory] = useState<any[]>([]);
  const [dialogItems, setDialogItems] = useState<any[]>([]);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (inventoryItems) {
      setManualInventory(
        inventoryItems.map((item) => ({
          ...item,
          current_quantity: Math.max(Number(item.current_quantity) || 0, 0),
        }))
      );
    }
  }, [inventoryItems]);

  if (isLoading) {
    return (
      <DashboardLayout sidebarFooter={notificationsFooter}>
        <div className="flex items-center justify-center min-h-screen">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </DashboardLayout>
    );
  }

  const getStatus = (item: any) => {
    const quantity = Math.max(Number(item.current_quantity) || 0, 0);
    const threshold = Math.max(Number(item.threshold_quantity) || 0, 1);
    const percentage = (quantity / threshold) * 100;
    if (percentage < 30) return "critical";
    if (percentage < 50) return "low";
    return "ok";
  };

  const getAiRecommendation = (item: any) => {
    if (item.ai_recommendation_quantity) {
      return Number(item.ai_recommendation_quantity);
    }
    const raw = Math.max(Number(item.threshold_quantity) || 0, 0);
    return Math.ceil(raw * 1.5);
  };

  const manualDialogItems = useMemo(
    () =>
      (manualInventory || []).map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        aiQuantity: Number(getAiRecommendation(item) ?? 0),
        aiDisplay: item.ai_recommendation_display,
        currentQuantity: Number(item.current_quantity ?? 0),
      })),
    [manualInventory]
  );

  const handleManualSave = async ({
    updates,
    deletes = [],
  }: {
    updates: Array<{
      id: string;
      name: string;
      unit: string;
      currentQuantity: number;
    }>;
    deletes?: string[];
  }) => {
    setManualInventory((prev) =>
      prev
        .filter((item) => !deletes.includes(item.id))
        .map((item) => {
          const updated = updates.find((entry) => entry.id === item.id);
          if (!updated) return item;
          return {
            ...item,
            current_quantity: updated.currentQuantity,
          };
        }),
    );

    try {
      if (updates.length) {
        const payload = updates.map((item) => ({
          id: item.id,
          name: item.name,
          current_quantity: item.currentQuantity,
          threshold_quantity:
            manualInventory.find((inventoryItem) => inventoryItem.id === item.id)?.threshold_quantity ?? 0,
          cost_per_unit:
            manualInventory.find((inventoryItem) => inventoryItem.id === item.id)?.cost_per_unit ?? 0,
          unit: item.unit,
        }));

        const { error } = await supabase.from("ingredients").upsert(payload, { onConflict: "id" });
        if (error) throw error;
      }

      if (deletes.length) {
        const { error } = await supabase.from("ingredients").delete().in("id", deletes);
        if (error) throw error;
      }

      await queryClient.invalidateQueries({ queryKey: ["ingredients"] });
      await queryClient.invalidateQueries({ queryKey: ["low-stock-ingredients"] });

      toast({
        title: "Inventory updated",
        description: "Changes have been saved to Supabase.",
      });
    } catch (error) {
      console.error("Failed to update inventory", error);
      toast({
        title: "Update failed",
        description: "We couldn’t save your changes. Please try again.",
        variant: "destructive",
      });
      throw error;
    }
  };

  const handleTeachAI = (
    corrections: Array<{
      id: string;
      originalQuantity: number;
      correctedQuantity: number;
    }>
  ) => {
    console.debug(
      "Inventory corrections available for AI learning:",
      corrections
    );
  };

  return (
    <DashboardLayout sidebarFooter={notificationsFooter}>
      <div className="p-8 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Inventory</h1>
            <p className="text-muted-foreground mt-1">
              Track and manage your ingredient stock levels
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => {
                // Open manual dialog with all items
                setDialogItems(manualDialogItems);
                setIsManualDialogOpen(true);
              }}
              disabled={!manualInventory || manualInventory.length === 0}
            >
              <ClipboardEdit className="h-4 w-4" />
              Manual Inventory Update
            </Button>
            <Button
              className="gap-2"
              onClick={() => setIsAddIngredientOpen(true)}
            >
              <Plus className="h-4 w-4" />
              Add Ingredient
            </Button>
          </div>
        </div>

        {/* AI recommendations removed */}

        {/* Inventory Table */}
        <Card>
          <CardHeader>
            <CardTitle>Current Inventory</CardTitle>
            <CardDescription>
              All ingredients with stock levels and costs
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ingredient</TableHead>
                  <TableHead>Quantity</TableHead>
                  <TableHead>Cost</TableHead>
                  <TableHead>AI Recommended</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {manualInventory?.map((item) => {
                  const status = getStatus(item);
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.name}</TableCell>
                      <TableCell>
                        {Math.max(
                          Number(item.current_quantity) || 0,
                          0
                        ).toFixed(0)}{" "}
                        {item.unit}
                      </TableCell>
                      <TableCell>
                        ${Number(item.cost_per_unit).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {item.ai_recommendation_display || `${getAiRecommendation(item).toFixed(0)} ${item.unit}`}
                      </TableCell>
                      <TableCell>
                        {status === "critical" && (
                          <Badge variant="destructive" className="gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            Critical
                          </Badge>
                        )}
                        {status === "low" && (
                          <Badge variant="secondary" className="gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            Low Stock
                          </Badge>
                        )}
                        {status === "ok" && (
                          <Badge variant="outline">In Stock</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            // Quick restock: set current quantity to AI-recommended threshold (1.5x)
                            const recommended = getAiRecommendation(item);
                            const newQuantity =
                              recommended > 0
                                ? recommended
                                : Math.max(
                                    Number(item.current_quantity || 0),
                                    0
                                  );

                            // Optimistically update UI
                            setManualInventory((prev) =>
                              prev.map((it) =>
                                it.id === item.id
                                  ? { ...it, current_quantity: newQuantity }
                                  : it
                              )
                            );

                            // Persist change to Supabase
                            try {
                              const { error } = await supabase
                                .from("ingredients")
                                .upsert(
                                  {
                                    id: item.id,
                                    name: item.name,
                                    current_quantity: newQuantity,
                                    threshold_quantity: item.threshold_quantity,
                                    cost_per_unit: item.cost_per_unit,
                                    unit: item.unit,
                                  },
                                  { onConflict: "id" }
                                );

                              if (error) throw error;

                              await queryClient.invalidateQueries({ queryKey: ["ingredients"] });
                              await queryClient.invalidateQueries({ queryKey: ["low-stock-ingredients"] });
                            } finally {
                              const formattedRecommended =
                                item.ai_recommendation_display || `${recommended.toFixed(0)} ${item.unit}`;
                              toast({
                                title: "Restocked",
                                description: `${item.name} set to ${formattedRecommended}`,
                              });
                            }
                          }}
                        >
                          Restock
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      <AddIngredientDialog
        open={isAddIngredientOpen}
        onOpenChange={setIsAddIngredientOpen}
      />
      <ManualInventoryDialog
        open={isManualDialogOpen}
        onOpenChange={setIsManualDialogOpen}
        items={dialogItems}
        onSave={handleManualSave}
        onTeachAI={handleTeachAI}
      />
    </DashboardLayout>
  );
}
