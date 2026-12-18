(function () {
    "use strict";

    const MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"];

    const state = { year: "2026", month: "0" };
    const frCollectedDetails = [];
    let frCollectedTip = null;
    let frCollectedTipTimer = null;
    let frActiveCollectedCell = null;
    // Phones should open the full details dialog on tap. The compact hover
    // preview is reserved for devices with a real hover pointer.
    const frCollectedHoverEnabled = window.matchMedia
        ? window.matchMedia("(hover: hover) and (pointer: fine)").matches
        : true;

    // The shared, no-login copy at /leaderboard?key=... (user, 2026-12-07)
    // reads the same data through the key instead of a login.
    const PUBLIC_VIEW = window.location.pathname.replace(/\/+$/, "") === "/leaderboard";
    const SHARE_KEY = new URLSearchParams(window.location.search).get("key") || "";
    const keyParam = () => (PUBLIC_VIEW ? `&key=${encodeURIComponent(SHARE_KEY)}` : "");
    const yearSelect = document.getElementById("yearSelect");
    const monthSelect = document.getElementById("monthSelect");
    const cardsRow = document.getElementById("overviewCards");
    const loader = document.getElementById("overviewLoader");
    const emptyView = document.getElementById("overviewEmpty");

    function fmtRM(value) {
        const n = Number(value) || 0;
        return `RM ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function fmtCompact(value) {
        const n = Number(value) || 0;
        if (Math.abs(n) >= 1e6) return `RM ${(n / 1e6).toFixed(2)}m`;
        if (Math.abs(n) >= 1e3) return `RM ${(n / 1e3).toFixed(1)}k`;
        return fmtRM(n);
    }

    function escapeHtml(str) {
        return String(str == null ? "" : str).replace(/[&<>"']/g, c => (
            { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
        ));
    }

    /** "+12.4% vs last month" with its own colour, or null when there is no
     *  prior month to compare against -- deliberately silent rather than
     *  showing a made-up 0%. */
    function deltaText(current, previous, mode) {
        if (previous === null || previous === undefined) return null;
        const cur = Number(current) || 0, prev = Number(previous) || 0;
        if (mode === "points") {
            const diff = cur - prev;
            if (Math.abs(diff) < 0.005) return { text: "No change vs last month", cls: "flat" };
            return {
                text: `${diff > 0 ? "+" : "−"}${Math.abs(diff).toFixed(2)} pts vs last month`,
                cls: diff > 0 ? "up" : "down",
            };
        }
        if (mode === "count") {
            const diff = cur - prev;
            if (diff === 0) return { text: "No change vs last month", cls: "flat" };
            return {
                text: `${diff > 0 ? "+" : "−"}${Math.abs(diff)} vs last month`,
                cls: diff > 0 ? "up" : "down",
            };
        }
        if (!prev) return { text: "No prior month on file", cls: "flat" };
        const pct = (cur - prev) / Math.abs(prev) * 100;
        if (Math.abs(pct) < 0.05) return { text: "No change vs last month", cls: "flat" };
        return {
            text: `${pct > 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}% vs last month`,
            cls: pct > 0 ? "up" : "down",
        };
    }

    /** How each figure is worked out, shown when the card is hovered (user,
     *  4 Dec 2026). Keyed by the stat card's label, or by the id of the list
     *  inside a leaderboard panel. Plain wording, kept in step with app.py. */
    const SR_PERIOD = "January to the month picked in the menu (All months = to the latest month)";
    const ANS_NOTE = "ANS is the Sales Report's sales figure: the Original Price when the invoice is fully paid, otherwise the invoice total including EPP; each case falls in the month it was paid.";
    const CALC_TIPS = {
        "Total Agents":
            "<b>Total Agents</b>Internal and Outsource agents with a line in the Commission Report for the period. An agent who sells in several months is counted once.",
        "Total Cases":
            "<b>Total Cases</b>Distinct agent + customer pairs in the Commission Report for the period, Internal and Outsource together. Each customer is counted once per agent, however many months they appear in.",
        "Total Sales":
            "<b>Total Sales</b>Sum of every agent's sales value in the Commission Report for the period, Internal and Outsource together. Shown in millions (m) or thousands (k).",
        "Total Collected Payment":
            "<b>Total Collected Payment</b>Every payment received in the period, by payment date (Malaysia time), on any invoice that is not deleted, whatever year the invoice is from. EPP is not included.",
        mdpcList:
            `<b>Million Dollar Producer Club</b>Agents whose Sales Report Collected Payment reaches RM 1,000,000. Collected Payment = cash received on the year's invoices, less EPP, ${SR_PERIOD}. Biggest first.`,
        tpIntList:
            `<b>Top Producers · Internal</b>Internal agents ranked by Sales Report ACC ANS (the TOTAL column), ${SR_PERIOD}. Top 5. Cases = Sales Report ACC number of cases. ${ANS_NOTE}`,
        tpOutList:
            `<b>Top Producers · Outsource</b>Outsource agents ranked by Sales Report ACC ANS (the TOTAL column), ${SR_PERIOD}. Top 5. Cases = Sales Report ACC number of cases. ${ANS_NOTE}`,
        tcList:
            `<b>Top Number of Cases</b>Agents ranked by Sales Report ACC number of cases, ${SR_PERIOD}. Internal and Outsource together; ANS breaks a tie. Top 5.`,
        brList:
            `<b>Big Record Breaker</b>The 5 biggest single cases by ANS, ${SR_PERIOD}. Internal and Outsource, residential and commercial together, so one agent can hold several places. A shared case counts in full (100%) for every agent on it and is listed once with all their names.`,
        dgList:
            `<b>Top Direct Group</b>Outsource leaders with at least one direct report on the Data page (Agent Roles "Reports To"). Team total = the leader's own ACC ANS + each direct report's ANS for the months that link was in force. Direct reports only, no deeper levels. ${SR_PERIOD}. Hover a row for the members.`,
        trIntList:
            `<b>Top Rookie · Internal</b>Rookie = first ever invoice on or after 1 Oct 2025 (all spellings of the agent's name combined). Internal rookies ranked by Sales Report ACC ANS, ${SR_PERIOD}. Top 5.`,
        trOutList:
            `<b>Top Rookie · Outsource</b>Rookie = first ever invoice on or after 1 Oct 2025 (all spellings of the agent's name combined). Outsource rookies ranked by Sales Report ACC ANS, ${SR_PERIOD}. Top 5.`,
        frIntList:
            `<b>Internal Sales Agent Full Ranking</b>Every Internal agent with ANS in the period, ranked by Sales Report ACC ANS, ${SR_PERIOD}. No cut-off. Branch = the agent's Sales Report branch; Collected = Sales Report Collected Payment; Cases = Sales Report ACC number of cases.`,
        frOutList:
            `<b>Outsource Sales Agent Full Ranking</b>Every Outsource agent with ANS in the period, ranked by Sales Report ACC ANS, ${SR_PERIOD}. No cut-off. Branch = the agent's Sales Report branch; Collected = Sales Report Collected Payment; Cases = Sales Report ACC number of cases.`,
    };

    /** Puts each panel's explanation in a hover box and an ⓘ beside its title. */
    function attachPanelTips() {
        Object.keys(CALC_TIPS).forEach(id => {
            const list = document.getElementById(id);
            const panel = list && list.closest("section.card");
            if (!panel || panel.querySelector(":scope > .calc-tip")) return;
            panel.classList.add("has-calc");
            const tip = document.createElement("div");
            tip.className = "calc-tip";
            tip.setAttribute("role", "tooltip");
            tip.innerHTML = CALC_TIPS[id];
            panel.appendChild(tip);
            const h3 = panel.querySelector("h3");
            if (h3 && !h3.querySelector(".calc-i")) {
                h3.insertAdjacentHTML("beforeend", ' <span class="calc-i" aria-hidden="true" title="What is this?">ⓘ</span>');
            }
        });
    }

    /** Touch screens: a panel's explanation opens from its (i) icon and
     *  closes on the next tap anywhere (user, 2026-12-07). Mouse users keep
     *  the hover box. */
    function bindTouchTips() {
        if (!window.matchMedia || !window.matchMedia("(hover: none)").matches) return;
        document.addEventListener("click", (e) => {
            const icon = e.target.closest && e.target.closest(".calc-i");
            const owner = icon && icon.closest(".has-calc");
            const wasOpen = owner && owner.classList.contains("tip-open");
            document.querySelectorAll(".has-calc.tip-open").forEach(el => el.classList.remove("tip-open"));
            if (owner && !wasOpen) owner.classList.add("tip-open");
        });
    }

    function makeCard(label, value, delta) {
        const deltaHtml = delta
            ? `<span class="metric-delta ${delta.cls}">${escapeHtml(delta.text)}</span>`
            : "";
        const calc = CALC_TIPS[label];
        return `<div class="card metric-card${calc ? " has-calc" : ""}">
            <div class="metric-details">
                <span class="metric-label">${escapeHtml(label)}${calc ? ' <span class="calc-i" aria-hidden="true" title="What is this?">ⓘ</span>' : ""}</span>
                <span class="metric-value">${escapeHtml(value)}</span>
                ${deltaHtml}
            </div>
            ${calc ? `<div class="calc-tip" role="tooltip">${calc}</div>` : ""}
        </div>`;
    }

    function renderCards(totals, prev) {
        const p = prev || {};
        // One row of four, all on the dark menu colour (user, 4 Dec 2026).
        // Total Commission, Total Other Commission, Total Referral and Total
        // Referral Fee were removed and Total Collected Payment added the
        // same day.
        cardsRow.innerHTML = [
            makeCard("Total Agents", String(totals.agents ?? 0),
                deltaText(totals.agents, prev ? p.agents : null, "count")),
            makeCard("Total Cases", String(totals.customers ?? 0),
                deltaText(totals.customers, prev ? p.customers : null, "count")),
            makeCard("Total Sales", fmtCompact(totals.sales), deltaText(totals.sales, prev ? p.sales : null)),
            // Cash received in the period (payment date), any invoice.
            makeCard("Total Collected Payment",
                totals.collected == null ? "-" : fmtCompact(totals.collected),
                totals.collected == null ? null
                    : deltaText(totals.collected, prev && p.collected != null ? p.collected : null)),
        ].join("");
    }

    /** "OLIVIER KOH CONG LEE" -> "Olivier Koh Cong Lee": the Sales Report
     *  keeps full names in capitals; the Overview reads in mixed case. */
    function titleCase(name) {
        return String(name || "").toLowerCase().replace(/(^|[\s/(-])([a-z])/g,
            (m, sep, ch) => sep + ch.toUpperCase());
    }

    /** Million Dollar Producer Club: every agent whose Sales Report Collected
     *  Payment (Jan to the chosen month) reaches the bar. */
    function renderMillionClub(members, bar, periodText) {
        const box = document.getElementById("mdpcList");
        const rule = document.getElementById("mdpcRule");
        if (!box) return;
        const barText = fmtRM(bar || 1000000).replace(/\.00$/, "");
        if (rule) rule.textContent = `Collected Payment ≥ ${barText} · ${periodText}`;
        if (members == null) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
            return;
        }
        if (!members.length) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">No agent has reached ${escapeHtml(barText)} collected yet.</span></div>`;
            return;
        }
        box.innerHTML = members.map((m, i) => {
            const internal = String(m.channel).toLowerCase() === "internal";
            return `
            <div class="top-row mdpc-row">
                <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                <span class="top-name">${escapeHtml(titleCase(m.agent))}</span>
                <span class="top-tag ${internal ? "int" : "out"}">${internal ? "INT" : "OUT"}</span>
                <span class="top-amt">${fmtRM(m.collected)}</span>
            </div>`;
        }).join("");
    }

    /** Top Producers: the top 5 agents by the year's ANS (Sales Report ACC
     *  ANS), Internal and Outsource ranked together. */
    function renderTopProducers(data, periodText) {
        // A separate card each for Internal and Outsource agents (user,
        // 4 Dec 2026), each ranked within its own channel.
        const fill = (listId, ruleId, label, rows) => {
            const box = document.getElementById(listId);
            const rule = document.getElementById(ruleId);
            if (!box) return;
            if (rule) rule.textContent = `Top 5 ${label} agents by annual ANS · ${periodText}`;
            if (data == null) {
                box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
                return;
            }
            box.innerHTML = (rows && rows.length)
                ? rows.map((r, i) => `
                <div class="top-row">
                    <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                    <span class="top-name">${escapeHtml(titleCase(r.agent))}</span>
                    <span class="tp-cases tp-count">${r.cases} ${r.cases === 1 ? "case" : "cases"}</span>
                    <span class="top-amt tp-ans">${fmtRM(r.ans)}</span>
                </div>`).join("")
                : `<div class="top-row"><span class="top-empty">No ${label} sales this year yet.</span></div>`;
        };
        fill("tpIntList", "tpIntRule", "Internal", data && data.internal);
        fill("tpOutList", "tpOutRule", "Outsource", data && data.outsource);
    }

    /** Top Number of Cases: the top 5 agents by the year's case count (Sales
     *  Report ACC), Internal and Outsource together; ANS shown alongside. */
    function renderTopCases(rows, periodText) {
        const box = document.getElementById("tcList");
        const rule = document.getElementById("tcRule");
        if (!box) return;
        if (rule) rule.textContent = `Top 5 by number of cases · ${periodText}`;
        if (rows == null) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
            return;
        }
        if (!rows.length) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">No cases this year yet.</span></div>`;
            return;
        }
        box.innerHTML = rows.map((r, i) => {
            const internal = String(r.channel).toLowerCase() === "internal";
            return `
            <div class="top-row">
                <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                <span class="top-name">${escapeHtml(titleCase(r.agent))}</span>
                <span class="top-tag ${internal ? "int" : "out"}">${internal ? "INT" : "OUT"}</span>
                <span class="tp-cases">${fmtRM(r.ans)}</span>
                <span class="top-amt tp-ans tp-count">${r.cases} ${r.cases === 1 ? "case" : "cases"}</span>
            </div>`;
        }).join("");
    }

    /** Big Record Breaker: each agent's highest single deal by ANS (all
     *  combined, 100% credit on shared cases), top 5. */
    function renderRecordBreakers(rows, periodText) {
        const box = document.getElementById("brList");
        const rule = document.getElementById("brRule");
        if (!box) return;
        if (rule) rule.textContent = `Top 5 single cases by ANS · all combined, 100% credit · ${periodText}`;
        if (rows == null) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
            return;
        }
        if (!rows.length) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">No deals this year yet.</span></div>`;
            return;
        }
        box.innerHTML = rows.map((r, i) => {
            const internal = String(r.channel).toLowerCase() === "internal";
            const when = r.month ? MONTH_NAMES[r.month - 1].slice(0, 3) : "";
            const deal = `${r.customer || "-"}${when ? ` · ${when}` : ""}`;
            return `
            <div class="top-row">
                <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                <span class="top-name br-name">${escapeHtml((r.agents && r.agents.length ? r.agents : [r.agent]).map(titleCase).join(" & "))}
                    <span class="br-deal" title="${escapeHtml(deal)}">${escapeHtml(deal)}</span></span>
                <span class="top-tag ${internal ? "int" : "out"}">${internal ? "INT" : "OUT"}</span>
                <span class="top-amt tp-ans">${fmtRM(r.ans)}</span>
            </div>`;
        }).join("");
    }

    /** Top Direct Group: Outsource leaders ranked by their direct group's
     *  total ANS -- own ANS plus each direct report's (Data page Reports To),
     *  for the months that link was in force. Hover a row for the members. */
    function renderDirectGroups(rows, periodText) {
        const box = document.getElementById("dgList");
        const rule = document.getElementById("dgRule");
        if (!box) return;
        if (rule) rule.textContent = `Outsource leader · by team total ANS (own + direct team) · ${periodText}`;
        if (rows == null) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
            return;
        }
        if (!rows.length) {
            box.innerHTML = `<div class="top-row"><span class="top-empty">No Outsource leader with a direct team yet.</span></div>`;
            return;
        }
        box.innerHTML = rows.map((r, i) => {
            const members = r.members || [];
            const tip = [`${titleCase(r.agent)} (own): ${fmtRM(r.own_ans)}`]
                .concat(members.map(m => `${titleCase(m.agent)}: ${fmtRM(m.ans)}`))
                .concat([`Team total: ${fmtRM(r.team_ans)}`]).join("\n");
            const n = members.length;
            return `
            <div class="top-row" title="${escapeHtml(tip)}">
                <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                <span class="top-name br-name">${escapeHtml(titleCase(r.agent))}
                    <span class="br-deal">Own ${escapeHtml(fmtRM(r.own_ans))} · ${n} direct ${n === 1 ? "member" : "members"}</span></span>
                <span class="top-tag out">OUT</span>
                <span class="top-amt tp-ans">${fmtRM(r.team_ans)}</span>
            </div>`;
        }).join("");
    }

    /** "2025-12-07" -> "7 Dec 2025". */
    function fmtDay(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
        if (!m) return "";
        return `${parseInt(m[3], 10)} ${MONTH_NAMES[parseInt(m[2], 10) - 1].slice(0, 3)} ${m[1]}`;
    }

    /** Top Rookie: agents whose first ever sale is on or after the join
     *  cut-off, top 5 by the year's ANS. "Joined" is the first sale date
     *  because no reliable join date is kept (user, 4 Dec 2026). */
    function renderTopRookies(data, fromIso, periodText) {
        // A separate card each for Internal and Outsource rookies (user,
        // 4 Dec 2026), each ranked within its own channel.
        const since = fmtDay(fromIso || "2025-10-01");
        const fill = (listId, ruleId, label, rows) => {
            const box = document.getElementById(listId);
            const rule = document.getElementById(ruleId);
            if (!box) return;
            if (rule) rule.textContent = `Joined from ${since} · Top 5 ${label} rookies by annual ANS · ${periodText}`;
            if (data == null) {
                box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
                return;
            }
            box.innerHTML = (rows && rows.length)
                ? rows.map((r, i) => `
                <div class="top-row">
                    <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                    <span class="top-name" title="First sale ${escapeHtml(fmtDay(r.first_sale))}">${escapeHtml(titleCase(r.agent))}</span>
                    <span class="tp-cases tr-since">since ${escapeHtml(fmtDay(r.first_sale))}</span>
                    <span class="tp-cases tp-count">${r.cases} ${r.cases === 1 ? "case" : "cases"}</span>
                    <span class="top-amt tp-ans">${fmtRM(r.ans)}</span>
                </div>`).join("")
                : `<div class="top-row"><span class="top-empty">No ${label} rookie sales this year yet.</span></div>`;
        };
        fill("trIntList", "trIntRule", "Internal", data && data.internal);
        fill("trOutList", "trOutRule", "Outsource", data && data.outsource);
    }

    /** Full ranking (user, 4 Dec 2026): every Internal / Outsource agent
     *  with ANS in the period, by annual ANS, with a column heading row. */
    function renderFullRanking(data, periodText, year, through) {
        frCollectedDetails.length = 0;
        hideFrCollectedTip();
        const fill = (listId, ruleId, label, rows) => {
            const box = document.getElementById(listId);
            const rule = document.getElementById(ruleId);
            if (!box) return;
            const n = rows ? rows.length : 0;
            if (rule) rule.textContent = `${n} ${n === 1 ? "agent" : "agents"} · ranked by annual ANS · ${periodText}`;
            if (data == null) {
                box.innerHTML = `<div class="top-row"><span class="top-empty">Sales Report data is still being prepared.</span></div>`;
                return;
            }
            if (!n) {
                box.innerHTML = `<div class="top-row"><span class="top-empty">No ${label} sales this year yet.</span></div>`;
                return;
            }
            box.innerHTML = `
                <div class="top-row fr-head">
                    <span class="fr-rank-h">#</span>
                    <span class="top-name">Agent</span>
                    <span class="fr-branch">Branch</span>
                    <span class="top-amt tp-ans">ANS</span>
                    <span class="fr-collected">Collected</span>
                    <span class="tp-cases">Cases</span>
                </div>` + rows.map((r, i) => {
                    const detailRows = Array.isArray(r.collected_cases) ? r.collected_cases : [];
                    const ansRows = Array.isArray(r.ans_cases) ? r.ans_cases : [];
                    const detailIndex = (detailRows.length || ansRows.length)
                        ? frCollectedDetails.push({ agent: r.agent, collected: r.collected, cases: detailRows,
                            ans: r.ans, ansCases: ansRows, year, through, channel: label }) - 1
                        : -1;
                    // ANS cell: the cases behind it (user, 2026-12-18) -- a
                    // hover on a desktop, a pop-up on a tap (phones).
                    const ansAttrs = ansRows.length
                        ? ` fr-collected-detail" data-fr-ans="${detailIndex}" tabindex="0" role="button" aria-haspopup="dialog" aria-label="View ANS by case for ${escapeHtml(titleCase(r.agent))}" title="Click to view ANS by case"`
                        : `"`;
                    const detailAttrs = detailRows.length
                        ? ` fr-collected-detail" data-fr-collected="${detailIndex}" tabindex="0" role="button" aria-haspopup="dialog" aria-label="View collected payment by case for ${escapeHtml(titleCase(r.agent))}" title="Click to view collected payment by case"`
                        : `"`;
                    return `
                <div class="top-row fr-agent-row" data-fr-detail="${detailIndex}">
                    <span class="top-rank rank-circle${i === 0 ? " rank-first" : ""}">${i + 1}</span>
                    <span class="top-name">${escapeHtml(titleCase(r.agent))}</span>
                    <span class="fr-branch">${escapeHtml(frBranch(r.branch))}</span>
                    <span class="top-amt tp-ans${ansAttrs}>${fmtRM(r.ans)}</span>
                    <span class="fr-collected${detailAttrs}>${r.collected == null ? "-" : fmtRM(r.collected)}</span>
                    <span class="tp-cases">${r.cases}</span>
                </div>`;
                }).join("");
        };
        fill("frIntList", "frIntRule", "Internal", data && data.internal);
        fill("frOutList", "frOutRule", "Outsource", data && data.outsource);
        runLeaderboardSearch();
    }

    /** Customer / invoice search (user, 2026-12-18): matches the period's
     *  Collected cases by customer name or invoice number (spaces, dashes
     *  and case ignored), lists them with their agent, and narrows the Full
     *  Ranking to the agents found. Clearing the box shows everyone again. */
    const normSearch = s => String(s || "").toLowerCase().replace(/[\s\-_/.]+/g, "");

    function runLeaderboardSearch() {
        const input = document.getElementById("lbSearch");
        const results = document.getElementById("lbSearchResults");
        const clearBtn = document.getElementById("lbSearchClear");
        if (!input || !results) return;
        const raw = input.value.trim();
        const q = normSearch(raw);
        if (clearBtn) clearBtn.hidden = !raw;
        const rows = document.querySelectorAll("#frIntList .fr-agent-row, #frOutList .fr-agent-row");
        if (q.length < 2) {
            results.hidden = true;
            results.innerHTML = "";
            rows.forEach(r => { r.hidden = false; });
            return;
        }
        const hits = [];
        const agentsHit = new Set();
        frCollectedDetails.forEach((d, idx) => {
            (d.cases || []).forEach(x => {
                if (normSearch(x.n).includes(q) || normSearch(x.inv).includes(q)) {
                    hits.push({ d, x });
                    agentsHit.add(idx);
                }
            });
        });
        rows.forEach(r => { r.hidden = !agentsHit.has(Number(r.dataset.frDetail)); });
        results.hidden = false;
        if (!hits.length) {
            results.innerHTML = `<div class="top-row"><span class="top-empty">No customer or invoice matches “${escapeHtml(raw)}” in this period's Collected cases.</span></div>`;
            return;
        }
        hits.sort((a, b) => String(a.x.n || "").localeCompare(String(b.x.n || ""))
            || (Number(a.x.ord) - Number(b.x.ord)));
        const total = hits.reduce((s, h) => s + (Number(h.x.c) || 0), 0);
        const body = hits.map(({ d, x }) => {
            const pct = x.pc == null ? "—"
                : `${Number(x.pc).toLocaleString("en-MY", { maximumFractionDigits: 1 })}%`;
            return `<tr><td>${escapeHtml(titleCase(d.agent))}</td>`
                + `<td>${escapeHtml(d.channel || "")}</td>`
                + `<td>${escapeHtml(x.mo || "")}</td>`
                + `<td class="sr-tip-cust">${escapeHtml(x.n || "(unknown)")}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.inv || "")}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.last_paid || "—")}</td>`
                + `<td class="numeric sr-collected-center">${fmtRM(x.c)}</td>`
                + `<td class="numeric sr-collected-center">${pct}</td></tr>`;
        }).join("");
        results.innerHTML = `<div class="lb-search-count">${hits.length} ${hits.length === 1 ? "case" : "cases"} · ${agentsHit.size} ${agentsHit.size === 1 ? "agent" : "agents"} · Collected ${fmtRM(total)} — Full Ranking below shows only these agents</div>
            <div class="lb-search-scroll"><table class="sr-tip-table lb-search-table"><thead><tr><th>Agent</th><th>Channel</th><th>Month</th><th>Customer</th><th class="sr-collected-center">Invoice / line</th><th class="sr-collected-center">Last paid</th><th class="sr-collected-center">Collected</th><th class="sr-collected-center">% Payment</th></tr></thead>
            <tbody>${body}</tbody></table></div>`;
    }

    function bindLeaderboardSearch() {
        const input = document.getElementById("lbSearch");
        if (!input) return;
        let t = null;
        input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(runLeaderboardSearch, 150); });
        const clearBtn = document.getElementById("lbSearchClear");
        if (clearBtn) clearBtn.addEventListener("click", () => {
            input.value = "";
            runLeaderboardSearch();
            input.focus();
        });
    }

    /** Branch cell on the Full Ranking: the Sales Report's branch, "-" when
     *  the agent has none. */
    function frBranch(b) {
        const t = String(b || "").trim();
        return !t || t === "(unassigned)" ? "-" : t;
    }

    function frCollectedTable(entry, full = false) {
        const allCases = (entry.cases || []).slice().sort((a, b) =>
            (Number(a.ord) - Number(b.ord)) || String(a.n || "").localeCompare(String(b.n || "")));
        const cases = full ? allCases : allCases.slice(0, 12);
        const more = allCases.length - cases.length;
        const rows = cases.map((x, i) => {
            const samePrev = i > 0 && cases[i - 1].mo === x.mo;
            const sameNext = i + 1 < cases.length && cases[i + 1].mo === x.mo;
            const edges = `${samePrev ? "" : " sr-month-start"}${sameNext ? "" : " sr-month-end"}`;
            const pct = x.pc == null ? "—"
                : `${Number(x.pc).toLocaleString("en-MY", { maximumFractionDigits: 1 })}%`;
            return `<tr class="${edges.trim()}"><td>${escapeHtml(x.mo || "")}</td>`
                + `<td class="sr-tip-cust">${escapeHtml(x.n || "(unknown)")}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.inv || "")}</td>`
                + `<td class="numeric sr-collected-center">${Number(x.payment_count) || "—"}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.last_paid || "—")}</td>`
                + `<td class="numeric sr-collected-center">${fmtRM(x.c)}</td>`
                + `<td class="numeric sr-collected-center">${pct}</td></tr>`;
        }).join("") + (more
            ? `<tr><td colspan="7" class="sr-tip-none">…and ${more} more ${more === 1 ? "case" : "cases"} — click the Collected amount to see all</td></tr>` : "");
        const paymentCount = allCases.reduce((sum, x) => sum + (Number(x.payment_count) || 0), 0);
        const detailTotal = allCases.reduce((sum, x) => sum + (Number(x.c) || 0), 0);
        return `<div class="sr-tip-head sr-collected-total-head"><span class="sr-collected-agent">${escapeHtml(titleCase(entry.agent))} — </span>Collected ${fmtRM(entry.collected)}, ${allCases.length} ${allCases.length === 1 ? "case" : "cases"}</div>
            <table class="sr-tip-table"><thead><tr><th>Month</th><th>Customer</th><th class="sr-collected-center">Invoice / line</th><th class="sr-collected-center">Payments</th><th class="sr-collected-center">Last paid</th><th class="sr-collected-center">Collected</th><th class="sr-collected-center">% Payment</th></tr></thead>
            <tbody>${rows}</tbody><tfoot><tr class="sr-tip-total"><td colspan="3">Total (${allCases.length} ${allCases.length === 1 ? "case" : "cases"})</td><td class="numeric sr-collected-center">${paymentCount}</td><td></td><td class="numeric sr-collected-center">${fmtRM(detailTotal)}</td><td></td></tr></tfoot></table>`;
    }

    /** ANS by case (user, 2026-12-18): the Sales Report cases behind the
     *  Full Ranking's ANS cell -- Original Price when fully paid, otherwise
     *  the full invoice total (EPP included). */
    function frAnsTable(entry, full = false) {
        const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const allCases = (entry.ansCases || []).slice().sort((a, b) =>
            (Number(a.m) - Number(b.m)) || String(a.n || "").localeCompare(String(b.n || "")));
        const cases = full ? allCases : allCases.slice(0, 12);
        const more = allCases.length - cases.length;
        const rows = cases.map((x, i) => {
            const samePrev = i > 0 && cases[i - 1].m === x.m;
            const sameNext = i + 1 < cases.length && cases[i + 1].m === x.m;
            const edges = `${samePrev ? "" : " sr-month-start"}${sameNext ? "" : " sr-month-end"}`;
            return `<tr class="${edges.trim()}"><td>${escapeHtml(MON[(Number(x.m) || 1) - 1] || "")}</td>`
                + `<td class="sr-tip-cust">${escapeHtml(x.n || "(unknown)")}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.inv || "")}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.k || "")}</td>`
                + `<td class="sr-collected-center">${x.f ? "Original price" : "Full total"}</td>`
                + `<td class="numeric sr-collected-center">${fmtRM(x.s)}</td></tr>`;
        }).join("") + (more
            ? `<tr><td colspan="6" class="sr-tip-none">…and ${more} more ${more === 1 ? "case" : "cases"} — click the ANS amount to see all</td></tr>` : "");
        const total = allCases.reduce((sum, x) => sum + (Number(x.s) || 0), 0);
        const n = allCases.length;
        return `<div class="sr-tip-head sr-collected-total-head"><span class="sr-collected-agent">${escapeHtml(titleCase(entry.agent))} — </span>ANS ${fmtRM(entry.ans)}, ${n} ${n === 1 ? "case" : "cases"}</div>
            <table class="sr-tip-table"><thead><tr><th>Month</th><th>Customer</th><th class="sr-collected-center">Invoice</th><th class="sr-collected-center">Line</th><th class="sr-collected-center">Counted at</th><th class="sr-collected-center">ANS</th></tr></thead>
            <tbody>${rows}</tbody><tfoot><tr class="sr-tip-total"><td colspan="5">Total (${n} ${n === 1 ? "case" : "cases"})</td><td class="numeric sr-collected-center">${fmtRM(total)}</td></tr></tfoot></table>
            <div class="sr-tip-none fr-ans-note">Original price = invoice total less EPP, when fully paid; otherwise the full total.</div>`;
    }

    // Which detail a Full Ranking cell opens: Collected or ANS.
    const FR_DETAIL_SEL = ".fr-collected[data-fr-collected], .tp-ans[data-fr-ans]";
    function frCellDetail(cell) {
        const isAns = cell.dataset.frAns !== undefined;
        const entry = frCollectedDetails[Number(isAns ? cell.dataset.frAns : cell.dataset.frCollected)];
        return { entry, isAns };
    }

    function positionFrCollectedTip() {
        if (!frCollectedTip || !frActiveCollectedCell) return;
        const rect = frActiveCollectedCell.getBoundingClientRect();
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        const pad = 8;
        let left = rect.right + 8;
        if (left + frCollectedTip.offsetWidth > vw - pad) left = rect.left - frCollectedTip.offsetWidth - 8;
        left = Math.max(pad, Math.min(left, vw - frCollectedTip.offsetWidth - pad));
        let top = rect.top;
        top = Math.max(pad, Math.min(top, vh - frCollectedTip.offsetHeight - pad));
        frCollectedTip.style.left = `${Math.round(left)}px`;
        frCollectedTip.style.top = `${Math.round(top)}px`;
    }

    function showFrCollectedTip(cell) {
        const { entry: detail, isAns } = frCellDetail(cell);
        if (!detail || !frCollectedTip) return;
        clearTimeout(frCollectedTipTimer);
        frActiveCollectedCell = cell;
        frCollectedTip.innerHTML = isAns ? frAnsTable(detail, false) : frCollectedTable(detail, false);
        frCollectedTip.hidden = false;
        frCollectedTip.style.display = "block";
        positionFrCollectedTip();
    }

    function hideFrCollectedTip() {
        clearTimeout(frCollectedTipTimer);
        frActiveCollectedCell = null;
        if (frCollectedTip) {
            frCollectedTip.hidden = true;
            frCollectedTip.style.display = "none";
        }
    }

    function deferHideFrCollectedTip() {
        clearTimeout(frCollectedTipTimer);
        frCollectedTipTimer = setTimeout(() => {
            const tipHovered = frCollectedTip && frCollectedTip.matches(":hover");
            const cellHovered = frActiveCollectedCell && frActiveCollectedCell.matches(":hover");
            if (!tipHovered && !cellHovered) hideFrCollectedTip();
        }, 180);
    }

    function bindFullRankingCollectedTips() {
        frCollectedTip = document.createElement("div");
        frCollectedTip.className = "fr-collected-tip";
        frCollectedTip.hidden = true;
        frCollectedTip.setAttribute("role", "tooltip");
        document.body.appendChild(frCollectedTip);
        frCollectedTip.addEventListener("mouseenter", () => clearTimeout(frCollectedTipTimer));
        frCollectedTip.addEventListener("mouseleave", deferHideFrCollectedTip);
        ["frIntList", "frOutList"].forEach(id => {
            const box = document.getElementById(id);
            if (!box) return;
            if (frCollectedHoverEnabled) {
                box.addEventListener("mouseover", e => {
                    const cell = e.target.closest(FR_DETAIL_SEL);
                    if (cell && !cell.contains(e.relatedTarget)) showFrCollectedTip(cell);
                });
                box.addEventListener("mouseout", e => {
                    const cell = e.target.closest(FR_DETAIL_SEL);
                    if (cell && !cell.contains(e.relatedTarget) && !frCollectedTip.contains(e.relatedTarget)) {
                        deferHideFrCollectedTip();
                    }
                });
                box.addEventListener("focusin", e => {
                    const cell = e.target.closest(FR_DETAIL_SEL);
                    if (cell) showFrCollectedTip(cell);
                });
                box.addEventListener("focusout", deferHideFrCollectedTip);
            }
            box.addEventListener("click", e => {
                const cell = e.target.closest(FR_DETAIL_SEL);
                if (!cell) return;
                openFrCollectedModal(cell);
            });
            box.addEventListener("keydown", e => {
                if (e.key !== "Enter" && e.key !== " ") return;
                const cell = e.target.closest(FR_DETAIL_SEL);
                if (!cell) return;
                e.preventDefault();
                openFrCollectedModal(cell);
            });
        });
        document.addEventListener("scroll", hideFrCollectedTip, true);
        window.addEventListener("resize", hideFrCollectedTip);
        bindFrCollectedModal();
    }

    let frOpenCollectedEntry = null;

    function openFrCollectedModal(cell) {
        const modal = document.getElementById("frCollectedModal");
        const { entry, isAns } = frCellDetail(cell);
        if (!entry || !modal) return;
        frOpenCollectedEntry = entry;
        hideFrCollectedTip();
        const title = document.getElementById("frDetailModalTitle");
        if (title) title.textContent = isAns ? "ANS by case" : "Collected payment by case";
        // The PDF is the Collected Payment detail only.
        const pdfBtn = document.getElementById("frCollectedPdf");
        if (pdfBtn) pdfBtn.hidden = isAns;
        document.getElementById("frCollectedModalBody").innerHTML =
            isAns ? frAnsTable(entry, true) : frCollectedTable(entry, true);
        modal.style.display = "flex";
    }

    function closeFrCollectedModal() {
        const modal = document.getElementById("frCollectedModal");
        if (modal) modal.style.display = "none";
        frOpenCollectedEntry = null;
    }

    async function downloadFrCollectedPdf(btn) {
        const entry = frOpenCollectedEntry;
        if (!entry || !btn || btn.disabled) return;
        const label = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="icon">⏳</span><span class="btn-label"> Building PDF…</span>';
        try {
            const params = new URLSearchParams({
                agent: entry.agent,
                year: String(entry.year || state.year),
                month: String(entry.through || 12),
            });
            const res = await fetch(`/api/sales-report/collected-pdf?${params}`);
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                alert(body.message || body.error || "Failed to build the PDF.");
                return;
            }
            const blob = await res.blob();
            const disposition = res.headers.get("Content-Disposition") || "";
            const match = disposition.match(/filename="([^"]+)"/);
            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = objectUrl;
            link.download = match ? match[1] : `collected_payment_${state.year}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(objectUrl);
        } catch (err) {
            console.error("Failed to download Collected Payment PDF:", err);
            alert("Failed to download the PDF: " + err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = label;
        }
    }

    function bindFrCollectedModal() {
        const modal = document.getElementById("frCollectedModal");
        if (!modal) return;
        document.getElementById("frCollectedClose").addEventListener("click", closeFrCollectedModal);
        document.getElementById("frCollectedPdf").addEventListener("click", e =>
            downloadFrCollectedPdf(e.currentTarget));
        modal.addEventListener("click", e => {
            if (e.target === modal) closeFrCollectedModal();
        });
        document.addEventListener("keydown", e => {
            if (e.key === "Escape") closeFrCollectedModal();
        });
    }

    function setBusy(busy) {
        loader.classList.toggle("hidden", !busy);
    }

    // A cold cache (server just restarted, or a background rebuild is running)
    // resolves on its own within seconds, so poll rather than stranding the
    // user on a dead page they have to reload by hand.
    let retryTimer = null;
    const RETRY_MS = 1000;
    const MAX_RETRIES = 24;   // ~2 minutes, which covers a full prefetch
    let retries = 0;

    async function loadOverview(isRetry) {
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        if (!isRetry) retries = 0;
        setBusy(true);
        emptyView.classList.add("hidden");
        try {
            const base = PUBLIC_VIEW ? "/api/public/overview" : "/api/overview";
            const res = await fetch(`${base}?year=${encodeURIComponent(state.year)}&month=${encodeURIComponent(state.month)}${keyParam()}`);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Failed to load overview");

            if (!data.ready) {
                cardsRow.innerHTML = "";
                document.getElementById("mdpcList").innerHTML = "";
                document.getElementById("tpIntList").innerHTML = "";
                document.getElementById("tpOutList").innerHTML = "";
                document.getElementById("trIntList").innerHTML = "";
                document.getElementById("trOutList").innerHTML = "";
                document.getElementById("frIntList").innerHTML = "";
                document.getElementById("frOutList").innerHTML = "";
                document.getElementById("tcList").innerHTML = "";
                document.getElementById("brList").innerHTML = "";
                document.getElementById("dgList").innerHTML = "";
                const keepTrying = retries < MAX_RETRIES;
                document.getElementById("overviewEmptyMsg").textContent = keepTrying
                    ? `${data.message || "Commission data is still being prepared."} Retrying…`
                    : (data.message || "Commission data is still being prepared.");
                emptyView.classList.remove("hidden");
                if (keepTrying) {
                    retries += 1;
                    retryTimer = setTimeout(() => loadOverview(true), RETRY_MS);
                }
                return;
            }

            renderCards(data.totals, data.prev_totals);
            {
                const mth = parseInt(state.month, 10);
                const thru = mth > 0 ? mth : (data.ytd_through || 12);
                const periodText = `January – ${MONTH_NAMES[thru - 1]} ${state.year}`;
                renderMillionClub(data.million_club, data.million_club_bar, periodText);
                renderTopProducers(data.top_producers, periodText);
                renderTopCases(data.top_cases, periodText);
                renderRecordBreakers(data.record_breakers, periodText);
                renderDirectGroups(data.direct_groups, periodText);
                renderTopRookies(data.top_rookies, data.top_rookie_from, periodText);
                renderFullRanking(data.full_ranking, periodText, state.year, thru);
            }

            // A year-to-date view names its range rather than a single month,
            // so the heading cannot be read as one month's figures.
            const mth = parseInt(state.month, 10);
            document.getElementById("overviewTitle").textContent = `${state.year} Sales Leaderboard`;
            document.getElementById("overviewPeriod").textContent = (mth > 0)
                ? `${MONTH_NAMES[mth - 1]} ${state.year}`
                : `January – ${MONTH_NAMES[(data.ytd_through || 12) - 1]} ${state.year}`;
        } catch (err) {
            console.error("Overview load failed:", err);
            document.getElementById("overviewEmptyMsg").textContent = err.message;
            emptyView.classList.remove("hidden");
        } finally {
            setBusy(false);
        }
    }

    async function initAccountBar() {
        try {
            const res = await fetch("/api/me");
            if (!res.ok) { window.location.href = "/login"; return; }
            const me = await res.json();
            const whoami = document.getElementById("accountWhoami");
            if (whoami) whoami.textContent = `${me.username} (${me.role})`;
            const adminLink = document.getElementById("adminLink");
            if (adminLink && me.role === "admin") adminLink.style.display = "flex";
        } catch (err) {
            console.error("Failed to load account info:", err);
        }
    }

    /** Export PDF (user, 4 Dec 2026): the server builds the leaderboard for
     *  the year and period picked in the menu; the file is saved straight
     *  away. */
    async function exportPdf() {
        const btn = document.getElementById("lbExportPdf");
        if (!btn || btn.disabled) return;
        const label = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="icon">⏳</span><span class="btn-label"> Building PDF…</span>';
        try {
            const url = `${PUBLIC_VIEW ? "/api/public/overview/pdf" : "/api/overview/pdf"}`
                + `?year=${encodeURIComponent(state.year)}`
                + `&month=${encodeURIComponent(state.month)}${keyParam()}`;
            const res = await fetch(url);
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                alert(body.message || body.error || "Failed to build the PDF.");
                return;
            }
            const blob = await res.blob();
            const cd = res.headers.get("Content-Disposition") || "";
            const m = cd.match(/filename="([^"]+)"/);
            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = objectUrl;
            link.download = m ? m[1] : `sales_leaderboard_${state.year}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(objectUrl);
        } catch (err) {
            console.error("Failed to download the Sales Leaderboard PDF:", err);
            alert("Failed to download the PDF: " + err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = label;
        }
    }

    /** Share (user, 2026-12-07): the no-login leaderboard link, through the
     *  phone's share sheet where there is one, else copied to the clipboard. */
    async function shareLeaderboard() {
        const btn = document.getElementById("lbShare");
        if (!btn || btn.disabled) return;
        btn.disabled = true;
        try {
            const res = await fetch("/api/leaderboard/share-link");
            const body = await res.json().catch(() => ({}));
            if (!res.ok || !body.url) throw new Error(body.error || "Could not make the share link.");
            const title = `${state.year} Sales Leaderboard`;
            if (navigator.share) {
                try {
                    await navigator.share({ title, text: `${title} (live)`, url: body.url });
                    return;
                } catch (err) {
                    if (err && err.name === "AbortError") return;   // closed the sheet
                }
            }
            await copyText(body.url);
            flashButton(btn, '✅<span class="btn-label"> Link copied</span>');
        } catch (err) {
            console.error("Share failed:", err);
            alert(err.message);
        } finally {
            btn.disabled = false;
        }
    }

    async function copyText(text) {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return;
        }
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
    }

    function flashButton(btn, text) {
        const label = btn.innerHTML;
        btn.innerHTML = text;
        setTimeout(() => { btn.innerHTML = label; }, 1800);
    }

    function init() {
        state.year = yearSelect.value;
        // Opening the Sales Leaderboard always starts on "All months (year to
        // date)" (user, 2026-12-04), even if the browser restores an earlier pick.
        monthSelect.value = "0";
        state.month = "0";
        yearSelect.addEventListener("change", () => { state.year = yearSelect.value; loadOverview(); });
        monthSelect.addEventListener("change", () => { state.month = monthSelect.value; loadOverview(); });
        attachPanelTips();
        bindTouchTips();
        bindFullRankingCollectedTips();
        bindLeaderboardSearch();
        const pdfBtn = document.getElementById("lbExportPdf");
        if (pdfBtn) pdfBtn.addEventListener("click", exportPdf);

        const shareBtn = document.getElementById("lbShare");
        if (shareBtn) shareBtn.addEventListener("click", shareLeaderboard);

        const logoutBtn = document.getElementById("logoutBtn");
        if (logoutBtn) {
            logoutBtn.addEventListener("click", async () => {
                await fetch("/logout", { method: "POST" });
                window.location.href = "/login";
            });
        }

        if (!PUBLIC_VIEW) initAccountBar();
        loadOverview();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
