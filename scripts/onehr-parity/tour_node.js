// Runs OneHR's own tour code (static/onboarding.js at cc994df2, passed on stdin) for the parity scripts (Mid-Year slice 7b).
// Input JSON on argv[2]: {mode:"stops", combos:[{csf,running,f27,chat}]} -> the STOPS array under each combo;
//                        {mode:"filter", worlds:[{id,present:{sel:count},phone,onlySel...}]} -> the filtered stops.
// The STOPS literal and the two filter statements are cut from the source text and executed unchanged.
const fs = require("fs");
const src = fs.readFileSync(0, "utf8");
const cut = (a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("marker " + a); return src.slice(i, j + b.length); };
const stopsText = cut("var STOPS = [", "\n  ];");
const filterText = cut("var stops = STOPS.filter(", "\n  var at = 0;");
const spec = JSON.parse(process.argv[2]);
function run(text, ctx) {
  const names = Object.keys(ctx);
  return new Function(...names, text + "\n return typeof stops !== 'undefined' ? stops : STOPS;")(...names.map((n) => ctx[n]));
}
if (spec.mode === "stops") {
  const out = spec.combos.map((c) => {
    const document = { body: { getAttribute: (k) => (k === "data-chat-history" && c.chat ? "1" : null) } };
    const f27 = c.f27 === "" ? null : c.f27;
    const here27 = f27 == null ? "" :
      " Where it says your line manager is setting something for you, like your 2027 KPIs, there is nothing for you to do: " +
      (f27 === "1" ? "you'll get an email when it's final, and " : "once it's final, ") +
      "View your 2027 KPIs & IDP opens them. If you manage a team, Your team is where you set their KPIs and plans, one person at a time.";
    return run(stopsText, { document, csfSo: !!c.csf, running: !!c.running, here27 });
  });
  console.log(JSON.stringify(out));
} else {
  // the same here27 text is taken from the real source: it is the one multi-line statement before STOPS
  const here27Text = cut("var here27 = ", "at a time.\";");
  const out = spec.worlds.map((w) => {
    const document = {
      body: { getAttribute: (k) => (k === "data-chat-history" && w.chat ? "1" : null) },
      querySelector: (s) => ((w.present[s] || 0) > 0 ? {} : null),
      querySelectorAll: (s) => Array.from({ length: w.present[s] || 0 }, (_, i) => ({ id: s + "#" + i, getClientRects: () => (w.hidden && w.hidden[s + "#" + i] ? [] : [1]) })),
    };
    const window = { onehrIsPhone: () => !!w.phone };
    const panel = { getAttribute: (k) => (k === "data-mode" ? (w.running ? "running" : "idle") : k === "data-flow27" ? (w.f27 === "" ? null : w.f27) : null) };
    const lead = "var running = panel.getAttribute('data-mode') === 'running'; var csfSo = " + (w.csf ? "true" : "false") + "; var f27 = panel.getAttribute('data-flow27');\n" + here27Text + "\n";
    const r = new Function("document", "window", "panel", lead + stopsText + "\n" + filterText + "\n return stops;")(document, window, panel);
    return r.map((s) => ({ title: s.title, text: s.text, nodes: s.nodes.map((n) => n.id) }));
  });
  console.log(JSON.stringify(out));
}
