import "@fontsource-variable/geist";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createFakeClient } from "../fake/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App createClient={createFakeClient} />
  </StrictMode>,
);
