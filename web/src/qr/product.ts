import type { ModifierGroup, PublicItem } from "../../../functions/src/api/contract";
import { defaultChoice, priceLine } from "../../../functions/src/orders/pricing";
import { esc, money } from "./format";
import { pick, t } from "./i18n";
import { closeSheet, openSheet } from "./sheet";
import { state } from "./state";
import { badgesHtml, photoHtml, toast, bumpCart } from "./ui";

function groupHint(g: ModifierGroup): string {
  if (g.min > 0 && g.min === g.max) return g.min === 1 ? t("required") : t("choose_n", { n: g.min });
  if (g.min > 0) return `${t("required")} · ${t("choose_up_to", { n: g.max })}`;
  return g.max > 1 ? t("choose_up_to", { n: g.max }) : "";
}

const single = (g: ModifierGroup) => g.min === 1 && g.max === 1;

/** The product sheet: photo, description, choices, quantity and «Додати · 120 ₴». */
export function openProduct(item: PublicItem): void {
  const choice = defaultChoice(item);
  let variantId = choice.variantId;
  const mods = new Set(choice.modifierIds);
  let count = 1;
  const name = pick(item.name);

  openSheet({
    label: name,
    className: "sheet-product",
    render: (body) => {
      const desc = pick(item.description);
      body.innerHTML = `
        ${item.photo ? `<figure class="ps-photo">${photoHtml(item.photo, name, "eager", "full")}</figure>` : ""}
        <div class="ps-head">
          <h2 class="ps-title">${esc(name)}</h2>
          ${badgesHtml(item.badges)}
          ${desc ? `<p class="ps-desc">${esc(desc)}</p>` : ""}
          ${item.portion ? `<p class="ps-portion">${esc(item.portion)}</p>` : ""}
        </div>
        <form class="ps-form" novalidate>
          ${
            item.variants.length
              ? `<fieldset class="opt-group"><legend><span>${esc(t("choose_n", { n: 1 }))}</span><small>${t("required")}</small></legend>
              ${item.variants.map((v) => `<label class="opt"><input type="radio" name="variant" value="${v.id}" ${v.id === variantId ? "checked" : ""}><span class="opt-name">${esc(v.name)}</span><span class="opt-price">${money(v.price)}</span></label>`).join("")}
            </fieldset>`
              : ""
          }
          ${item.groups
            .map(
              (g) => `<fieldset class="opt-group" data-group="${g.id}"><legend><span>${esc(g.name)}</span><small>${esc(groupHint(g))}</small></legend>
              ${g.options
                .map(
                  (o) => `<label class="opt"><input type="${single(g) ? "radio" : "checkbox"}" name="g${g.id}" value="${o.id}" ${mods.has(o.id) ? "checked" : ""}><span class="opt-name">${esc(o.name)}</span>${o.price ? `<span class="opt-price">+${money(o.price)}</span>` : ""}</label>`,
                )
                .join("")}
            </fieldset>`,
            )
            .join("")}
        </form>
        <div class="ps-foot">
          <div class="stepper" role="group" aria-label="${t("qty")}">
            <button type="button" class="step" data-step="-1" aria-label="${t("less")}">−</button>
            <output class="step-n" aria-live="polite">1</output>
            <button type="button" class="step" data-step="1" aria-label="${t("more")}">+</button>
          </div>
          <button type="button" class="btn-primary ps-add" data-autofocus></button>
        </div>`;

      const form = body.querySelector<HTMLFormElement>(".ps-form")!;
      const addBtn = body.querySelector<HTMLButtonElement>(".ps-add")!;
      const countEl = body.querySelector<HTMLOutputElement>(".step-n")!;

      const refresh = () => {
        for (const g of item.groups) {
          if (single(g)) continue;
          const picked = g.options.filter((o) => mods.has(o.id)).length;
          form.querySelectorAll<HTMLInputElement>(`input[name="g${g.id}"]`).forEach((inp) => {
            inp.disabled = !inp.checked && picked >= g.max && g.max > 1;
          });
        }
        const priced = priceLine(item, { variantId, modifierIds: [...mods] });
        countEl.textContent = String(count);
        if (typeof priced === "string") {
          addBtn.disabled = true;
          addBtn.textContent = t("add");
        } else {
          addBtn.disabled = false;
          addBtn.textContent = t("add_price", { p: money(priced.unitPrice * count) });
        }
      };

      form.addEventListener("change", (e) => {
        const inp = e.target as HTMLInputElement;
        if (inp.name === "variant") variantId = Number(inp.value);
        else {
          const g = item.groups.find((x) => `g${x.id}` === inp.name)!;
          const id = Number(inp.value);
          if (single(g)) {
            g.options.forEach((o) => mods.delete(o.id));
            mods.add(id);
          } else if (inp.checked) {
            if (g.max === 1) {
              g.options.forEach((o) => mods.delete(o.id));
              form.querySelectorAll<HTMLInputElement>(`input[name="g${g.id}"]`).forEach((x) => (x.checked = x === inp));
            }
            mods.add(id);
          } else mods.delete(id);
        }
        refresh();
      });
      body.querySelectorAll<HTMLButtonElement>("[data-step]").forEach((b) =>
        b.addEventListener("click", () => {
          count = Math.min(20, Math.max(1, count + Number(b.dataset.step)));
          refresh();
        }),
      );
      addBtn.addEventListener("click", () => {
        state.cart.add({ productId: item.id, ...(variantId !== undefined ? { variantId } : {}), modifierIds: [...mods], count });
        closeSheet();
        bumpCart();
        toast(`${t("added")}: ${name}`);
      });
      refresh();
    },
  });
}
