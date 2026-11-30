import { describe, expect, it } from "vitest";
import { freshOrders } from "./orderAlert";

describe("new order alert", () => {
  it("stays quiet on the first look at today's orders", () => {
    expect(freshOrders(null, [{ id: "a" }, { id: "b" }])).toEqual([]);
  });

  it("picks only orders that weren't there before", () => {
    expect(freshOrders(new Set(["a", "b"]), [{ id: "c" }, { id: "a" }, { id: "b" }])).toEqual(["c"]);
    expect(freshOrders(new Set(["a"]), [{ id: "a" }])).toEqual([]);
  });
});
