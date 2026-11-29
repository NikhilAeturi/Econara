import { createRequire } from "node:module";
import { join } from "node:path";

export const consoleBrowserEnabled = Boolean(
  process.env.ECONARA_TEST_BROWSER || process.env.ECONARA_CHROMIUM_PATH || process.env.ECONARA_PLAYWRIGHT_MODULE,
);

export async function launchConsoleBrowser() {
  const browserName = process.env.ECONARA_TEST_BROWSER ?? "chromium";
  if (browserName !== "chromium" && browserName !== "webkit") {
    throw new Error("ECONARA_TEST_BROWSER must be chromium or webkit.");
  }
  const profile = process.env.ECONARA_TEST_VIEWPORT ?? "desktop";
  if (!["desktop", "laptop", "phone"].includes(profile)) {
    throw new Error("ECONARA_TEST_VIEWPORT must be desktop, laptop or phone.");
  }
  const requireModule = createRequire(join(process.cwd(), "package.json"));
  const playwright = requireModule(process.env.ECONARA_PLAYWRIGHT_MODULE ?? "playwright-core");
  const browser = await playwright[browserName].launch({
    headless: true,
    executablePath: browserName === "chromium" ? process.env.ECONARA_CHROMIUM_PATH : undefined,
  });
  if (profile === "phone") {
    const options = browserName === "webkit" ? playwright.devices["iPhone 13"] :
      { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
    return { browser, options, label: `phone viewport in ${browserName}` };
  }
  const viewport = profile === "laptop" ? { width: 1280, height: 800 } : { width: 1440, height: 900 };
  return { browser, options: { viewport, isMobile: false, hasTouch: false },
    label: `${viewport.width}×${viewport.height} ${profile} in ${browserName}` };
}

// Run inside the browser after navigation. The navigation and content must share the desktop viewport.
export function desktopShellFits() {
  const sidebar = document.querySelector<HTMLElement>(".app-layout > .sidebar");
  const main = document.querySelector("main");
  if (!sidebar || !main || getComputedStyle(sidebar).visibility !== "visible") return false;
  const nav = sidebar.getBoundingClientRect();
  const content = main.getBoundingClientRect();
  return nav.left >= 0 && nav.width > 0 && content.left >= nav.right - 1 &&
    content.width >= innerWidth / 2 && content.right <= innerWidth + 1 &&
    document.documentElement.scrollWidth <= innerWidth;
}
