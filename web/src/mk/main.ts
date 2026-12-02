import "../styles/mk.css";
import { initAnalytics } from "../lib/analytics";

initAnalytics();

const dock = document.getElementById("dock");
const heroCta = document.getElementById("heroCta");
const signUp = document.getElementById("zapys");

if (dock && heroCta && signUp && "IntersectionObserver" in window) {
  const visible = new Map<Element, boolean>([
    [heroCta, true],
    [signUp, false],
  ]);
  dock.classList.add("is-off");
  dock.hidden = false;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) visible.set(en.target, en.isIntersecting);
    const show = !visible.get(heroCta) && !visible.get(signUp) && heroCta.getBoundingClientRect().top < 0;
    dock.classList.toggle("is-off", !show);
  });
  io.observe(heroCta);
  io.observe(signUp);
}
