import { describe, expect, it } from "vitest";
import { activeIndex, centredLeft } from "./spy";

const vh = 800;
const stick = 120;

describe("scroll-spy", () => {
  it("starts on the first section even when a notice sits above it", () => {
    expect(activeIndex({ tops: [300, 1200, 2400], stick, viewport: vh, remain: 3000 })).toBe(0);
  });

  it("switches once a section passes under the tabs", () => {
    expect(activeIndex({ tops: [-900, 130, 1300], stick, viewport: vh, remain: 2000 })).toBe(1);
    expect(activeIndex({ tops: [-900, 200, 1300], stick, viewport: vh, remain: 2000 })).toBe(0);
  });

  it("gives the short sections at the very end their turn", () => {
    // At the bottom the last two sections can't reach the tabs: 500 and 650 px from the top.
    const atBottom = { tops: [-2000, 200, 500, 650], stick, viewport: vh, remain: 0 };
    expect(activeIndex(atBottom)).toBe(3);
    // A bit higher up the one before is current, not the last.
    expect(activeIndex({ ...atBottom, tops: atBottom.tops.map((t) => t + 200), remain: 200 })).toBe(1);
    expect(activeIndex({ ...atBottom, tops: atBottom.tops.map((t) => t + 60), remain: 60 })).toBe(2);
  });

  it("leaves the line alone when the last section reaches the tabs anyway", () => {
    expect(activeIndex({ tops: [-2000, 135, 900], stick, viewport: vh, remain: 1200 })).toBe(1);
    expect(activeIndex({ tops: [-3000, -900, 140], stick, viewport: vh, remain: 0 })).toBe(2);
  });

  it("has nothing to pick without sections", () => {
    expect(activeIndex({ tops: [], stick, viewport: vh, remain: 0 })).toBe(-1);
  });
});

describe("tab bar", () => {
  it("centres the active tab within the bar's ends", () => {
    expect(centredLeft(600, 100, 375, 2000)).toBe(462.5);
    expect(centredLeft(20, 100, 375, 2000)).toBe(0);
    expect(centredLeft(1950, 50, 375, 2000)).toBe(1625);
  });
});
