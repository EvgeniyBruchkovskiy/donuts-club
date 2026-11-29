// Read-only look at the live Poster menu: which fields and units it really returns.
// Prints structure and a few samples, never the token. Run in Cloud Shell:
//   POSTER_TOKEN=$(gcloud secrets versions access latest --secret=POSTER_TOKEN) node scripts/poster-menu-shape.mjs
const token = process.env.POSTER_TOKEN;
if (!token) {
  process.stderr.write("POSTER_TOKEN is not set\n");
  process.exit(1);
}

async function get(method) {
  const res = await fetch(`https://joinposter.com/api/${method}?format=json&token=${encodeURIComponent(token)}`);
  const json = await res.json();
  if (json.error) throw new Error(`${method}: error ${JSON.stringify(json.error)}`);
  return json.response;
}

const out = (label, v) => process.stdout.write(`${label}: ${typeof v === "string" ? v : JSON.stringify(v)}\n`);
const keys = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))].sort();
const count = (rows, f) => rows.reduce((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {});

const [spots, categories, products] = await Promise.all([get("spots.getSpots"), get("menu.getCategories"), get("menu.getProducts")]);

out("spots", spots);
out("categories", categories.length);
out("category keys", keys(categories));
out("categories hidden", count(categories, (c) => c.category_hidden));
out("products", products.length);
out("product keys", keys(products));
out("by type", count(products, (p) => p.type));
out("by hidden", count(products, (p) => p.hidden));
out("spot keys", keys(products.flatMap((p) => p.spots ?? [])));
out("spots per product", count(products, (p) => (p.spots ?? []).length));
out("spot visible", count(products.flatMap((p) => p.spots ?? []), (s) => s.visible));
out("photo samples", products.filter((p) => p.photo).slice(0, 2).map((p) => [p.photo, p.photo_origin]));
out("no photo", products.filter((p) => !p.photo).length);

const withMods = products.filter((p) => Array.isArray(p.modifications) && p.modifications.length);
out("products with modifications", withMods.length);
if (withMods.length) {
  const m = withMods[0];
  out("modifications sample", { product_id: m.product_id, type: m.type, product: m.product_name, mods: m.modifications.slice(0, 2) });
  out("modification keys", keys(withMods.flatMap((p) => p.modifications)));
}

const withGroups = products.filter((p) => Array.isArray(p.group_modifications) && p.group_modifications.length);
out("products with group_modifications", withGroups.length);
if (withGroups.length) {
  const g = withGroups[0].group_modifications[0];
  out("group sample", { product: withGroups[0].product_name, ...g, modifications: (g.modifications ?? []).slice(0, 3) });
  const prices = withGroups.flatMap((p) => p.group_modifications.flatMap((x) => (x.modifications ?? []).map((m) => m.price)));
  out("group price samples", [...new Set(prices.map(String))].slice(0, 12));
  out("group num_min/num_max", count(withGroups.flatMap((p) => p.group_modifications), (x) => `${x.num_min}-${x.num_max}`));
}
