import { describe, expect, it } from "vitest";
import { agoText, idleText, isProjectorView, offlineText, problemText, runningSwitch, switchState, type ProjectorView, pultText } from "../src/staff/projector";

const view = (v: Partial<ProjectorView>): ProjectorView => ({ online: true, status: null, command: null, ...v });

describe("staff projector texts", () => {
  it("rounds the idle countdown up to minutes", () => {
    expect(idleText(-1)).toBe("");
    expect(idleText(0)).toBe("");
    expect(idleText(30)).toBe("Повернеться в очікування через 1 хв");
    expect(idleText(1199)).toBe("Повернеться в очікування через 20 хв");
  });

  it("says how long ago the projector was seen", () => {
    expect(agoText(12)).toBe("щойно");
    expect(agoText(150)).toBe("2 хв тому");
    expect(agoText(2 * 3600 + 5)).toBe("2 год тому");
    expect(agoText(3 * 86400)).toBe("3 дн тому");
  });

  it("explains an offline projector", () => {
    expect(offlineText(view({ status: { mode: "idle", ps4: "unknown", idleIn: -1, ageSec: 5 } }))).toBe("");
    expect(offlineText(view({ online: false }))).toBe("Проектор офлайн: ще жодного разу не виходив на зв’язок.");
    expect(offlineText(view({ online: false, status: { mode: "kino", ps4: "offline", idleIn: -1, ageSec: 600 } }))).toBe("Проектор офлайн, останній зв’язок 10 хв тому.");
  });

  it("recognises the server's projector answer", () => {
    expect(isProjectorView({ online: false, status: null, command: null })).toBe(true);
    expect(isProjectorView({ ok: true })).toBe(false);
  });
});

describe("switchState", () => {
  const pending = { seq: 4, sentAt: 1_000_000 };

  it("waits until the projector reports the new mode after the command", () => {
    const sent = view({ status: { mode: "idle", ps4: "awake", idleIn: -1, ageSec: 3 }, command: { mode: "ps", seq: 4, ageSec: 2 } });
    expect(switchState(sent, pending, 1_005_000)).toBe("waiting");
    expect(switchState(sent, pending, 1_020_000)).toBe("slow");
  });

  it("is done once the reported mode matches and is newer than the command", () => {
    const done = view({ status: { mode: "ps", ps4: "awake", idleIn: 1200, ageSec: 1 }, command: { mode: "ps", seq: 4, ageSec: 4 } });
    expect(switchState(done, pending, 1_030_000)).toBe("done");
    const stale = view({ status: { mode: "ps", ps4: "awake", idleIn: 1200, ageSec: 9 }, command: { mode: "ps", seq: 4, ageSec: 4 } });
    expect(switchState(stale, pending, 1_004_000)).toBe("waiting");
  });

  it("stops waiting when someone else sends a newer command", () => {
    expect(switchState(view({ command: { mode: "kino", seq: 5, ageSec: 0 } }), pending, 1_030_000)).toBe("done");
  });

  it("keeps waiting when an answer from before the command arrives late", () => {
    const old = view({ status: { mode: "idle", ps4: "awake", idleIn: -1, ageSec: 1 }, command: { mode: "idle", seq: 3, ageSec: 90 } });
    expect(switchState(old, pending, 1_002_000)).toBe("waiting");
  });

  it("does not hold the buttons while the projector is offline", () => {
    expect(switchState(view({ online: false, command: { mode: "ps", seq: 4, ageSec: 1 } }), pending, 1_001_000)).toBe("slow");
  });
});

describe("runningSwitch", () => {
  const status = { mode: "idle" as const, ps4: "awake" as const, idleIn: -1, ageSec: 8 };

  it("picks up a switch started on another phone", () => {
    expect(runningSwitch(view({ status, command: { mode: "kino", seq: 7, ageSec: 5 } }), 1_000_000)).toEqual({ mode: "kino", seq: 7, sentAt: 995_000 });
  });

  it("ignores finished and old switches", () => {
    expect(runningSwitch(view({ status: { ...status, mode: "kino", ageSec: 1 }, command: { mode: "kino", seq: 7, ageSec: 5 } }), 1_000_000)).toBeNull();
    expect(runningSwitch(view({ status, command: { mode: "kino", seq: 7, ageSec: 60 } }), 1_000_000)).toBeNull();
    expect(runningSwitch(view({ status }), 1_000_000)).toBeNull();
  });
});

describe("problemText", () => {
  it("explains a problem only while the projector is online", () => {
    const status = { mode: "kino" as const, ps4: "offline" as const, idleIn: 900, ageSec: 3, problem: "megogo_signed_out" as const };
    expect(problemText(view({ status }))).toMatch(/вийшов з акаунта/);
    expect(problemText(view({ online: false, status }))).toBe("");
    expect(problemText(view({ status: { ...status, problem: undefined } }))).toBe("");
  });
});


describe("pultText", () => {
  it("says how many guests hold the remote", () => {
    expect(pultText(0)).toContain("ніхто");
    expect(pultText(1)).toContain("1 гість");
    expect(pultText(2)).toContain("більше не пустить");
  });
});
