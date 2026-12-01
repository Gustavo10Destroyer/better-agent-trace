import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { TooltipProvider } from "./ui/primitives";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "./app/styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root.");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider delayDuration={350}>
        <App />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
