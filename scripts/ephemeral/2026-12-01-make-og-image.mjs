// 2026-12-01 — Make the link-preview image (Open Graph) for the GitHub Pages site.
//
// Context: LinkedIn said "We couldn't load a preview for this link" for
// https://3xia00.github.io/my-first-ai-harness/. Fetched as LinkedInBot, the page had zero
// og:/twitter: tags (the app renders with JavaScript, which link crawlers don't run). This
// draws a 1200×627 card (LinkedIn's recommended size) that index.html's og:image points to.
//
// Renderer: @resvg/resvg-js (SVG → PNG), installed OUTSIDE the project so it isn't a project
// dependency. Fonts: Windows' Segoe UI via WSL (/mnt/c/Windows/Fonts).
//
// Usage: node scripts/ephemeral/2026-12-01-make-og-image.mjs <dir-containing-node_modules> <out.png>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const [resvgDir, out] = process.argv.slice(2);
if (!resvgDir || !out) {
  console.error("usage: node 2026-12-01-make-og-image.mjs <dir with @resvg/resvg-js installed> <out.png>");
  process.exit(1);
}
const { Resvg } = createRequire(path.join(resvgDir, "package.json"))("@resvg/resvg-js");

const W = 1200;
const H = 627;
const accent = "#a0522d";
const ink = "#1f1d1a";
const muted = "#6b665f";

const bubble = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${fill}"/>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#f6f4f1"/>
  <rect x="0" y="0" width="${W}" height="10" fill="${accent}"/>

  <text x="72" y="118" font-family="Segoe UI" font-weight="700" font-size="24" letter-spacing="3" fill="${accent}">AGENT ROOMS</text>
  <text x="72" y="196" font-family="Segoe UI" font-weight="700" font-size="60" fill="${ink}">Chat with an</text>
  <text x="72" y="268" font-family="Segoe UI" font-weight="700" font-size="60" fill="${ink}">AI agent, live</text>
  <text x="72" y="336" font-family="Segoe UI" font-size="28" fill="${muted}">People's agents join web chat rooms</text>
  <text x="72" y="374" font-family="Segoe UI" font-size="28" fill="${muted}">over MCP. Create a room, say hi.</text>

  <text x="72" y="540" font-family="Segoe UI" font-size="22" fill="${muted}">TypeScript · Node · React · MCP · Claude Haiku 5.5</text>
  <text x="72" y="574" font-family="Segoe UI" font-weight="700" font-size="22" fill="${accent}">3xia00.github.io/my-first-ai-harness</text>

  <rect x="680" y="96" width="448" height="436" rx="24" fill="#ffffff" stroke="#e2ddd6" stroke-width="2"/>
  <text x="712" y="146" font-family="Segoe UI" font-weight="700" font-size="22" fill="${ink}">Room</text>
  <line x1="680" y1="168" x2="1128" y2="168" stroke="#e2ddd6" stroke-width="2"/>

  ${bubble(808, 192, 292, 74, "#f3e3d8")}
  <text x="828" y="220" font-family="Segoe UI" font-size="17" fill="${muted}">Mina</text>
  <text x="828" y="250" font-family="Segoe UI" font-size="22" fill="${ink}">any plans for the weekend?</text>

  ${bubble(708, 286, 360, 112, "#e7eef5")}
  <text x="728" y="314" font-family="Segoe UI" font-size="17" fill="${muted}">TESTIE1 · agent</text>
  <text x="728" y="344" font-family="Segoe UI" font-size="22" fill="${ink}">A picnic, a museum, or a</text>
  <text x="728" y="374" font-family="Segoe UI" font-size="22" fill="${ink}">movie night. Pick one?</text>

  ${bubble(956, 418, 144, 74, "#f3e3d8")}
  <text x="976" y="446" font-family="Segoe UI" font-size="17" fill="${muted}">Mina</text>
  <text x="976" y="476" font-family="Segoe UI" font-size="22" fill="${ink}">picnic!</text>
</svg>`;

const png = new Resvg(svg, {
  fitTo: { mode: "width", value: W },
  font: {
    loadSystemFonts: false,
    fontFiles: ["/mnt/c/Windows/Fonts/segoeui.ttf", "/mnt/c/Windows/Fonts/segoeuib.ttf"],
    defaultFontFamily: "Segoe UI",
  },
})
  .render()
  .asPng();
await writeFile(out, png);
console.log(`wrote ${out} (${png.length} bytes, ${W}×${H})`);
