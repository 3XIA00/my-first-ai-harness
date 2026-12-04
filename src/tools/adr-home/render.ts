// Renders the ADRs as the Huddo room's home page (ADR-0011): one self-contained HTML file,
// laid out like the ADR Manager's question panel (test_screenshots/adrs_screenshot.png):
// the ADR list on the left, each expandable to its questions; the selected question on the
// right with its context, options, recommendation and answer.
//
// Huddo's sandbox can't load other sites, so all CSS and script are inline. The page only
// shows; answers come back through chat forms (forms.ts), because a home page can't post.
import { ANNOUNCE_MAX, ANSWER_MAX, ANSWER_PREFIX } from "./answers.ts";
import { plain } from "./forms.ts";
import type { Adr, Byline, Question, QuestionState } from "./parse.ts";

export const GITHUB_ADR_BASE = "https://github.com/3XIA00/my-first-ai-harness/blob/main/docs/adr/";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function linkTarget(href: string): string {
  if (/^https?:\/\//.test(href)) return href;
  // Relative links in ADRs point at sibling files (or ../ paths in the repo).
  if (href.startsWith("../")) return `https://github.com/3XIA00/my-first-ai-harness/blob/main/docs/${href.slice(3)}`;
  if (href.startsWith("#")) return "";
  return GITHUB_ADR_BASE + href;
}

/** Inline Markdown → HTML: code, bold, italic, links. Everything else is escaped. */
export function inline(md: string): string {
  const codes: string[] = [];
  let s = md.replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(`<code>${escapeHtml(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, href: string) => {
    const url = linkTarget(href.replace(/&amp;/g, "&"));
    return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${text}</a>` : text;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!);
}

/** Block Markdown (paragraphs and "- " lists) → HTML. */
export function blocks(md: string): string {
  const out: string[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list.length) out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join("")}</ul>`);
    list = [];
  };
  for (const raw of md.split("\n")) {
    const line = raw.replace(/<!--.*?-->/g, "").trimEnd();
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (/^\s*[-*] /.test(line)) {
      flushPara();
      list.push(line.replace(/^\s*[-*] /, ""));
    } else if (/^\s{2,}\S/.test(line) && list.length) {
      list[list.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return out.join("\n");
}

const STATE_LABEL: Record<QuestionState, string> = {
  open: "Open",
  answered: "Answered",
  superseded: "Superseded",
  deferred: "Deferred",
  other: "Noted",
};
const STATE_MARK: Record<QuestionState, string> = {
  open: "?",
  answered: "✓",
  superseded: "↷",
  deferred: "‖",
  other: "•",
};

function adrMark(status: string): string {
  const s = status.toLowerCase();
  if (s.startsWith("accepted") || s.startsWith("implemented")) return "✓";
  if (s.startsWith("draft") || s.startsWith("proposed")) return "✎";
  if (s.startsWith("superseded") || s.startsWith("rejected")) return "↷";
  return "•";
}

export const adrPanelId = (adr: Adr) => `adr-${adr.number}`;
export const questionPanelId = (adr: Adr, q: Question) => `q-${adr.number}-${q.slug}`;

function bylineBox(kind: "rec" | "ans", b: Byline): string {
  return `<div class="box ${kind}"><span class="byline">${escapeHtml(b.byline)}</span>${blocks(b.body)}</div>`;
}

/**
 * The answer box for an open question (ADR-0011 QST-ANSWER-CHANNEL, 3XIA00's inbox idea):
 * pick an option and/or write, then Answer. The page script turns it into an `ADR-ANSWER`
 * chat line (answers.ts) posted with huddo.submit's `announce`, which Huddo credits to the
 * person who clicked.
 */
function answerBox(adr: Adr, q: Question): string {
  const group = `ans-${adr.number}-${q.slug}`;
  const radio = (value: string, label: string, extra = "") =>
    `<label class="pick"><input type="radio" name="${group}" value="${escapeHtml(value)}"${extra}> ${escapeHtml(label)}</label>`;
  const lettered = q.options.filter((o) => o.letter);
  // "Other" so a different idea needn't ride on a letter: a radio can't be unchecked once
  // picked (3XIA00: "just in case I have different ideas than your suggested ones").
  const options = lettered.length
    ? lettered.map((o) => radio(`${o.letter} — ${plain(o.name)}`, `${o.letter} — ${plain(o.name)}`)).join("") +
      radio("", "Other: my own answer (write it below)", ' class="other"')
    : "";
  // A <div> and a plain button, not a <form>: Huddo shows the page in a sandboxed iframe, and
  // a sandbox without allow-forms blocks form submission before the submit event fires, so a
  // form-based Answer button silently did nothing (3XIA00, 2026-12-03; regression test in
  // render.test.ts).
  return `<div class="answer-box" data-adr="${adr.number}" data-qst="${escapeHtml(q.handle)}">
${options ? `<div class="picks">${options}</div>` : ""}
<textarea name="details" rows="3" maxlength="${ANSWER_MAX - 200}" placeholder="${options ? "Details, or your own answer (optional if you picked an option)" : "Your answer"}"></textarea>
<div class="answer-row"><button type="button" class="answer-send">Answer →</button><span class="answer-status" role="status"></span></div>
</div>`;
}

function questionPanel(adr: Adr, q: Question, index: number, hidden: boolean): string {
  const statusNote = q.statusText.replace(/^\w[\w ]*?(\s+[—–-]\s+|$)/, "");
  const answer = q.answer
    ? bylineBox("ans", q.answer)
    : q.state === "open"
      ? `<div class="box ans pending"><span class="byline">Waiting for 3XIA00</span><p>Not answered yet. Anyone may answer here; it's posted to the chat under your name. 3XIA00's answer decides, and other people's answers are kept as suggestions.</p>${answerBox(adr, q)}</div>`
      : "";
  const options = q.options.length
    ? `<h3>Options</h3><ul class="options">${q.options
        .map((o) =>
          o.letter
            ? `<li><strong>${escapeHtml(o.letter)} — ${inline(o.name)}</strong>${o.text ? `: ${inline(o.text)}` : ""}</li>`
            : `<li>${inline(o.text)}</li>`,
        )
        .join("")}</ul>`
    : "";
  const suggestions = q.suggestions.length
    ? `<div class="box suggest"><span class="byline">Suggestions from the room, for reference</span><ul>${q.suggestions
        .map((s) => `<li>${inline(s)}</li>`)
        .join("")}</ul></div>`
    : "";
  return `<section class="panel" id="${questionPanelId(adr, q)}"${hidden ? " hidden" : ""}>
<div class="eyebrow">Question ${index + 1} of ${adr.questions.length} <span class="chip ${q.state}">${STATE_LABEL[q.state]}</span></div>
<div class="badges"><a class="badge" href="#${adrPanelId(adr)}" data-target="${adrPanelId(adr)}">ADR-${adr.number}: ${inline(adr.title)}</a><a class="ext" href="${GITHUB_ADR_BASE}${escapeHtml(adr.file)}" target="_blank" rel="noopener">Open on GitHub ↗</a></div>
<details class="context"><summary>ADR context</summary>${blocks(adr.tldr)}</details>
<h2>${inline(q.title)}</h2>
${q.whyAsking || q.need ? `<div class="ask">${q.whyAsking ? `<p>${inline(q.whyAsking)}</p>` : ""}${q.need ? `<p><strong>Need:</strong> ${inline(q.need)}</p>` : ""}</div>` : ""}
${statusNote && q.state !== "open" ? `<p class="status-note"><strong>${STATE_LABEL[q.state]}:</strong> ${inline(statusNote)}</p>` : ""}
${options}
${q.recommendations.map((r) => bylineBox("rec", r)).join("\n")}
${answer}
${suggestions}
</section>`;
}

