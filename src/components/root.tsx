"use client";

import * as Tooltip from "@radix-ui/react-tooltip";
import { type ReactNode, useEffect } from "react";
import { AppProvider } from "./app-provider";
import { Gate } from "./gate";

export function Root({ children }: { children: ReactNode }) {
  useEffect(() => {
    // The service worker only caches the static app shell; see public/sw.js.
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return (
    <Tooltip.Provider delayDuration={250}>
      <AppProvider>
        <Gate>{children}</Gate>
      </AppProvider>
    </Tooltip.Provider>
  );
}
