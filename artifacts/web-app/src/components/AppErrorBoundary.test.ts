import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AppErrorBoundary, { AppErrorFallback } from "./AppErrorBoundary";

test("the recovery screen offers a full reload without automatic reload loops", () => {
  const html = renderToStaticMarkup(createElement(AppErrorFallback));
  assert.match(html, /role="alert"/);
  assert.match(html, /Reload page/);
  assert.match(html, /Go to home/);
  assert.match(html, /unsaved changes/);
});

test("the boundary renders normal content and its recovery state", () => {
  const boundary = new AppErrorBoundary({ children: createElement("div", {}, "App content") });
  assert.match(renderToStaticMarkup(boundary.render()), /App content/);
  boundary.state = AppErrorBoundary.getDerivedStateFromError();
  assert.match(renderToStaticMarkup(boundary.render()), /This page couldn’t be loaded/);
});
