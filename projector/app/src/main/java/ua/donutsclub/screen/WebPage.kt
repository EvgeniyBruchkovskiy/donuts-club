package ua.donutsclub.screen

object WebPage {
    val HTML = """
<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Проектор">
<meta name="theme-color" content="#0E0B0A">
<title>Проектор · Donuts Club</title>
<style>
:root{--pink:#F282B4;--bg:#0E0B0A;--card:#1C1715;--text:#FFF1E0;--muted:#B9A89A}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font-family:"SF Pro Rounded",ui-rounded,-apple-system,system-ui,sans-serif;padding:28px 20px calc(28px + env(safe-area-inset-bottom))}
h1{font-size:30px;margin:4px 0 6px;color:var(--pink);font-weight:800}
.status{color:var(--muted);font-size:15px;margin-bottom:26px;line-height:1.55}
.status b{color:var(--text)}
button{display:flex;align-items:center;gap:16px;width:100%;border:0;border-radius:24px;padding:22px 20px;margin-bottom:14px;background:var(--card);color:var(--text);font:inherit;font-size:22px;font-weight:700;text-align:left;transition:transform .1s,background .2s}
button:active{transform:scale(.98)}
button .e{font-size:32px;line-height:1}
button small{display:block;font-size:14px;font-weight:600;opacity:.7;margin-top:3px}
button.on{background:var(--pink);color:#1A0F0A}
.err{color:#FF9B9B}
</style>
</head>
<body>
<h1>Проектор</h1>
<div class="status" id="st">Підключаюсь…</div>
<button data-m="ps"><span class="e">🎮</span><span>PlayStation 4<small>Перемкнути на приставку</small></span></button>
<button data-m="kino"><span class="e">🎬</span><span>Кіно<small>Відкрити MEGOGO</small></span></button>
<button data-m="idle"><span class="e">💤</span><span>Очікування<small>Заставка «Підійдіть до баристи»</small></span></button>
<script>
var names={idle:"Очікування",ps:"PlayStation 4",kino:"Кіно"};
var ps4={awake:"працює",standby:"спить — натисніть PS на геймпаді",offline:"не знайдена в мережі",unknown:"перевіряю…"};
function render(s){
  var t="Зараз: <b>"+names[s.mode]+"</b><br>PS4: <b>"+ps4[s.ps4]+"</b>";
  if(s.idleIn>=0){t+="<br>Повернення в очікування через "+Math.ceil(s.idleIn/60)+" хв без дій";}
  document.getElementById("st").innerHTML=t;
  document.querySelectorAll("button").forEach(function(b){b.classList.toggle("on",b.dataset.m===s.mode);});
}
function fail(){document.getElementById("st").innerHTML='<span class="err">Немає зв’язку з проектором. Перевірте, що телефон у Wi-Fi кав’ярні.</span>';}
function load(){fetch("/status",{cache:"no-store"}).then(function(r){return r.json();}).then(render).catch(fail);}
document.querySelectorAll("button").forEach(function(b){
  b.addEventListener("click",function(){
    fetch("/mode/"+b.dataset.m,{method:"POST"}).then(function(r){return r.json();}).then(render).catch(fail);
  });
});
load();
setInterval(load,3000);
</script>
</body>
</html>
""".trimIndent()
}