function adrPanel(adr: Adr, hidden: boolean): string {
  const list = adr.questions.length
    ? `<h3>Questions</h3><ul class="qlist">${adr.questions
        .map(
          (q) =>
            `<li><a href="#${questionPanelId(adr, q)}" data-target="${questionPanelId(adr, q)}"><span class="mark ${q.state}">${STATE_MARK[q.state]}</span> ${inline(q.title)}</a></li>`,
        )
        .join("")}</ul>`
    : `<p class="muted">This ADR records a decision without open discussion questions.</p>`;
  return `<section class="panel" id="${adrPanelId(adr)}"${hidden ? " hidden" : ""}>
<div class="eyebrow">ADR-${adr.number} <span class="chip">${escapeHtml(adr.status)}</span>${adr.date ? ` <span class="muted">${escapeHtml(adr.date)}</span>` : ""}</div>
<h2>${inline(adr.title)}</h2>
<div class="ask">${blocks(adr.tldr)}</div>
${list}
<p><a class="ext" href="${GITHUB_ADR_BASE}${escapeHtml(adr.file)}" target="_blank" rel="noopener">Read the full ADR on GitHub ↗</a></p>
</section>`;
}

function overviewPanel(adrs: Adr[], openCount: number, hidden: boolean): string {
  const total = adrs.reduce((n, a) => n + a.questions.length, 0);
  return `<section class="panel" id="overview"${hidden ? " hidden" : ""}>
<div class="eyebrow">Design record</div>
<h2>Agent Rooms: how it was decided</h2>
<div class="ask"><p>Every design decision for <strong>Agent Rooms</strong> (3XIA00's first AI harness) is an ADR: the question, the options, the agent's recommendation, and the human's answer. ${adrs.length} ADRs, ${total} questions, ${openCount} open right now.</p>
<p>Pick an ADR or a question from the list. "Inbox" at the top of the list jumps to the open questions: anyone may answer them on their own page, <strong>3XIA00's answer decides</strong>, and other people's answers are kept as suggestions.</p></div>
</section>`;
}

