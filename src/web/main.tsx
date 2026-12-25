import "@fontsource-variable/geist";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import "./map.css";
import "./panel.css";
import "./setup.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createHttpClient } from "../client";
import type { Scenario } from "../fake/teams";
import { App } from "./App";

// Demo data is for development only. The build leaves it out, and its address then means nothing.
const fake = import.meta.env.DEV ? await import("../fake/client") : null;
const address = new URL(location.href);
if (!fake && address.searchParams.has("demo")) {
  address.searchParams.delete("demo");
  history.replaceState(history.state, "", address);
}

const createClient = (demo: Scenario | null) => (fake && demo !== null ? fake.createFakeClient(demo) : createHttpClient());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App createClient={createClient} />
  </StrictMode>,
);
