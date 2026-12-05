import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EcosystemBar } from "./EcosystemBar";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <EcosystemBar />
    <App />
  </StrictMode>,
);
