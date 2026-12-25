import "@fontsource-variable/geist";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import "./map.css";
import "./panel.css";
import "./setup.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createHttpClient } from "../client";
import { createFakeClient } from "../fake/client";
import type { Scenario } from "../fake/teams";
import { App } from "./App";

const createClient = (demo: Scenario | null) => (demo === null ? createHttpClient() : createFakeClient(demo));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App createClient={createClient} />
  </StrictMode>,
);
