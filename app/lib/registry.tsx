import { useState, useEffect } from "react";
import type { ComponentRegistry } from "@json-render/react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/ui/tabs";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Separator } from "@/components/ui/separator";
import { Progress } from "@/components/ui/progress";
import { TrendingUpIcon, TrendingDownIcon, MinusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDataBinding } from "@json-render/react";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Bar,
  BarChart as RechartsBarChart,
  Pie,
  PieChart as RechartsPieChart,
  Area,
  AreaChart as RechartsAreaChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Cell,
} from "recharts";

function BoundInput({
  binding,
  ...rest
}: {
  binding?: string;
  placeholder?: string;
  type?: string;
}) {
  if (!binding) {
    return <Input {...rest} />;
  }
  const [value, setValue] = useDataBinding<string>(binding);
  return (
    <Input
      {...rest}
      value={value ?? ""}
      onChange={(e) => setValue(e.target.value)}
    />
  );
}

function BoundSelect({
  binding,
  placeholder,
  options,
}: {
  binding?: string;
  placeholder?: string;
  options: { label: string; value: string }[];
}) {
  if (!binding) {
    return (
      <Select>
        <SelectTrigger>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  const [value, setValue] = useDataBinding<string>(binding);
  return (
    <Select value={value ?? ""} onValueChange={setValue}>
      <SelectTrigger>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const registry: ComponentRegistry = {
  Card: ({ element, children }) => (
    <div className="rounded-lg border bg-card p-5 shadow-sm space-y-4">
      <div>
        <h3 className="text-lg font-semibold tracking-tight">{element.props.title}</h3>
        {element.props.description && (
          <p className="mt-1 text-sm text-muted-foreground">{element.props.description}</p>
        )}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  ),

  Button: ({ element, onAction }) => (
    <Button
      variant={element.props.variant}
      size={element.props.size}
      onClick={() => element.props.action && onAction?.(element.props.action)}
    >
      {element.props.label}
    </Button>
  ),

  Input: ({ element }) => (
    <BoundInput
      placeholder={element.props.placeholder}
      type={element.props.type}
      binding={element.props.binding}
    />
  ),

  Label: ({ element }) => (
    <Label htmlFor={element.props.htmlFor}>{element.props.text}</Label>
  ),

  Select: ({ element }) => (
    <BoundSelect
      placeholder={element.props.placeholder}
      options={element.props.options}
      binding={element.props.binding}
    />
  ),

  Badge: ({ element }) => (
    <Badge variant={element.props.variant}>{element.props.text}</Badge>
  ),

  Alert: ({ element }) => (
    <Alert variant={element.props.variant}>
      <AlertTitle>{element.props.title}</AlertTitle>
      {element.props.description && (
        <AlertDescription>{element.props.description}</AlertDescription>
      )}
    </Alert>
  ),

  Tabs: ({ element, children }) => {
    const { tabs, defaultValue } = element.props;
    return (
      <Tabs defaultValue={defaultValue ?? tabs[0]?.value}>
        <TabsList>
          {tabs.map((tab: { label: string; value: string }) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((tab: { label: string; value: string }) => (
          <TabsContent key={tab.value} value={tab.value}>
            {children}
          </TabsContent>
        ))}
      </Tabs>
    );
  },

  Table: ({ element, onAction }) => {
    const { columns, rows } = element.props;
    const renderCell = (value: unknown) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const v = value as Record<string, unknown>;
        const action = v.action as Record<string, unknown> | undefined;
        if (action && typeof action.name === "string") {
          const label = typeof v.label === "string" ? v.label : "Action";
          const variant =
            typeof v.variant === "string" ? v.variant : "outline";
          return (
            <Button
              size="sm"
              variant={variant as "default" | "destructive" | "outline" | "secondary" | "ghost" | "link"}
              onClick={() => onAction?.(action as { name: string; params?: Record<string, unknown> })}
            >
              {label}
            </Button>
          );
        }
      }
      return String(value ?? "");
    };

    return (
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((col: { header: string; accessor: string }) => (
              <TableHead key={col.accessor}>{col.header}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row: Record<string, unknown>, i: number) => (
            <TableRow
              key={i}
              className={cn(
                "transition-colors hover:bg-muted/50",
                i % 2 === 1 && "bg-muted/25",
              )}
            >
              {columns.map((col: { header: string; accessor: string }) => (
                <TableCell key={col.accessor}>
                  {renderCell(row[col.accessor])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  },

  Separator: ({ element }) => (
    <Separator orientation={element.props.orientation} />
  ),

  Progress: ({ element }) => {
    const { label, value, color } = element.props;
    // Animate from 0 on mount
    const [mounted, setMounted] = useState(false);
    useEffect(() => {
      const id = requestAnimationFrame(() => setMounted(true));
      return () => cancelAnimationFrame(id);
    }, []);
    const colorClass =
      color === "success"
        ? "[&>div]:bg-green-500"
        : color === "warning"
          ? "[&>div]:bg-yellow-500"
          : color === "destructive"
            ? "[&>div]:bg-red-500"
            : "";
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-medium tabular-nums">{Math.round(value)}%</span>
        </div>
        <Progress
          value={mounted ? value : 0}
          className={cn("h-2 [&>div]:transition-transform [&>div]:duration-700 [&>div]:ease-out", colorClass)}
        />
      </div>
    );
  },

  Grid: ({ element, children }) => {
    const cols = element.props.columns ?? 2;
    return (
      <div
        className={cn(
          "grid gap-4",
          cols === 1 && "grid-cols-1",
          cols === 2 && "grid-cols-2",
          cols === 3 && "grid-cols-3",
          cols === 4 && "grid-cols-4",
        )}
      >
        {children}
      </div>
    );
  },

  Stat: ({ element }) => {
    const { label, value, description, trend } = element.props;
    return (
      <div className="rounded-md border bg-muted/40 px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="text-2xl font-bold tabular-nums">{value}</span>
          {trend === "up" && (
            <span className="flex items-center gap-0.5 text-xs font-medium text-green-600 dark:text-green-400">
              <TrendingUpIcon className="size-3.5" />
            </span>
          )}
          {trend === "down" && (
            <span className="flex items-center gap-0.5 text-xs font-medium text-red-600 dark:text-red-400">
              <TrendingDownIcon className="size-3.5" />
            </span>
          )}
          {trend === "flat" && (
            <MinusIcon className="size-3.5 text-muted-foreground" />
          )}
        </div>
        {description && (
          <p className="mt-1.5 text-xs text-muted-foreground">{description}</p>
        )}
      </div>
    );
  },

  BarChart: ({ element }) => {
    const { title, data, color, layout } = element.props;
    const isHorizontal = layout === "horizontal";
    const chartConfig: ChartConfig = {
      value: { label: "Value", color: color ?? "hsl(var(--chart-1))" },
    };
    return (
      <div className="space-y-2">
        {title && <p className="text-sm font-medium">{title}</p>}
        <ChartContainer config={chartConfig} className="aspect-[2/1] w-full">
          <RechartsBarChart
            data={data}
            layout={isHorizontal ? "vertical" : "horizontal"}
            margin={{ top: 4, right: 4, bottom: 4, left: 4 }}
          >
            <CartesianGrid vertical={!isHorizontal} horizontal={isHorizontal} strokeDasharray="3 3" />
            {isHorizontal ? (
              <>
                <XAxis type="number" hide />
                <YAxis dataKey="name" type="category" width={80} tick={{ fontSize: 12 }} />
              </>
            ) : (
              <>
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis hide />
              </>
            )}
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="value" fill="var(--color-value)" radius={[4, 4, 0, 0]} />
          </RechartsBarChart>
        </ChartContainer>
      </div>
    );
  },

  PieChart: ({ element }) => {
    const { title, data, colors: customColors } = element.props;
    const DEFAULT_COLORS = [
      "hsl(var(--chart-1))",
      "hsl(var(--chart-2))",
      "hsl(var(--chart-3))",
      "hsl(var(--chart-4))",
      "hsl(var(--chart-5))",
    ];
    const palette = customColors?.length ? customColors : DEFAULT_COLORS;
    const chartConfig: ChartConfig = Object.fromEntries(
      (data as { name: string; value: number }[]).map(
        (d: { name: string; value: number }, i: number) => [
          d.name,
          { label: d.name, color: palette[i % palette.length] },
        ]
      )
    );
    return (
      <div className="space-y-2">
        {title && <p className="text-sm font-medium">{title}</p>}
        <ChartContainer config={chartConfig} className="aspect-square w-full max-w-[280px] mx-auto">
          <RechartsPieChart>
            <ChartTooltip content={<ChartTooltipContent />} />
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius="40%"
              outerRadius="80%"
              paddingAngle={2}
            >
              {(data as { name: string; value: number }[]).map(
                (_: { name: string; value: number }, i: number) => (
                  <Cell key={i} fill={palette[i % palette.length]} />
                )
              )}
            </Pie>
          </RechartsPieChart>
        </ChartContainer>
      </div>
    );
  },

  AreaChart: ({ element }) => {
    const { title, data, color } = element.props;
    const chartConfig: ChartConfig = {
      value: { label: "Value", color: color ?? "hsl(var(--chart-1))" },
    };
    return (
      <div className="space-y-2">
        {title && <p className="text-sm font-medium">{title}</p>}
        <ChartContainer config={chartConfig} className="aspect-[2/1] w-full">
          <RechartsAreaChart
            data={data}
            margin={{ top: 4, right: 4, bottom: 4, left: 4 }}
          >
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="name" tick={{ fontSize: 12 }} />
            <YAxis hide />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Area
              type="monotone"
              dataKey="value"
              fill="var(--color-value)"
              fillOpacity={0.3}
              stroke="var(--color-value)"
              strokeWidth={2}
            />
          </RechartsAreaChart>
        </ChartContainer>
      </div>
    );
  },
};
