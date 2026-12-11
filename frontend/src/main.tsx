import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import ClassicApp from "./legacy/App";
import { applyVariantStyles, useVariant } from "./variant";

// Before the first render, so neither interface flashes unstyled.
applyVariantStyles(useVariant.getState().variant);

function Root() {
  const variant = useVariant((s) => s.variant);
  return variant === "a" ? <ClassicApp /> : <App />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
