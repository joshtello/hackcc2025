import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, ArrowUpRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";

interface NotificationItem {
  status: "green" | "yellow" | "red";
  title: string;
  description: string;
  route: string;
}

interface NotificationsButtonProps {
  loading?: boolean;
  items?: NotificationItem[];
  className?: string;
}

export function NotificationsButton({ loading = false, items = [], className }: NotificationsButtonProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const badgeVariant = useMemo(() => (items.length ? "destructive" : "outline"), [items.length]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className={className ?? "w-full justify-between"}>
          <span className="flex items-center gap-2 text-sm font-medium">
            <Bell className="h-4 w-4" /> Notifications
          </span>
          <Badge variant={badgeVariant} className="ml-2">
            {items.length}
          </Badge>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72" align="end">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Alerts & notifications</p>
            <Badge variant="outline" className="text-xs">
              {items.length ? "Action required" : "All clear"}
            </Badge>
          </div>
          {loading && (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          )}
          {!loading && items.length === 0 && (
            <div className="rounded-lg border border-border/60 bg-secondary/40 p-4 text-sm text-muted-foreground">
              No critical alerts. Inventory performance is stable.
            </div>
          )}
          {!loading &&
            items.map((alert) => (
              <button
                key={alert.title}
                type="button"
                onClick={() => {
                  navigate(alert.route);
                  setOpen(false);
                }}
                className="flex w-full items-start gap-3 rounded-lg border border-border/60 bg-background p-3 text-left transition hover:border-primary/60 hover:bg-secondary/50"
              >
                <span className="text-lg leading-none">
                  {alert.status === "red" ? "🔴" : alert.status === "yellow" ? "🟡" : "🟢"}
                </span>
                <div>
                  <p className="font-medium text-foreground">{alert.title}</p>
                  <p className="text-sm text-muted-foreground">{alert.description}</p>
                </div>
                <ArrowUpRight className="ml-auto h-4 w-4 text-muted-foreground" aria-hidden />
              </button>
            ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
