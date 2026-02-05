import { z } from "zod";
import {
  createCatalog,
  generateCatalogPrompt,
  ActionSchema,
} from "@json-render/core";

export const catalog = createCatalog({
  name: "shadcn-ui",
  components: {
    Card: {
      description:
        "A container with a title, optional description, and children. Use for grouping related content.",
      props: z.object({
        title: z.string(),
        description: z.string().optional(),
      }),
      hasChildren: true,
    },
    Button: {
      description:
        "A clickable button that triggers an action. Use for form submissions, navigation, or any user interaction.",
      props: z.object({
        label: z.string(),
        variant: z
          .enum(["default", "destructive", "outline", "secondary", "ghost", "link"])
          .optional(),
        size: z.enum(["default", "sm", "lg", "icon"]).optional(),
        action: ActionSchema.optional(),
      }),
      hasChildren: false,
    },
    Input: {
      description:
        "A text input field for user data entry. Use binding to connect to the data model.",
      props: z.object({
        placeholder: z.string().optional(),
        type: z.enum(["text", "email", "password", "number", "tel", "url"]).optional(),
        binding: z.string().optional(),
      }),
      hasChildren: false,
    },
    Label: {
      description: "A text label, typically paired with an Input or Select via htmlFor.",
      props: z.object({
        text: z.string(),
        htmlFor: z.string().optional(),
      }),
      hasChildren: false,
    },
    Select: {
      description:
        "A dropdown selector. Provide options as label/value pairs. Use binding to connect to the data model.",
      props: z.object({
        placeholder: z.string().optional(),
        options: z.array(z.object({ label: z.string(), value: z.string() })),
        binding: z.string().optional(),
      }),
      hasChildren: false,
    },
    Badge: {
      description: "A small status indicator or tag.",
      props: z.object({
        text: z.string(),
        variant: z.enum(["default", "secondary", "destructive", "outline"]).optional(),
      }),
      hasChildren: false,
    },
    Alert: {
      description:
        "A callout box for important messages. Use destructive variant for errors.",
      props: z.object({
        title: z.string(),
        description: z.string().optional(),
        variant: z.enum(["default", "destructive"]).optional(),
      }),
      hasChildren: false,
    },
    Tabs: {
      description:
        "A tabbed interface. Children are placed inside the tab content area. Each child's key should correspond to a tab value.",
      props: z.object({
        tabs: z.array(z.object({ label: z.string(), value: z.string() })),
        defaultValue: z.string().optional(),
      }),
      hasChildren: true,
    },
    Table: {
      description:
        "A data table. Define columns with header text and accessor keys, then provide rows as objects.",
      props: z.object({
        columns: z.array(z.object({ header: z.string(), accessor: z.string() })),
        rows: z.array(z.record(z.string(), z.unknown())),
      }),
      hasChildren: false,
    },
    Separator: {
      description: "A visual divider between sections.",
      props: z.object({
        orientation: z.enum(["horizontal", "vertical"]).optional(),
      }),
      hasChildren: false,
    },
    Progress: {
      description:
        "A labeled progress bar showing a percentage. Use for CPU load, memory usage, disk capacity, etc.",
      props: z.object({
        label: z.string(),
        value: z.number().min(0).max(100),
        max: z.number().optional(),
        color: z
          .enum(["default", "success", "warning", "destructive"])
          .optional(),
      }),
      hasChildren: false,
    },
    Stat: {
      description:
        "A single headline metric with a label, bold value, optional trend direction, and description. Use for KPIs and summary numbers.",
      props: z.object({
        label: z.string(),
        value: z.string(),
        description: z.string().optional(),
        trend: z.enum(["up", "down", "flat"]).optional(),
      }),
      hasChildren: false,
    },
    BarChart: {
      description:
        "A bar chart for comparing values across categories. Use for CPU per core, process CPU/MEM usage, disk usage per mount, network throughput per interface.",
      props: z.object({
        title: z.string().optional(),
        data: z.array(
          z.object({ name: z.string(), value: z.number() })
        ),
        color: z.string().optional(),
        layout: z.enum(["vertical", "horizontal"]).optional(),
      }),
      hasChildren: false,
    },
    PieChart: {
      description:
        "A pie/donut chart for showing composition or breakdown. Use for memory used vs free, disk partition sizes, CPU user/system/idle split.",
      props: z.object({
        title: z.string().optional(),
        data: z.array(
          z.object({ name: z.string(), value: z.number() })
        ),
        colors: z.array(z.string()).optional(),
      }),
      hasChildren: false,
    },
    AreaChart: {
      description:
        "A filled area chart for showing distribution or magnitude across categories. Use for memory breakdown, swap usage, or any stacked comparison.",
      props: z.object({
        title: z.string().optional(),
        data: z.array(
          z.object({ name: z.string(), value: z.number() })
        ),
        color: z.string().optional(),
      }),
      hasChildren: false,
    },
  },
  actions: {
    submit: {
      description: "Submit form data. Params should include the data path to submit.",
      params: z.object({ path: z.string().optional() }),
    },
    navigate: {
      description: "Navigate to a URL or route.",
      params: z.object({ to: z.string() }),
    },
    dismiss: {
      description: "Dismiss or close the current element/dialog.",
      params: z.object({}),
    },
    refresh: {
      description: "Refresh the current data or view.",
      params: z.object({}),
    },
    killProcess: {
      description: "Terminate a process by PID (current user only).",
      params: z.object({
        pid: z.number().int().positive(),
        signal: z.enum(["SIGTERM", "SIGKILL", "SIGINT"]).optional(),
      }),
    },
    openFolder: {
      description: "Open a folder in the system file manager (workspace-relative path).",
      params: z.object({
        path: z.string(),
      }),
    },
    openFile: {
      description: "Open a file in the system default app (workspace-relative path).",
      params: z.object({
        path: z.string(),
      }),
    },
    revealPath: {
      description: "Reveal a file or folder in the system file manager (workspace-relative path).",
      params: z.object({
        path: z.string(),
      }),
    },
    openUrl: {
      description: "Open a URL in the default browser (http/https only).",
      params: z.object({
        url: z.string(),
      }),
    },
    setAlertRule: {
      description: "Create or update an alert rule for a system metric.",
      params: z.object({
        metric: z.string(),
        comparator: z.string(),
        threshold: z.number(),
        label: z.string().optional(),
      }),
    },
  },
});

export type AppCatalog = typeof catalog;

export const catalogPrompt = generateCatalogPrompt(catalog);
