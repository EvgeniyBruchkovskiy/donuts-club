/** Inlined: the platform loads a single JS file, so the styles ship inside it. */
export const CSS = `
#dc-stop{font:16px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1d1d1f;height:100%;display:flex;flex-direction:column;background:#fff}
#dc-stop *{box-sizing:border-box}
.dc-bar{display:flex;gap:10px;padding:12px 14px;border-bottom:1px solid #e5e5ea;align-items:center;flex-wrap:wrap}
.dc-search{flex:1 1 220px;min-width:0;height:48px;border:1px solid #d1d1d6;border-radius:12px;padding:0 14px;font-size:17px;background:#f5f5f7}
.dc-search:focus{outline:2px solid #ff4e93;outline-offset:1px;background:#fff}
.dc-chip,.dc-btn{height:48px;border-radius:12px;border:1px solid #d1d1d6;background:#fff;padding:0 16px;font-size:16px;font-weight:600;color:#1d1d1f;cursor:pointer}
.dc-chip[aria-pressed="true"]{background:#1d1d1f;border-color:#1d1d1f;color:#fff}
.dc-chip b{display:inline-block;min-width:22px;padding:0 6px;margin-left:6px;border-radius:11px;background:#ff3b30;color:#fff;font-size:13px;line-height:22px}
.dc-list{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:4px 14px 20px}
.dc-sec h3{margin:18px 2px 8px;font-size:14px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#6e6e73}
.dc-sec ul{list-style:none;margin:0;padding:0;border-radius:14px;overflow:hidden;border:1px solid #e5e5ea}
.dc-sec li+li{border-top:1px solid #e5e5ea}
.dc-row{width:100%;min-height:58px;display:flex;align-items:center;gap:12px;padding:8px 14px;border:0;background:#fff;text-align:left;font:inherit;color:inherit;cursor:pointer}
.dc-row:active{background:#f2f2f7}
.dc-row[disabled]{opacity:.55}
.dc-row.is-out{background:#fff2f1}
.dc-row.is-out .dc-name{color:#8e8e93;text-decoration:line-through}
.dc-name{flex:1;min-width:0;font-size:17px}
.dc-state{font-size:14px;font-weight:600;color:#1f9d55}
.is-out .dc-state{color:#d70015}
.dc-switch{flex:none;width:51px;height:31px;border-radius:16px;background:#34c759;position:relative;transition:background .2s}
.dc-switch::after{content:"";position:absolute;top:2px;left:22px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 2px 4px rgba(0,0,0,.25);transition:left .2s}
.is-out .dc-switch{background:#d1d1d6}
.is-out .dc-switch::after{left:2px}
.dc-empty,.dc-msg{padding:40px 20px;text-align:center;color:#6e6e73}
.dc-msg b{display:block;color:#1d1d1f;margin-bottom:6px}
.dc-note{padding:8px 14px;font-size:13px;color:#6e6e73;border-top:1px solid #e5e5ea}
.dc-toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#1d1d1f;color:#fff;padding:12px 18px;border-radius:12px;font-size:15px;max-width:90%;z-index:10}
@media (prefers-reduced-motion:reduce){.dc-switch,.dc-switch::after{transition:none}}
`;
