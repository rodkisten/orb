import { SessionStatus } from "./workspace/session-status";
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRouter,
  RouterProvider,
  createRootRoute,
  createRoute,
  Outlet,
  Link,
} from "@tanstack/react-router";
import { z } from "zod";
import { EventExplorer } from "./pages/events";
import { Previews } from "./pages/previews";
import { Connectors } from "./pages/connectors";
import { WorkspaceProvider, ContextSelector } from "./workspace/context";
import { WorkspaceStudio } from "./workspace/studio";
import { FileIntelligencePage } from "./pages/file-intelligence";
import { RunnerJobs } from "./pages/runner-jobs";
import "./styles.css";

const searchSchema = z.object({
  project: z.string().catch("all"),
  source: z.string().catch(""),
  type: z.string().catch(""),
  status: z
    .enum(["all", "pending", "queued", "processed", "failed"])
    .catch("all"),
  sort: z.enum(["newest", "oldest"]).catch("newest"),
  limit: z.coerce.number().int().min(1).max(100).catch(25),
  page: z.coerce.number().int().min(1).catch(1),
  view: z.enum(["table", "cards"]).catch("table"),
  panel: z.enum(["open", "closed"]).catch("closed"),
  selected: z.string().catch(""),
});

const root = createRootRoute({
  component: () => (
    <div className="app">
      <header>
        <Link to="/" className="brand">
          🪐 orb
        </Link>
        <ContextSelector />
        <nav>
          <Link to="/workspace" activeProps={{ className: "active" }}>
            Workspace
          </Link>
          <Link to="/events" search={{}} activeProps={{ className: "active" }}>
            Events
          </Link>
          <Link
            to="/previews"
            search={{}}
            activeProps={{ className: "active" }}
          >
            Previews
          </Link>
          <Link
            to="/files"
            search={{ repository: "", path: "", ref: "main", depth: 3 }}
            activeProps={{ className: "active" }}
          >
            Files
          </Link>
          <Link to="/jobs" activeProps={{ className: "active" }}>
            Jobs
          </Link>
          <Link to="/connectors" activeProps={{ className: "active" }}>
            Connectors
          </Link>
        </nav>
      </header>
      <SessionStatus />
      <main>
        <Outlet />
      </main>
    </div>
  ),
});
const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: () => (
    <section className="intro">
      <p className="eyebrow">AUTOMATION CONTROL PLANE</p>
      <h1>Everything in orbit.</h1>
      <p>
        Event streams, workflows and connected systems. Navigate to the event
        explorer to inspect your activity.
      </p>
      <Link to="/events" search={{}}>
        Explore events →
      </Link>
    </section>
  ),
});
const events = createRoute({
  getParentRoute: () => root,
  path: "/events",
  validateSearch: searchSchema,
  component: EventExplorer,
});
const connectors = createRoute({
  getParentRoute: () => root,
  path: "/connectors",
  component: Connectors,
});
const api = createRoute({
  getParentRoute: () => root,
  path: "/api",
  component: WorkspaceStudio,
});
const workspace = createRoute({
  getParentRoute: () => root,
  path: "/workspace",
  component: WorkspaceStudio,
});
const previews = createRoute({
  getParentRoute: () => root,
  path: "/previews",
  validateSearch: z.object({
    status: z
      .enum(["all", "building", "ready", "failed", "removed"])
      .catch("all"),
    q: z.string().catch(""),
  }),
  component: Previews,
});
const files = createRoute({
  getParentRoute: () => root,
  path: "/files",
  validateSearch: z.object({
    repository: z.string().catch(""),
    path: z.string().catch(""),
    ref: z.string().catch("main"),
    depth: z.coerce.number().int().min(1).max(5).catch(3),
  }),
  component: FileIntelligencePage,
});
const jobs = createRoute({
  getParentRoute: () => root,
  path: "/jobs",
  component: () => <RunnerJobs id="" />,
});
const jobDetail = createRoute({
  getParentRoute: () => root,
  path: "/jobs/$id",
  component: () => <RunnerJobs id={jobDetail.useParams().id} />,
});
const routeTree = root.addChildren([
  jobs,
  jobDetail,
  files,
  home,
  events,
  connectors,
  api,
  workspace,
  previews,
]);
const router = createRouter({ routeTree, defaultPreload: "intent" });
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider>
        <RouterProvider router={router} />
      </WorkspaceProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
