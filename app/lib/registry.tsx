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
};
