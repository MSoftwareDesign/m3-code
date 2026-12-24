import { describe, expect, it } from "@effect/vitest";

import { acSleepCommand, acSleepScript, sleepCommand, sleepScript } from "./sleepGuard.ts";

describe("sleepGuard", () => {
  it("builds valid lid-closed sleep prevention and restore commands", () => {
    const prevent = sleepCommand(true, 12345);
    expect(prevent).toContain("/usr/bin/pmset -a disablesleep 1");
    expect(prevent).toContain("kill -0 12345");
    expect(prevent).toContain("/usr/bin/pmset -a disablesleep 0");

    const restore = sleepCommand(false, 12345);
    expect(restore).toContain("/usr/bin/pmset -a disablesleep 0");
  });

  it("rejects invalid PIDs for lid-closed sleep guard", () => {
    expect(() => sleepCommand(true, 0)).toThrow("Invalid owner");
    expect(() => sleepCommand(true, 1)).toThrow("Invalid owner");
    expect(() => sleepCommand(true, Number.NaN)).toThrow("Invalid owner");
  });

  it("wraps lid-closed script with administrator privileges prompt", () => {
    const script = sleepScript(true, 4242);
    expect(script).toContain("with administrator privileges with prompt");
    expect(script).toContain("prevent system sleep");
  });

  it("builds plugged-in AC sleep commands and AppleScript prompts", () => {
    expect(acSleepCommand(true)).toBe("/usr/bin/pmset -c sleep 0 displaysleep 10");
    expect(acSleepCommand(false)).toBe("/usr/bin/pmset -c sleep 1");

    const enableScript = acSleepScript(true);
    expect(enableScript).toContain("pmset -c sleep 0 displaysleep 10");
    expect(enableScript).toContain("with administrator privileges with prompt");

    const disableScript = acSleepScript(false);
    expect(disableScript).toContain("pmset -c sleep 1");
    expect(disableScript).toContain("restore normal idle sleep");
  });
});
