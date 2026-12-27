import { lazy, Suspense } from "react";
import { createHashRouter, Navigate, RouterProvider, useLocation } from "react-router";
import { AppShell } from "./AppShell";
import { NotFoundPage } from "./pages/NotFoundPage";

const ExperiencePage = lazy(async () => ({
  default: (await import("./pages/ExperiencePage")).ExperiencePage,
}));
const WikiPage = lazy(async () => ({ default: (await import("./pages/WikiPage")).WikiPage }));
const HomePage = lazy(async () => ({ default: (await import("./pages/HomePage")).HomePage }));
const ToolsPage = lazy(async () => ({ default: (await import("./pages/ToolsPage")).ToolsPage }));
const JourneyPage = lazy(async () => ({ default: (await import("./pages/JourneyPage")).JourneyPage }));

// Commit the destination shell before loading its content, releasing the outgoing 3D scene.
const wikiRoute = {
  element: (
    <Suspense
      key="wiki"
      fallback={
        <p className="reader-loading" role="status">
          正在载入知识库…
        </p>
      }
    >
      <WikiPage />
    </Suspense>
  ),
};
const homeRoute = {
  element: (
    <Suspense
      key="home"
      fallback={
        <p className="reader-loading" role="status">
          正在载入首页…
        </p>
      }
    >
      <HomePage />
    </Suspense>
  ),
};
const toolsRoute = {
  element: (
    <Suspense
      key="tools"
      fallback={
        <p className="reader-loading" role="status">
          正在载入交互工程工作台…
        </p>
      }
    >
      <ToolsPage />
    </Suspense>
  ),
};
const journeyRoute = {
  element: (
    <Suspense
      key="journey"
      fallback={
        <p className="reader-loading" role="status">
          正在载入硅基算力工坊巡礼…
        </p>
      }
    >
      <JourneyPage />
    </Suspense>
  ),
};

const experienceRoute = (kind: "model" | "hardware") => ({
  element: (
    <Suspense
      key={kind}
      fallback={
        <p className="reader-loading" role="status">
          正在载入交互演示…
        </p>
      }
    >
      <ExperiencePage kind={kind} />
    </Suspense>
  ),
});

function WikiIndexRoute() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get("view") === "graph") {
    return (
      <Suspense
        key="wiki"
        fallback={
          <p className="reader-loading" role="status">
            正在载入知识库…
          </p>
        }
      >
        <WikiPage />
      </Suspense>
    );
  }
  const next = new URLSearchParams();
  next.set("section", "toc");
  const rawMode = params.get("mode");
  if (rawMode === "spine-40" || rawMode === "all" || rawMode === "params") {
    next.set("mode", rawMode);
  }
  const focus = params.get("focus");
  if (focus) next.set("focus", focus);
  return <Navigate to={`/?${next.toString()}`} replace />;
}

const router = createHashRouter([
  {
    path: "/",
    Component: AppShell,
    children: [
      { index: true, ...homeRoute },
      { path: "home", ...homeRoute },
      { path: "chapters", element: <Navigate to="/?section=toc" replace /> },
      { path: "chapters/:id", element: <Navigate to="/?section=toc" replace /> },
      { path: "model", ...experienceRoute("model") },
      { path: "hardware", ...experienceRoute("hardware") },
      { path: "wiki", element: <WikiIndexRoute /> },
      { path: "wiki/:id", ...wikiRoute },
      { path: "journey", ...journeyRoute },
      { path: "tools", ...toolsRoute },
      { path: "archive/home", ...homeRoute },
      { path: "*", Component: NotFoundPage },
      // 开发试验路由与样式试样只在本地 DEV 开启：生产构建里 DEV 是 false，整段被摇掉
      ...(import.meta.env.DEV
        ? [
            {
              path: "dev/water-town",
              HydrateFallback: () => null,
              lazy: async () => ({ Component: (await import("./town/WaterTown")).default }),
            },
            {
              path: "dev/wiki-specimen",
              HydrateFallback: () => null,
              lazy: async () => ({
                Component: (await import("./pages/dev/WikiSpecimenPage")).WikiSpecimenPage,
              }),
            },
          ]
        : []),
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
