import type { ComponentRegistry } from "@json-render/react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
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
    <Card>
      <CardHeader>
        <CardTitle>{element.props.title}</CardTitle>
        {element.props.description && (
          <CardDescription>{element.props.description}</CardDescription>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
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

  Table: ({ element }) => {
    const { columns, rows } = element.props;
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
            <TableRow key={i}>
              {columns.map((col: { header: string; accessor: string }) => (
                <TableCell key={col.accessor}>
                  {String(row[col.accessor] ?? "")}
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
          <span className="font-medium">{Math.round(value)}%</span>
        </div>
        <Progress value={value} className={cn("h-2", colorClass)} />
      </div>
    );
  },

  Stat: ({ element }) => {
    const { label, value, description, trend } = element.props;
    return (
      <Card>
        <CardContent className="p-4">
          <p className="text-sm text-muted-foreground">{label}</p>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-2xl font-bold">{value}</span>
            {trend === "up" && (
              <TrendingUpIcon className="size-4 text-green-500" />
            )}
            {trend === "down" && (
              <TrendingDownIcon className="size-4 text-red-500" />
            )}
            {trend === "flat" && (
              <MinusIcon className="size-4 text-muted-foreground" />
            )}
          </div>
          {description && (
            <p className="mt-1 text-xs text-muted-foreground">{description}</p>
          )}
        </CardContent>
      </Card>
    );
  },
};
