import { describe, expect, it } from "vitest";
import { availableInSpot, basePrice, hryvniasToKopecks, mapCategory, mapProduct, mapSpot, photoUrl } from "../src/poster/menuMapping.js";
import { categoryRecord, productRecord } from "./menuFakes.js";

const HOST = "https://joinposter.com";

describe("mapProduct", () => {
  it("maps a tech card with spot prices in kopecks and both photo sizes", () => {
    expect(mapProduct(productRecord(), HOST)).toEqual({
      id: 101,
      name: "Капучино",
      categoryId: 1,
      kind: "dish",
      hidden: false,
      deleted: false,
      spots: { "1": { price: 6500, visible: true } },
      photo: "https://joinposter.com/upload/pos_cdb_1/menu/product_101_original.jpg",
      photoSmall: "https://joinposter.com/upload/pos_cdb_1/menu/product_101.jpg",
      sortOrder: 3,
      weighted: false,
      variants: [],
      modifierGroups: [],
    });
  });

  it("skips semi-finished goods and broken ids", () => {
    expect(mapProduct(productRecord({ type: "1" }), HOST)).toBeNull();
    expect(mapProduct(productRecord({ product_id: "" }), HOST)).toBeNull();
  });

  it("converts tech-card modification prices from hryvnias and drops deleted groups", () => {
    const p = mapProduct(
      productRecord({
        group_modifications: [
          {
            dish_modification_group_id: 29,
            name: "Молоко",
            num_min: 1,
            num_max: 1,
            is_deleted: 0,
            modifications: [
              { dish_modification_id: 144, name: "Кокосове", price: "17.50", sort_order: 3 },
              { dish_modification_id: 142, name: "Коров'яче", price: 0, sort_order: 1 },
              { dish_modification_id: 143, name: "Вівсяне", price: 15, sort_order: 2 },
            ],
          },
          { dish_modification_group_id: 30, name: "Сиропи", num_min: "0", num_max: "999", is_deleted: "0", modifications: [{ dish_modification_id: 150, name: "Карамель", price: 99.99 }] },
          { dish_modification_group_id: 31, name: "Старе", num_min: 0, num_max: 1, is_deleted: 1, modifications: [{ dish_modification_id: 160, name: "x", price: 1 }] },
        ],
      }),
      HOST,
    )!;
    expect(p.modifierGroups).toEqual([
      {
        id: 29,
        name: "Молоко",
        min: 1,
        max: 1,
        options: [
          { id: 142, name: "Коров'яче", price: 0 },
          { id: 143, name: "Вівсяне", price: 1500 },
          { id: 144, name: "Кокосове", price: 1750 },
        ],
      },
      { id: 30, name: "Сиропи", min: 0, max: 1, options: [{ id: 150, name: "Карамель", price: 9999 }] },
    ]);
  });

  it("maps product modificators as variants with their own spot prices", () => {
    const p = mapProduct(
      productRecord({
        type: "3",
        spots: [],
        modifications: [
          { modificator_id: "7", modificator_name: "250 мл", spots: [{ spot_id: "1", price: "5500", visible: "1" }] },
          { modificator_id: "8", modificator_name: "400 мл", spots: [{ spot_id: "1", price: "7000", visible: "0" }] },
        ],
      }),
      HOST,
    )!;
    expect(p.kind).toBe("product");
    expect(p.variants).toEqual([
      { id: 7, name: "250 мл", spots: { "1": { price: 5500, visible: true } } },
      { id: 8, name: "400 мл", spots: { "1": { price: 7000, visible: false } } },
    ]);
    expect(availableInSpot(p, 1)).toBe(true);
    expect(basePrice(p, 1, 7)).toBe(5500);
    expect(basePrice(p, 1, 8)).toBeNull();
    expect(basePrice(p, 1)).toBeNull();
  });
});

describe("availability and price per spot", () => {
  const p = mapProduct(productRecord({ spots: [{ spot_id: "1", price: "6500", visible: "1" }, { spot_id: "2", price: "7000", visible: "0" }] }), HOST)!;

  it("uses the price of the requested spot", () => {
    expect(basePrice(p, 1)).toBe(6500);
    expect(basePrice(p, 2)).toBeNull();
    expect(basePrice(p, 3)).toBeNull();
    expect(basePrice(p, 1, 5)).toBeNull();
  });

  it("is unavailable when hidden in the spot, hidden everywhere or deleted", () => {
    expect(availableInSpot(p, 1)).toBe(true);
    expect(availableInSpot(p, 2)).toBe(false);
    expect(availableInSpot({ ...p, hidden: true }, 1)).toBe(false);
    expect(availableInSpot({ ...p, deleted: true }, 1)).toBe(false);
  });
});

describe("helpers", () => {
  it("rounds hryvnias to kopecks", () => {
    expect(hryvniasToKopecks(99.99)).toBe(9999);
    expect(hryvniasToKopecks("0.1")).toBe(10);
    expect(hryvniasToKopecks("abc")).toBe(0);
  });

  it("builds photo URLs from Poster paths", () => {
    expect(photoUrl("", HOST)).toBeNull();
    expect(photoUrl(null, HOST)).toBeNull();
    expect(photoUrl("/upload/a.jpg", HOST + "/")).toBe("https://joinposter.com/upload/a.jpg");
    expect(photoUrl("https://cdn.example/a.jpg", HOST)).toBe("https://cdn.example/a.jpg");
  });

  it("maps categories and spots", () => {
    expect(mapCategory(categoryRecord({ category_hidden: "1" }))).toEqual({ id: 1, name: "Кава", parentId: 0, hidden: true, deleted: false, sortOrder: 1 });
    expect(mapSpot({ spot_id: "1", name: " DONUTS CLUB ", address: "Гоголя 80ж" })).toEqual({ id: 1, name: "DONUTS CLUB", address: "Гоголя 80ж" });
    expect(mapSpot({ spot_id: "0", name: "x" })).toBeNull();
  });
});