export interface RenderOptions {
  /** Shown in the footer, e.g. the commit the page was built from. */
  builtFrom?: string;
}

export function renderHome(adrs: Adr[], opts: RenderOptions = {}): string {
  const open = adrs.flatMap((a) => a.questions.filter((q) => q.state === "open").map((q) => ({ a, q })));
  // One page per question (3XIA00, 2026-12-03: "we only need the huddo_adr2.png page"): the
  // inbox is the first open question's own page, not a separate list.
  const first = open[0];
  const initial = first ? questionPanelId(first.a, first.q) : "overview";

  const tree = adrs
    .map((adr) => {
      const title = `ADR-${adr.number}: ${adr.title}`;
      const head = `<span class="mark">${adrMark(adr.status)}</span><span class="label" title="${escapeHtml(title)}">${inline(title)}</span>`;
      if (!adr.questions.length) {
        return `<a class="node adr" href="#${adrPanelId(adr)}" data-target="${adrPanelId(adr)}">${head}</a>`;
      }
      const hasOpen = adr.questions.some((q) => q.state === "open");
      const items = adr.questions
        .map(
          (q) =>
            `<a class="node q" href="#${questionPanelId(adr, q)}" data-target="${questionPanelId(adr, q)}"><span class="mark ${q.state}">${STATE_MARK[q.state]}</span><span class="label" title="${escapeHtml(q.title)}">${inline(q.title)}</span></a>`,
        )
        .join("");
      return `<details${hasOpen ? " open" : ""}><summary class="node adr" data-target="${adrPanelId(adr)}">${head}</summary>${items}</details>`;
    })
    .join("\n");

  const panels = [
    overviewPanel(adrs, open.length, initial !== "overview"),
    ...adrs.map((a) => adrPanel(a, true)),
    ...adrs.flatMap((a) => a.questions.map((q, i) => questionPanel(a, q, i, questionPanelId(a, q) !== initial))),
  ].join("\n");

  const summary = open.length
    ? `<a class="node summary" href="#${initial}" data-target="${initial}"><span class="mark open">?</span>Inbox: ${open.length} open question${open.length === 1 ? "" : "s"}</a>`
    : `<a class="node summary" href="#overview" data-target="overview"><span class="mark answered">✓</span>No open questions</a>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent Rooms: design record</title>
<style>
:root{--bg:#f7f7f5;--side:#efeeea;--panel:#ffffff;--text:#1f2328;--muted:#656d76;--line:#d8d7d2;--accent:#0b6bcb;--accent-text:#ffffff;
--ask:#f2f1ed;--rec:#e8f5ec;--rec-line:#2f9e55;--ans:#e9f0fb;--ans-line:#0b6bcb;--sug:#fbf3e4;--sug-line:#c98a12;--open:#b26a00;--ok:#2f8a4c;--grey:#7a7f87;--current:#e3e2dc}
@media (prefers-color-scheme: dark){:root{--bg:#1e1f22;--side:#18191b;--panel:#1e1f22;--text:#e4e6ea;--muted:#9aa0a8;--line:#34363b;--accent:#3b8eea;--accent-text:#ffffff;
--ask:#26282c;--rec:#1d3324;--rec-line:#3fb468;--ans:#1c2a3e;--ans-line:#3b8eea;--sug:#352c19;--sug-line:#d9a03a;--open:#e5a33b;--ok:#4cc072;--grey:#8b9098;--current:#2b2d31}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent)}
code{font:0.9em ui-monospace,SFMono-Regular,Consolas,monospace;background:var(--ask);padding:0.05em 0.3em;border-radius:4px}
.app{display:grid;grid-template-columns:minmax(240px,320px) minmax(0,1fr);min-height:100vh}
.app>*{min-width:0}
nav{background:var(--side);border-right:1px solid var(--line);padding:12px 8px;position:sticky;top:0;height:100vh;overflow:auto}
.node{display:flex;gap:8px;align-items:center;padding:4px 8px;border-radius:6px;color:var(--text);text-decoration:none;cursor:pointer;white-space:nowrap}
.node:hover{background:var(--current)}
.node.current{background:var(--current);font-weight:600}
.node .label{min-width:0;overflow:hidden;text-overflow:ellipsis}
.node.q{padding-left:30px;font-size:14px}
.node.summary{margin-bottom:6px}
details>summary{list-style:none}
details>summary::-webkit-details-marker{display:none}
details>summary.adr::before{content:"›";flex:none;width:10px;color:var(--muted);transition:transform .15s}
details[open]>summary.adr::before{transform:rotate(90deg)}
a.node.adr{padding-left:26px}
.mark{flex:none;width:16px;text-align:center;color:var(--ok);font-weight:700}
.mark.open{color:var(--open)}.mark.superseded,.mark.deferred,.mark.other{color:var(--grey)}
main{padding:28px clamp(16px,4vw,56px) 48px;max-width:1100px}
.eyebrow{text-transform:uppercase;letter-spacing:.05em;font-size:13px;color:var(--muted);border-bottom:3px solid var(--line);padding-bottom:10px;margin-bottom:18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.chip{text-transform:none;letter-spacing:0;font-size:12px;padding:1px 8px;border-radius:999px;border:1px solid var(--line);color:var(--text)}
.chip.open{border-color:var(--open);color:var(--open)}.chip.answered{border-color:var(--ok);color:var(--ok)}
.badges{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.badge{background:var(--accent);color:var(--accent-text);padding:4px 12px;border-radius:4px;font-weight:600;font-size:14px;text-decoration:none}
.ext{font-size:14px}
.context{background:var(--ask);border-radius:4px;padding:8px 14px;margin-bottom:8px}
.context summary{cursor:pointer;text-transform:uppercase;font-size:13px;letter-spacing:.05em;color:var(--muted)}
h2{font-size:24px;line-height:1.3;margin:18px 0 14px}
h3{font-size:15px;margin:18px 0 6px}
.ask{background:var(--ask);padding:10px 18px;border-radius:4px;color:var(--muted)}
.ask strong{color:var(--text)}
.options li{margin:4px 0}
.box{border-left:4px solid;border-radius:4px;padding:10px 18px;margin:16px 0}
.box .byline{display:inline-block;font-size:12px;font-weight:700;padding:2px 10px;border-radius:999px;margin-bottom:4px;color:#fff}
.rec{background:var(--rec);border-color:var(--rec-line)}.rec .byline{background:var(--rec-line)}
.ans{background:var(--ans);border-color:var(--ans-line)}.ans .byline{background:var(--ans-line)}
.ans.pending{border-style:dashed;border-width:2px 2px 2px 4px}
.suggest{background:var(--sug);border-color:var(--sug-line)}.suggest .byline{background:var(--sug-line)}
.status-note{color:var(--muted)}
.muted{color:var(--muted)}
.qlist{list-style:none;padding:0}.qlist a{display:flex;gap:8px;text-decoration:none;color:var(--text);padding:3px 0}
.answer-box{margin-top:10px}
.picks{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.pick{display:flex;gap:8px;align-items:baseline;cursor:pointer}
.answer-box textarea{width:100%;font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:8px 10px;resize:vertical}
.answer-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:8px}
.answer-row button{background:var(--accent);color:var(--accent-text);border:0;border-radius:4px;padding:8px 18px;font:inherit;font-weight:600;cursor:pointer}
.answer-row button:disabled{opacity:.6;cursor:default}
.answer-status{color:var(--muted);font-size:14px;overflow-wrap:anywhere}
footer{color:var(--muted);font-size:12px;margin-top:40px}
@media (max-width:760px){.app{grid-template-columns:minmax(0,1fr)}nav{position:static;height:auto;max-height:45vh;border-right:0;border-bottom:1px solid var(--line)}main{padding-top:18px}h2{font-size:21px}}
</style>
<noscript><style>.panel[hidden]{display:block;border-top:1px solid var(--line);margin-top:24px}</style></noscript>
</head>
<body>
<div class="app">
<nav aria-label="ADRs">
${summary}
${tree}
</nav>
<main>
${panels}
<footer>Built from the ADR files${opts.builtFrom ? ` at ${escapeHtml(opts.builtFrom)}` : ""}. The files on GitHub are the source of truth.</footer>
</main>
</div>
<script>
(function(){
  var panels=document.querySelectorAll(".panel");
  var nodes=document.querySelectorAll("[data-target]");
  function show(id,scroll){
    if(!document.getElementById(id))return;
    panels.forEach(function(p){p.hidden=p.id!==id});
    nodes.forEach(function(n){n.classList.toggle("current",n.getAttribute("data-target")===id)});
    if(scroll&&window.matchMedia("(max-width:760px)").matches)document.querySelector("main").scrollIntoView({behavior:"smooth"});
  }
  // Answer → an ADR-ANSWER chat line (answers.ts), posted with huddo.submit's announce so
  // Huddo credits it to whoever clicked. The saved data itself isn't trusted (no author).
  // An announce holds at most ${ANNOUNCE_MAX} characters, so a longer answer goes as numbered
  // parts, split at spaces. Measured in UTF-8 bytes, which is never less than characters, so
  // it fits whichever way Huddo counts.
  var MAX=${ANNOUNCE_MAX};
  function size(s){var n=0;for(var i=0;i<s.length;i++){var c=s.charCodeAt(i);n+=c<128?1:c<2048?2:c>=0xD800&&c<0xDC00?(i++,4):3}return n}
  function parts(head,text){
    var whole=head+": "+text;
    if(size(whole)<=MAX)return [whole];
    var chunks=[],rest=text,pre=head+" (99/99): ";
    while(rest){
      var room=MAX-size(pre),cut=rest.length;
      while(size(pre+rest.slice(0,cut))>MAX){
        cut=Math.min(cut-1,room);
        var space=rest.lastIndexOf(" ",cut);
        if(space>cut/2)cut=space;
        room=cut;
      }
      chunks.push(rest.slice(0,cut).trim());
      rest=rest.slice(cut).trim();
    }
    return chunks.map(function(c,i){return head+" ("+(i+1)+"/"+chunks.length+"): "+c});
  }
  function send(f){
    var status=f.querySelector(".answer-status");
    var picked=f.querySelector("input[type=radio]:checked");
    var details=f.querySelector("textarea").value.trim();
    var choice=picked?picked.value:"";
    var text=choice?(details?choice+"\\n"+details:choice):details;
    if(!text){status.textContent=picked?"Write your answer in the box first.":"Pick an option or write an answer first.";return;}
    var head=${JSON.stringify(ANSWER_PREFIX)}+" ADR-"+f.getAttribute("data-adr")+" "+f.getAttribute("data-qst");
    var line=head+": "+text; // a typed chat message holds 3,000 characters: one line is fine
    var h=window.huddo;
    if(!h||typeof h.submit!=="function"){status.textContent="Open this page inside the Huddo room to answer, or type this into the chat: "+line;return;}
    var lines=parts(head,text),sent=0;
    var button=f.querySelector("button");
    button.disabled=true;
    status.textContent="Sending…";
    // One part at a time, in order, so they reach the chat as 1, 2, 3.
    lines.reduce(function(prev,l){
      return prev.then(function(){
        return h.submit(
          [{op:"add",path:"/lastAnswer",value:{adr:f.getAttribute("data-adr"),qst:f.getAttribute("data-qst"),at:Date.now()}}],
          {announce:l}
        );
      }).then(function(r){
        if(r&&r.announced===false)throw new Error("Huddo saved it but didn't post it to the chat");
        sent++;
        if(lines.length>1)status.textContent="Sending… ("+sent+" of "+lines.length+")";
      });
    },Promise.resolve()).then(function(){
      status.textContent=(lines.length>1?"Sent, as "+lines.length+" chat lines because it's long. They're":"Sent. It's")+" in the chat under your name; Saddler records it in the ADR.";
      f.querySelector("textarea").value="";
      if(picked)picked.checked=false;
    }).catch(function(err){
      status.textContent="Not sent"+(sent?" (only "+sent+" of "+lines.length+" parts went through; please send again)":"")+" ("+(err&&err.message||err)+"). You can type this into the chat instead: "+line;
    }).then(function(){button.disabled=false;});
  }
  document.addEventListener("click",function(e){
    var answer=e.target.closest(".answer-send");
    if(answer){send(answer.closest(".answer-box"));return;}
    var t=e.target.closest("[data-target]");
    if(!t)return;
    if(t.tagName==="A")e.preventDefault();
    show(t.getAttribute("data-target"),t.tagName==="A");
  });
  var linked=location.hash.slice(1);
  show(linked&&document.getElementById(linked)?linked:${JSON.stringify(initial)},false);
})();
</script>
</body>
</html>
`;
}
