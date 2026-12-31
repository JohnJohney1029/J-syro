/* =========================================================
   J-SYRO AI — workspace-ai.js
   AI coding assistant panel for the J-SYRO workspace.
   Calls the site's /api/ai/chat endpoint, which enforces
   daily limits per user (FREE 20/day, paid plans 200/day,
   admin unlimited).
========================================================= */
(() => {
    "use strict";

    const SUPABASE_URL = "https://sajlcmcotxssyvovykkm.supabase.co";
    const SUPABASE_KEY = "sb_publishable_6_oc0OAP5GXLJatcYM8Osw__8TVvBuX";
    const CHAT_KEY = "jsyro-ai-chat-v1";
    const API_ORIGIN = "https://j-syro-qfe80f-preview.freebuff.site";
    const MAX_STORED = 40;
    const MAX_CONTEXT_CHARS = 12000;

    let messages = [];
    let busy = false;
    let usage = null;
    let client = null;

    const $ = selector => document.querySelector(selector);

    function readChat() {
        try {
            const saved = JSON.parse(localStorage.getItem(CHAT_KEY) || "[]");
            return Array.isArray(saved)
                ? saved.filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
                : [];
        } catch {
            return [];
        }
    }

    function saveChat() {
        try {
            localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-MAX_STORED)));
        } catch {
            /* ignore storage errors */
        }
    }

    function escapeHtml(value) {
        return String(value ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#039;");
    }

    function inlineFormat(text) {
        let out = escapeHtml(text);
        out = out.replace(/`([^`\n]+)`/g, "<code>$1</code>");
        out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        return out.replace(/\n/g, "<br>");
    }

    function renderMessage(m, index) {
        const menuButton =
            `<button type="button" class="jsyro-ai-more" data-index="${index}" aria-label="Message options" title="Message options">⋯</button>`;

        if (m.role === "user") {
            return `<div class="jsyro-ai-msg user" data-index="${index}">${menuButton}<div class="jsyro-ai-bubble">${inlineFormat(m.content)}</div></div>`;
        }

        const parts = [];
        const pattern = /```([\w+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
        let last = 0;
        let match;
        const codeButtons = [];

        while ((match = pattern.exec(m.content)) !== null) {
            const before = m.content.slice(last, match.index).trim();
            if (before) parts.push(`<div class="jsyro-ai-text">${inlineFormat(before)}</div>`);
            const lang = escapeHtml(match[1] || "code");
            const code = match[2].replace(/\n$/, "");
            codeButtons.push(
                `<button type="button" class="jsyro-ai-insert" data-code="${encodeURIComponent(code)}" title="Insert this code into the active file">Insert ${lang}</button>`
            );
            last = match.index + match[0].length;
        }

        const rest = m.content.slice(last).trim();
        if (rest) parts.push(`<div class="jsyro-ai-text">${inlineFormat(rest)}</div>`);
        if (!parts.length && !codeButtons.length && !(Array.isArray(m.edits) && m.edits.length)) parts.push(`<div class="jsyro-ai-text">${inlineFormat(m.content)}</div>`);

        const editChips = Array.isArray(m.edits) && m.edits.length
            ? `<div class="jsyro-ai-edits">${m.edits.map(e =>
                  `<span class="jsyro-ai-edit">${e.action === "created" ? "＋" : "✎"} ${escapeHtml(e.name)}</span>`
              ).join("")}</div>`
            : "";
        const oldCodeChips = codeButtons.length
            ? `<div class="jsyro-ai-edits">${codeButtons.join("")}</div>`
            : "";

        return `<div class="jsyro-ai-msg assistant" data-index="${index}"><div class="jsyro-ai-bubble">${parts.join("")}${editChips}${oldCodeChips}</div>${menuButton}</div>`;
    }

    function getClient() {
        if (client) return client;
        if (typeof workspaceSupabase !== "undefined" && workspaceSupabase) {
            client = workspaceSupabase;
            return client;
        }
        if (window.supabase && typeof window.supabase.createClient === "function") {
            client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
            return client;
        }
        return null;
    }

    async function getToken() {
        try {
            const sb = getClient();
            if (!sb) return "";
            const { data } = await sb.auth.getSession();
            return data?.session?.access_token || "";
        } catch {
            return "";
        }
    }

    function usageText() {
        if (!usage) return "";
        if (usage.unlimited) return usage.isAdmin ? "Admin · Unlimited" : "Unlimited";
        return `${usage.remaining} / ${usage.limit} left today`;
    }

    function renderUsage() {
        const badge = $("#jsyroAiUsage");
        if (!badge) return;
        badge.textContent = usageText() || "…";
        badge.classList.toggle("limit", !!usage && !usage.unlimited && usage.remaining <= 0);
    }

    function renderChat() {
        const list = $("#jsyroAiMessages");
        if (!list) return;

        if (!messages.length) {
            list.innerHTML =
                `<div class="jsyro-ai-empty"><img src="ai/ai-logo.svg" alt="" class="jsyro-ai-empty-logo"><strong>J-SYRO AI</strong>` +
                `<span>Tell me what to change. I edit your files directly.</span></div>`;
            return;
        }

        list.innerHTML =
            messages.map(renderMessage).join("") +
            (busy ? `<div class="jsyro-ai-msg assistant"><div class="jsyro-ai-bubble jsyro-ai-typing">Thinking…</div></div>` : "");

        list.scrollTop = list.scrollHeight;
        renderUsage();
    }

    function renderError(text) {
        const list = $("#jsyroAiMessages");
        if (!list) return;
        const box = document.createElement("div");
        box.className = "jsyro-ai-error";
        box.textContent = text;
        list.appendChild(box);
        list.scrollTop = list.scrollHeight;
    }

    function cleanFileName(raw) {
        let name = String(raw || "").trim().replace(/^[./\\]+/, "");
        if (!name || name.length > 120) return "";
        if (/[\\:*?"<>|]/.test(name)) return "";
        if (name.split("/").some(part => !part || part === "." || part === "..")) return "";
        return name;
    }

    function parseReply(content) {
        const files = [];
        const pattern = /```file:[ \t]*([^\s`]+)[ \t]*\r?\n([\s\S]*?)```/g;
        let text = String(content || "").replace(pattern, (all, name, code) => {
            files.push({ name: name.trim(), code: code.replace(/\r\n/g, "\n").replace(/\n$/, "") });
            return "";
        });
        const open = /```file:[ \t]*([^\s`]+)[ \t]*\r?\n([\s\S]*)$/.exec(text);
        if (open) {
            files.push({ name: open[1].trim(), code: open[2].replace(/\r\n/g, "\n").replace(/\n$/, "") });
            text = text.slice(0, open.index);
        }
        text = text.replace(/\n{3,}/g, "\n\n").trim();
        return { text, files };
    }

    function codeReplyToFiles(reply, ctx) {
        const langToExt = { html: ".html", htm: ".html", css: ".css", js: ".js", javascript: ".js", mjs: ".js" };
        const names = (typeof state !== "undefined" && state && state.files) ? Object.keys(state.files) : [];
        const pattern = /```([\w+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
        return reply.replace(pattern, (all, rawLang, code) => {
            const lang = String(rawLang || "").toLowerCase();
            const ext = langToExt[lang];
            if (!ext) return all;
            let name = "";
            if (ctx && ctx.fileName && ctx.fileName.toLowerCase().endsWith(ext)) name = ctx.fileName;
            if (!name) name = names.find(n => n.toLowerCase() === "index" + ext || n.toLowerCase().endsWith("/index" + ext)) || names.find(n => n.toLowerCase() === (ext === ".css" ? "style.css" : ext === ".js" ? "script.js" : "") ) || names.find(n => n.toLowerCase().endsWith(ext));
            if (!name && ext === ".html") name = "index.html";
            if (!name && ext === ".css") name = "style.css";
            if (!name && ext === ".js") name = "script.js";
            if (!name) return all;
            return "```file:" + name + "\n" + code + "```";
        });
    }

    async function applyFileEdits(files) {
        if (typeof state === "undefined" || !state || !state.files) return [];
        const ed = typeof editor !== "undefined" && editor ? editor : document.getElementById("codeEditor");
        const done = [];

        for (const f of files) {
            const name = cleanFileName(f.name);
            if (!name) continue;
            const existed = Object.prototype.hasOwnProperty.call(state.files, name);

            if (existed && state.activeFile === name && ed && !ed.disabled) {
                ed.value = f.code;
                ed.setSelectionRange(f.code.length, f.code.length);
                ed.dispatchEvent(new Event("input", { bubbles: true }));
            } else {
                state.files[name] = f.code;
            }

            if (!existed) {
                if (!state.openFiles.includes(name)) state.openFiles.push(name);
                try {
                    if (typeof openFile === "function") openFile(name);
                } catch {
                    /* ignore */
                }
            }
            done.push({ name, action: existed ? "updated" : "created" });
        }

        try {
            if (state.activeFile) state.files[state.activeFile] = ed ? ed.value : state.files[state.activeFile];
            for (const item of done) state.dirty?.delete?.(item.name);
            if (typeof persistFiles === "function") persistFiles();
            if (typeof renderFiles === "function") renderFiles();
            if (typeof renderTabs === "function") renderTabs();
            if (typeof updateLineNumbers === "function") updateLineNumbers();
            if (typeof updateHighlighting === "function") updateHighlighting();
            const saveState = document.getElementById("saveState");
            if (saveState) saveState.textContent = "All changes saved";
        } catch {
            /* ignore */
        }
        try {
            if (typeof saveProjectToCloudSilently === "function") await saveProjectToCloudSilently();
        } catch {
            /* ignore cloud errors */
        }
        return done;
    }

    function currentContext() {
        const ctx = { fileName: "", code: "", isSelection: false };
        try {
            if (typeof state !== "undefined" && state && state.activeFile) {
                ctx.fileName = state.activeFile;
                const ed = typeof editor !== "undefined" && editor ? editor : document.getElementById("codeEditor");
                if (ed) {
                    const selected = ed.value.slice(ed.selectionStart, ed.selectionEnd);
                    if (selected && selected.trim()) {
                        ctx.code = selected.slice(0, MAX_CONTEXT_CHARS);
                        ctx.isSelection = true;
                    } else {
                        ctx.code = ed.value.slice(0, MAX_CONTEXT_CHARS);
                    }
                }
            }
            if (typeof state !== "undefined" && state && state.files) {
                ctx.files = Object.keys(state.files).slice(0, 60);
            }
        } catch {
            /* ignore context errors */
        }
        return ctx;
    }

    async function apiFetch(path, options) {
        try {
            const res = await fetch(path, options);
            if (res.status !== 404 && res.status !== 405 && res.status !== 501) return res;
        } catch {
            /* try the live site next */
        }
        return fetch(API_ORIGIN + path, options);
    }

    async function refreshUsage() {
        try {
            const token = await getToken();
            if (!token) {
                usage = null;
                renderUsage();
                return;
            }
            const res = await apiFetch("/api/ai/usage", {
                headers: { Authorization: `Bearer ${token}` }
            });
            const data = await res.json().catch(() => null);
            if (res.ok && data?.usage) {
                usage = data.usage;
                renderUsage();
            }
        } catch {
            /* ignore */
        }
    }

    async function sendMessage(text) {
        const input = $("#jsyroAiInput");
        const raw = typeof text === "string" ? text : (input?.value || "");
        const content = raw.trim();
        if (!content || busy) return;

        const token = await getToken();
        if (!token) {
            renderError("Please log in again to use J-SYRO AI.");
            return;
        }

        if (usage && !usage.unlimited && usage.remaining <= 0) {
            renderError("Daily AI limit reached. Try again tomorrow.");
            return;
        }

        if (input) input.value = "";
        messages.push({ role: "user", content });
        saveChat();
        busy = true;
        renderChat();

        try {
            const res = await apiFetch("/api/ai/chat", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    messages: messages.slice(-10).map(m => ({ role: m.role, content: m.content })),
                    context: currentContext()
                })
            });
            const data = await res.json().catch(() => null);

            if (res.status === 429) {
                if (data?.usage) {
                    usage = data.usage;
                }
                busy = false;
                renderChat();
                renderError(data?.error || "Daily AI limit reached. Try again tomorrow.");
                return;
            }

            if (!res.ok || !data?.reply) {
                busy = false;
                renderChat();
                renderError(data?.error || "AI did not answer. Please try again.");
                return;
            }

            if (data.usage) {
                usage = data.usage;
            }

            const ctx = currentContext();
            let parsed = parseReply(data.reply);
            if (!parsed.files.length && /```/.test(data.reply)) {
                const converted = codeReplyToFiles(data.reply, ctx);
                if (/```file:/.test(converted)) parsed = parseReply(converted);
            }
            let edits = [];
            if (parsed.files.length) {
                try {
                    edits = await applyFileEdits(parsed.files);
                } catch {
                    edits = [];
                }
            }
            let replyText = parsed.text;
            if (!replyText && edits.length) replyText = "File update ho gayi.";
            const assistantMsg = { role: "assistant", content: replyText || data.reply };
            if (edits.length) assistantMsg.edits = edits;
            messages.push(assistantMsg);
            saveChat();
        } catch {
            busy = false;
            renderChat();
            renderError("Could not reach the AI service. Check your internet and try again.");
            return;
        }

        busy = false;
        renderChat();
    }

    function insertCode(code) {
        const ed = typeof editor !== "undefined" && editor ? editor : document.getElementById("codeEditor");
        if (!ed || ed.disabled) {
            renderError("Open a file first to insert code.");
            return;
        }
        ed.setRangeText(code, ed.selectionStart, ed.selectionEnd, "end");
        ed.dispatchEvent(new Event("input", { bubbles: true }));
        try {
            if (typeof state !== "undefined" && state && state.activeFile) {
                state.files[state.activeFile] = ed.value;
            }
            if (typeof persistFiles === "function") persistFiles();
            if (typeof updateLineNumbers === "function") updateLineNumbers();
            if (typeof updateHighlighting === "function") updateHighlighting();
            if (typeof renderTabs === "function") renderTabs();
        } catch {
            /* ignore */
        }
        ed.focus();
    }

    function openMessageMenu(button) {
        const menu = $("#jsyroAiMenu");
        if (!menu) return;
        const index = Number(button.dataset.index);
        if (!Number.isInteger(index) || !messages[index]) return;

        menu.dataset.index = String(index);
        menu.classList.add("open");

        const rect = button.getBoundingClientRect();
        const menuWidth = 150;
        const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
        const top = Math.min(rect.bottom + 4, window.innerHeight - 52);
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    }

    function closeMessageMenu() {
        $("#jsyroAiMenu")?.classList.remove("open");
    }

    function deleteMessage(index) {
        if (!Number.isInteger(index) || index < 0 || index >= messages.length) return;
        messages.splice(index, 1);
        saveChat();
        closeMessageMenu();
        renderChat();
    }

    function ensureStyle() {
        if (document.getElementById("jsyroAiStyle")) return;
        const style = document.createElement("style");
        style.id = "jsyroAiStyle";
        style.textContent = `
#jsyroAiBtn{position:relative}
.jsyro-ai-panel{position:fixed;top:64px;right:14px;bottom:14px;width:min(400px,calc(100vw - 28px));z-index:2147482500;display:none;flex-direction:column;background:#12151d;color:#edf0f7;border:1px solid #2b3140;border-radius:16px;box-shadow:0 30px 100px rgba(0,0,0,.55);overflow:hidden;font-family:inherit}
.jsyro-ai-panel.open{display:flex}
.jsyro-ai-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 15px;border-bottom:1px solid #232838;background:#151a25}
.jsyro-ai-title{display:flex;flex-direction:column;gap:3px;min-width:0}
.jsyro-ai-title strong{font-size:13px;letter-spacing:.3px}
.jsyro-ai-title span{font-size:10px;color:#8f98ab}
.jsyro-ai-head-right{display:flex;align-items:center;gap:8px}
.jsyro-ai-usage{font-size:10px;font-weight:700;padding:4px 8px;border-radius:999px;background:rgba(99,91,255,.15);border:1px solid rgba(99,91,255,.4);color:#b7b2ff;white-space:nowrap}
.jsyro-ai-usage.limit{background:rgba(239,115,115,.12);border-color:rgba(239,115,115,.4);color:#f4a4a4}
.jsyro-ai-logo{width:20px;height:20px;display:block;border-radius:5px;flex:0 0 auto}
#jsyroAiBtn{display:flex;align-items:center;justify-content:center;padding:0}
#jsyroAiBtn img{width:24px;height:24px;display:block;border-radius:6px;object-fit:contain}
@media (max-width:440px){#jsyroAiBtn img{width:20px;height:20px;border-radius:5px}}
.jsyro-ai-title strong{display:flex;align-items:center;gap:6px}
.jsyro-ai-empty-logo{width:38px;height:38px;border-radius:10px;display:block;margin-bottom:4px}
.jsyro-ai-more{flex:0 0 auto;align-self:flex-end;width:22px;height:22px;padding:0;margin:0 2px;border:1px solid transparent;background:transparent;color:#8f98ab;border-radius:6px;cursor:pointer;font-size:15px;line-height:1;display:flex;align-items:center;justify-content:center}
.jsyro-ai-more:hover{background:#1b2130;border-color:#2b3140;color:#edf0f7}
.jsyro-ai-menu{position:fixed;z-index:2147483600;display:none;min-width:150px;padding:5px;border:1px solid #2b3140;border-radius:9px;background:#171c28;box-shadow:0 14px 40px rgba(0,0,0,.5)}
.jsyro-ai-menu.open{display:block}
.jsyro-ai-menu button{display:flex;align-items:center;gap:7px;width:100%;padding:7px 9px;border:0;background:transparent;color:#f08d8d;font-size:11px;font-weight:600;text-align:left;border-radius:6px;cursor:pointer}
.jsyro-ai-menu button:hover{background:rgba(239,115,115,.12)}
.jsyro-ai-close{width:30px;height:30px;border:1px solid #2b3140;background:#1b1f2a;color:#9aa2b3;border-radius:8px;cursor:pointer;font-size:17px;line-height:1}
.jsyro-ai-chips{display:flex;gap:6px;flex-wrap:wrap;padding:10px 15px 0}
.jsyro-ai-chip{border:1px solid #2b3140;background:#1b1f2a;color:#c9d0de;border-radius:999px;padding:5px 10px;font-size:10px;cursor:pointer}
.jsyro-ai-chip:hover{border-color:#635bff;color:#fff}
.jsyro-ai-messages{flex:1;overflow-y:auto;padding:12px 15px;display:flex;flex-direction:column;gap:10px}
.jsyro-ai-empty{display:flex;flex-direction:column;gap:5px;align-items:center;text-align:center;color:#8f98ab;font-size:11px;padding:30px 10px}
.jsyro-ai-empty strong{color:#edf0f7;font-size:13px}
.jsyro-ai-msg{display:flex}
.jsyro-ai-msg.user{justify-content:flex-end}
.jsyro-ai-bubble{max-width:92%;padding:9px 12px;border-radius:12px;font-size:12px;line-height:1.6;word-break:break-word;background:#1b2130;border:1px solid #2b3140}
.jsyro-ai-msg.user .jsyro-ai-bubble{background:#635bff;border-color:#635bff;color:#fff}
.jsyro-ai-bubble code{background:rgba(0,0,0,.35);padding:1px 4px;border-radius:4px;font-family:ui-monospace,Consolas,monospace;font-size:11px}
.jsyro-ai-code{margin:8px 0;border:1px solid #2b3140;border-radius:9px;overflow:hidden;background:#0d1017}
.jsyro-ai-code-head{display:flex;align-items:center;justify-content:space-between;padding:5px 9px;background:#171c28;font-size:9px;color:#8f98ab;text-transform:uppercase;letter-spacing:.5px}
.jsyro-ai-insert{border:1px solid #635bff;background:#635bff;color:#fff;border-radius:5px;padding:3px 8px;font-size:9px;font-weight:700;cursor:pointer}
.jsyro-ai-code pre{margin:0;padding:9px 10px;overflow-x:auto;font-size:11px;line-height:1.55;font-family:ui-monospace,Consolas,monospace;color:#dfe5f1}
.jsyro-ai-typing{color:#8f98ab;font-style:italic}
.jsyro-ai-edits{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.jsyro-ai-edit{font-size:10px;font-weight:600;padding:2px 7px;border-radius:999px;background:rgba(99,91,255,.15);border:1px solid rgba(99,91,255,.4);color:#b7b2ff;font-family:ui-monospace,Consolas,monospace}
.jsyro-ai-error{margin:0 15px 8px;padding:8px 11px;border-radius:8px;background:rgba(239,115,115,.12);border:1px solid rgba(239,115,115,.4);color:#f4a4a4;font-size:11px}
.jsyro-ai-compose{display:flex;gap:8px;padding:11px 13px;border-top:1px solid #232838;background:#151a25;align-items:flex-end}
.jsyro-ai-compose textarea{flex:1;resize:none;min-height:40px;max-height:120px;padding:9px 10px;border-radius:9px;border:1px solid #2b3140;background:#0f131b;color:#edf0f7;font:inherit;font-size:12px;outline:none}
.jsyro-ai-compose textarea:focus{border-color:#635bff}
.jsyro-ai-send{height:40px;padding:0 14px;border-radius:9px;border:1px solid #635bff;background:#635bff;color:#fff;font-size:11px;font-weight:700;cursor:pointer}
.jsyro-ai-send:disabled{opacity:.55;cursor:default}
@media (max-width:640px){.jsyro-ai-panel{top:58px;right:8px;left:8px;bottom:8px;width:auto}}
`;
        document.head.appendChild(style);
    }

    function openPanel() {
        const panel = $("#jsyroAiPanel");
        if (!panel) return;
        panel.classList.add("open");
        renderChat();
        refreshUsage();
        setTimeout(() => $("#jsyroAiInput")?.focus(), 50);
    }

    function closePanel() {
        $("#jsyroAiPanel")?.classList.remove("open");
    }

    function buildPanel() {
        if ($("#jsyroAiPanel")) return;
        const panel = document.createElement("section");
        panel.id = "jsyroAiPanel";
        panel.className = "jsyro-ai-panel";
        panel.setAttribute("aria-label", "J-SYRO AI assistant");
        panel.innerHTML = `
            <div class="jsyro-ai-head">
                <div class="jsyro-ai-title">
                    <strong><img src="ai/ai-logo.svg" alt="" class="jsyro-ai-logo">J-SYRO AI</strong>
                    <span>Edits your files directly</span>
                </div>
                <div class="jsyro-ai-head-right">
                    <span class="jsyro-ai-usage" id="jsyroAiUsage">…</span>
                    <button type="button" class="jsyro-ai-close" id="jsyroAiClose" aria-label="Close AI panel">×</button>
                </div>
            </div>
            <div class="jsyro-ai-chips">
                <button type="button" class="jsyro-ai-chip" data-prompt="Explain this code in simple words.">Explain code</button>
                <button type="button" class="jsyro-ai-chip" data-prompt="Find bugs or problems in this code and fix them.">Find bugs</button>
                <button type="button" class="jsyro-ai-chip" data-prompt="Improve this code and keep it short.">Improve code</button>
            </div>
            <div class="jsyro-ai-messages" id="jsyroAiMessages"></div>
            <div class="jsyro-ai-compose">
                <textarea id="jsyroAiInput" rows="1" placeholder="Ask J-SYRO AI… (Enter to send)"></textarea>
                <button type="button" class="jsyro-ai-send" id="jsyroAiSend">Send</button>
            </div>
        `;
        document.body.appendChild(panel);

        const menu = document.createElement("div");
        menu.id = "jsyroAiMenu";
        menu.className = "jsyro-ai-menu";
        menu.innerHTML = `<button type="button" id="jsyroAiDeleteMsg" data-act="delete">🗑 Delete message</button>`;
        document.body.appendChild(menu);

        menu.addEventListener("click", event => {
            if (event.target.closest("[data-act='delete']")) {
                deleteMessage(Number(menu.dataset.index));
            }
        });

        document.addEventListener("click", event => {
            const more = event.target.closest(".jsyro-ai-more");
            if (more) {
                event.stopPropagation();
                const openFor = $("#jsyroAiMenu")?.classList.contains("open") ? $("#jsyroAiMenu").dataset.index : null;
                if (openFor === more.dataset.index) closeMessageMenu();
                else openMessageMenu(more);
                return;
            }
            if (!event.target.closest("#jsyroAiMenu")) closeMessageMenu();
        });

        window.addEventListener("resize", closeMessageMenu);

        $("#jsyroAiClose").addEventListener("click", closePanel);

        const input = $("#jsyroAiInput");
        const send = $("#jsyroAiSend");

        const syncSendState = () => {
            send.disabled = busy;
        };

        send.addEventListener("click", () => sendMessage());
        input.addEventListener("keydown", event => {
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                sendMessage();
            }
        });
        input.addEventListener("input", syncSendState);

        panel.querySelectorAll(".jsyro-ai-chip").forEach(chip => {
            chip.addEventListener("click", () => sendMessage(chip.dataset.prompt));
        });

        panel.addEventListener("click", event => {
            const btn = event.target.closest(".jsyro-ai-insert");
            if (!btn) return;
            try {
                insertCode(decodeURIComponent(btn.dataset.code || ""));
            } catch {
                renderError("Code could not be inserted.");
            }
        });

        panel.addEventListener("keydown", event => {
            if (event.key === "Escape") closePanel();
        });
    }

    function ensureButton() {
        if ($("#jsyroAiBtn")) return;
        const activity = document.querySelector(".activity-top") || document.querySelector(".activity-bar");
        if (!activity) return;

        const button = document.createElement("button");
        button.id = "jsyroAiBtn";
        button.className = "activity-button";
        button.type = "button";
        button.title = "J-SYRO AI";
        button.setAttribute("aria-label", "J-SYRO AI assistant");
        button.innerHTML = `<img src="ai/ai-logo.svg" alt="J-SYRO AI">`;
        button.addEventListener("click", () => {
            const panel = $("#jsyroAiPanel");
            if (panel && panel.classList.contains("open")) closePanel();
            else openPanel();
        });

        const extBtn = document.getElementById("extensionsBtn");
        if (extBtn && extBtn.parentElement === activity) {
            extBtn.insertAdjacentElement("afterend", button);
        } else {
            activity.appendChild(button);
        }

        // Keep the AI button right below the Extensions button.
        setTimeout(() => {
            const again = document.getElementById("jsyroAiBtn");
            const ext = document.getElementById("extensionsBtn");
            if (again && ext && ext.parentElement && again.previousElementSibling !== ext) {
                ext.insertAdjacentElement("afterend", again);
            }
        }, 600);
    }

    function init() {
        messages = readChat();
        ensureStyle();
        buildPanel();
        ensureButton();
        renderChat();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
