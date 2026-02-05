import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@tanstack/react-start/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  vite: {
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "app"),
        app: path.resolve(__dirname, "app"),
      },
    },
  },
});
