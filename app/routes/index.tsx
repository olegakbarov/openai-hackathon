import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return (
    <div style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>Welcome to TanStack Start</h1>
      <p>Edit <code>app/routes/index.tsx</code> to get started.</p>
    </div>
  );
}
