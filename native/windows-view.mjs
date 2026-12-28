import { createInterface } from "node:readline";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

// Use the WebView2 SDK in the test process. All responses travel over the
// child's stdio. The installed app has no test driver or debugging port.
export function windowsView(child, origin) {
  const reader = createInterface({ input: child.stdout });
  async function command(method, params = {}) {
    const response = once(reader, "line", {signal: AbortSignal.timeout(15000)});
    child.stdin.write(JSON.stringify({ method, params }) + "\n");
    const [line] = await response;
    const reply = JSON.parse(line);
    if (reply.failure || reply.exceptionDetails)
      throw Error(method + " failed: " + (reply.failure || reply.exceptionDetails.text));
    return reply;
  }
  async function evaluate(fn, ...args) {
    const expression = "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")";
    const res = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    return res.result?.value;
  }
  async function until(check, name) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (await check()) return;
      await delay(125);
    }
    throw Error("Timed out waiting for " + name);
  }
  const ready = path => until(() => evaluate(p => location.pathname === p &&
    document.readyState === "complete", path).catch(() => false), path);
  const wait = selector => until(() => evaluate(s =>
    [...document.querySelectorAll(s)].some(el => el.getClientRects().length), selector), selector);
  async function click(selector, text = "") {
    await until(() => evaluate((s, label) => {
      const el = [...document.querySelectorAll(s)].find(e => !e.disabled && e.getClientRects().length &&
        (!label || e.textContent.trim() === label));
      if (!el) return false;
      el.click();
      return true;
    }, selector, text), text || selector);
  }
  async function fill(selector, value) {
    await wait(selector);
    await evaluate((s, v) => {
      const el = document.querySelector(s);
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, selector, value);
  }
  return {
    command, evaluate, wait, click, until, fill, ready,
    async goto(url) {
      if (new URL(url).origin !== origin) throw Error("Expected a test server URL");
      await command("Page.navigate", { url });
      await delay(300);
      await ready(new URL(url).pathname);
    },
    async reload() {
      await command("Page.reload");
      await delay(500);
      await until(() => evaluate(() => document.readyState === "complete"), "reload");
    },
    async setViewportSize({ width, height }) {
      await command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    },
    async screenshot({ path }) {
      const shot = await command("Page.captureScreenshot", { format: "png", fromSurface: true });
      const data = Buffer.from(shot.data, "base64");
      await writeFile(path, data);
      return data;
    },
  };
}
