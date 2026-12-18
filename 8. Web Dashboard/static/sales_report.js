(function () {
    "use strict";

    const MONTH_ABBR = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
        "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"];

    // `through` is the last month the report covers; null means "whatever
    // the ledger reaches", which is what the server picks on its own.
    const state = { year: "2026", through: null, data: null, search: "" };

    const yearSelect = document.getElementById("yearSelect");
    const periodSelect = document.getElementById("srPeriodSelect");
    const filterPanel = document.getElementById("srFilterPanel");
    const searchInput = document.getElementById("srAgentSearch");
    const clearSearchBtn = document.getElementById("srClearSearch");
    const matchNote = document.getElementById("srMatchNote");
    const cardsRow = document.getElementById("srCards");
    const sectionsBox = document.getElementById("srSections");
    const caveatBox = document.getElementById("srCaveat");
    const propReviewBox = document.getElementById("srPropReview");
    const loader = document.getElementById("srLoader");
    const emptyView = document.getElementById("srEmpty");
    const custListBox = document.getElementById("srCustList");

    function fmtRM(value) {
        return (Number(value) || 0).toLocaleString(undefined, {
            minimumFractionDigits: 2, maximumFractionDigits: 2,
        });
    }

    function fmtCompact(value) {
        const n = Number(value) || 0;
        if (Math.abs(n) >= 1e6) return `RM ${(n / 1e6).toFixed(2)}m`;
        if (Math.abs(n) >= 1e3) return `RM ${(n / 1e3).toFixed(1)}k`;
        return `RM ${fmtRM(n)}`;
    }

    function escapeHtml(str) {
        return String(str == null ? "" : str).replace(/[&<>"']/g, c => (
            { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
        ));
    }

    /** Comparable form of a name: lower case, punctuation and repeated spaces
     *  flattened. Lets "pua yee" find "ELYN PUA YEE LING" and keeps a stray
     *  double space or a "@" in a name from hiding a match. */
    function normalizeName(value) {
        return String(value == null ? "" : value)
            .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    }

    /** Every customer an agent's cases are for, in the compact form the search
     *  compares against (lower case, letters and digits only, no spaces). Read
     *  from the month cells' case lists, so it is exactly the names the NOC
     *  hovers show. Kept per agent so a keystroke does not rebuild it. */
    const customerKeys = new WeakMap();
    function agentCustomerKeys(a) {
        let keys = customerKeys.get(a);
        if (!keys) {
            const seen = new Set();
            (a.types || []).forEach(t => (t.months || []).forEach(m =>
                (m.custs || []).forEach(c => seen.add(normalizeName(c && c.n).replace(/ /g, "")))));
            seen.delete("");
            keys = [...seen];
            customerKeys.set(a, keys);
        }
        return keys;
    }

    /** The agent's own name, or any name the Data page holds for them, matches.
     *  The aliases cover "Caryn Dong" finding the row shown as Dong Leong Moi;
     *  they are stored without spaces, and so is the query they are compared
     *  with. */
    function nameMatches(a, q, qk) {
        return normalizeName(a.agent).includes(q)
            || (a.aliases || []).some(k => k.includes(qk));
    }

    /** One of the agent's customers matches. */
    function customerMatches(a, qk) {
        return agentCustomerKeys(a).some(k => k.includes(qk));
    }

    /** The agents the search box currently admits, in report order: those whose
     *  name matches and those with a matching customer. An empty box admits
     *  everyone, so every caller can read from this one list rather than
     *  deciding for itself whether a filter is active. */
    function visibleAgents(data) {
        const q = normalizeName(state.search);
        if (!q) return data.agents;
        const qk = q.replace(/ /g, "");
        return data.agents.filter(a => nameMatches(a, q, qk) || customerMatches(a, qk));
    }

    /** "1 agent" / "3 agents" -- filtering to a single person makes the
     *  bare plural show up constantly. */
    function plural(count, noun) {
        return `${count} ${noun}${count === 1 ? "" : "s"}`;
    }

    /** "600K" / "1.56M" — the headers name the bar, so they need the figure
     *  short enough to sit in a column heading. */
    function fmtThreshold(value) {
        const n = Number(value) || 0;
        if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M`;
        if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
        return fmtRM(n);
    }

    /** `extra` is ready-made HTML placed under the note (the branch breakdown). */
    function makeCard(label, value, note, extra = "") {
        return `<div class="card metric-card${extra ? " sr-has-branches" : ""}">
            <div class="metric-details">
                <span class="metric-label">${escapeHtml(label)}</span>
                <span class="metric-value">${escapeHtml(value)}</span>
                ${note ? `<span class="metric-delta flat">${escapeHtml(note)}</span>` : ""}
                ${extra}
            </div>
        </div>`;
    }

    /** One line per branch under the Internal / Outsource card: name, agents
     *  and cases, sales. Branches with nobody on screen are left out, so a
     *  search shows only where its agents sit; anyone outside the listed
     *  branches goes under "Other" so the lines still add up to the card. */
    function branchBreakdown(members, data) {
        const branches = data.branches || [];
        const groups = branches.map(b => [b, members.filter(a => a.branch === b)]);
        const other = members.filter(a => !branches.includes(a.branch));
        if (other.length) groups.push(["Other", other]);
        const rows = groups.filter(([, ag]) => ag.length).map(([b, ag]) => {
            const cases = ag.reduce((s, a) => s + a.acc_noc, 0);
            const sales = ag.reduce((s, a) => s + a.acc_ans, 0);
            return `<div class="sr-branch">
                <span class="sr-branch-name">${escapeHtml(b)}</span>
                <span class="sr-branch-meta">${plural(ag.length, "agent")} · ${plural(cases, "case")}</span>
                <span class="sr-branch-amt">${fmtCompact(sales)}</span>
            </div>`;
        });
        return rows.length ? `<div class="sr-branches">${rows.join("")}</div>` : "";
    }

    function renderCards(data) {
        // Computed from the visible agents rather than read from data.totals,
        // so the cards and the tables can never disagree while a search is on.
        // With an empty search box the two are the same sum.
        const shown = visibleAgents(data);
        const t = {
            cases: shown.reduce((s, a) => s + a.acc_noc, 0),
            sales: shown.reduce((s, a) => s + a.acc_ans, 0),
            agents: shown.length,
        };
        const internal = shown.filter(a => a.channel === "Internal");
        const outsource = shown.filter(a => a.channel === "Outsource");
        // EGA up to June; from July the card is "ESA Qualified", counting the
        // ESA column's qualifiers against its own bars. Counting EGA after June
        // put a figure on the card no column on screen explains.
        const ega = showEga(data);
        const qualified = shown.filter(a => ega ? a.qualified : a.esa_qualified).length;
        const cardLabel = ega ? "Qualified · EGA" : "ESA Qualified";
        const bars = ega ? data.targets
            : (data.esa_targets || { Internal: 1300000, Outsource: 1560000 });
        cardsRow.innerHTML = [
            makeCard("Total Cases", String(t.cases), plural(t.agents, "agent")),
            makeCard("Total Net Sales", fmtCompact(t.sales)),
            makeCard("Internal", fmtCompact(internal.reduce((s, a) => s + a.acc_ans, 0)),
                `${plural(internal.length, "agent")} · ${plural(internal.reduce((s, a) => s + a.acc_noc, 0), "case")}`,
                branchBreakdown(internal, data)),
            makeCard("Outsource", fmtCompact(outsource.reduce((s, a) => s + a.acc_ans, 0)),
                `${plural(outsource.length, "agent")} · ${plural(outsource.reduce((s, a) => s + a.acc_noc, 0), "case")}`,
                branchBreakdown(outsource, data)),
            makeCard(cardLabel, `${qualified} / ${t.agents}`,
                `RM ${fmtRM(bars.Internal)} internal · RM ${fmtRM(bars.Outsource)} outsource`),
        ].join("");
    }

    /** A case falls back to Residential when SEDA nem type, referral project
     *  type, the package fields and the customer name (a "(FACTORY)" style tag)
     *  are all silent, so the RES/COM split reads thinner here than on the
     *  printed report. Saying so beats letting someone read it as a data loss. */
    function renderCaveat(data) {
        renderPropertyReview(data);
        if (caveatBox) caveatBox.hidden = true;
    }

    /** Cases whose RES/COM placement rests on thin evidence: a company name
     *  with no property tag, or a name tag that disagrees with SEDA. Listed so
     *  someone can check the site rather than have the page guess. */
    function renderPropertyReview(data) {
        const items = data.property_review || [];
        if (!items.length) { propReviewBox.hidden = true; return; }
        propReviewBox.hidden = false;
        propReviewBox.innerHTML =
            `<summary><strong>${items.length} ${items.length === 1 ? "case needs" : "cases need"}
             a property check</strong> — counted as shown, but the site type is not recorded
             or the records disagree. Add a tag such as "(FACTORY)" to the customer name, or
             set the SEDA nem type, to settle it.</summary>
             <div class="sr-prop-review-scroll"><table class="sr-prop-review-table"><thead><tr><th>Invoice</th><th>Customer</th>
             <th>Agent</th><th>Counted as</th><th>Why</th></tr></thead><tbody>${
                items.map(i => `<tr><td>${escapeHtml(i.invoice)}</td><td>${escapeHtml(i.customer)}</td>
                    <td>${escapeHtml(i.agent)}</td><td>${escapeHtml(i.type)}</td>
                    <td>${escapeHtml(i.reason)}</td></tr>`).join("")
             }</tbody></table></div>`;
    }

    // The visible range grows month by month as the calendar moves past June
    // (see app.py:_sales_report_last_month); the EGA campaign split always
    // stays on the fixed split month (June) regardless of how far it extends.
    function lastMonth(data) { return data.last_month || 6; }
    function splitMonth(data) { return data.split_month || 6; }

    /** What the campaign column covers for the period on screen. The window
     *  is fixed at 1 May - 10 June, so a shorter period covers only part of it
     *  and one ending before May covers none. */
    function campaignLabel(data) {
        return data.campaign_label
            || `1/5 – ${data.split_day || 10}/${splitMonth(data)}`;
    }

    /** Whether the May multiplier columns belong on screen at all. The window
     *  opens on 1 May, so a period ending in April has nothing to put in them
     *  and four dashed columns would only take up room. */
    /** Whether the May multiplier columns belong on screen at all.
     *
     *  Two ways they do not. The period can end before the window opens on
     *  1 May, so there is nothing to show. Or it can run into July or beyond,
     *  where no multiplier is applied: it is a first-half device and an EGA
     *  one, so from a July period onwards the EP on screen is plain sales
     *  points and these columns would describe something no longer counted. */
    /** Whether June is split into 1-10 and 11-30.
     *
     *  That split exists only to measure the campaign window. With no
     *  multiplier applied -- any period running into July or beyond -- there is
     *  nothing to measure, so June reads as an ordinary month with one NOC and
     *  one ANS like every other. */
    function splitJune(data) {
        return data.multiplier_in_period !== false;
    }

    function showCampaign(data) {
        return data.campaign_in_period !== false
            && data.multiplier_in_period !== false;
    }

    /** One award column at a time, whichever the period is still deciding.
     *  EGA is settled on EP as at 30 June, so a period reaching July can no
     *  longer move it; ESA is what those later months are still playing for. */
    function showEga(data) {
        return data.show_ega !== undefined
            ? data.show_ega : lastMonth(data) <= splitMonth(data);
    }

    function showEsa(data) {
        return data.show_esa !== undefined
            ? data.show_esa : lastMonth(data) > splitMonth(data);
    }

    /** DOUBLE TICKET column right after ESA (user, 4 Dec 2026). */
    function showDt(data) {
        return showEsa(data) && !!data.show_esa_double;
    }

    /** One early-bird column at a time: October's until the end of October,
     *  November's from 1 November. A payload from before the flag existed
     *  carries neither field and reads as October. */
    function earlyKind(data) {
        return data.show_nov ? "nov" : "oct";
    }

    /** The award each table's target badge names: EGA while its column is up
     *  (it closes in June), then the current early bird, October's and then
     *  November's. */
    function awardOnScreen(data) {
        if (showEga(data)) return { ega: true, name: "EGA", bars: data.targets };
        const nov = earlyKind(data) === "nov";
        return {
            ega: false,
            name: `${nov ? "Nov" : "Oct"} Early Bird`,
            bars: nov
                ? (data.nov_targets || { Internal: 1200000, Outsource: 1460000 })
                : (data.oct_targets || { Internal: 1000000, Outsource: 1360000 }),
        };
    }

    /** Where one agent stands against the early-bird bar on screen. Shared by
     *  the column and the Qualified card so the two can never disagree. */
    function earlyStatus(agent, data) {
        const ek = earlyKind(data);
        const fallback = ek === "nov"
            ? (agent.channel === "Internal" ? 1200000.0 : 1460000.0)
            : (agent.channel === "Internal" ? 1000000.0 : 1360000.0);
        const threshold = agent[ek + "_threshold"] || fallback;
        const ep = agent.esa_ep != null ? agent.esa_ep : agent.ep;
        return {
            ek,
            name: ek === "nov" ? "Nov" : "Oct",
            threshold,
            ep,
            qualified: agent[ek + "_qualified"] != null
                ? agent[ek + "_qualified"] : (ep >= threshold),
            balance: agent[ek + "_balance"] != null
                ? agent[ek + "_balance"] : Math.max(0, threshold - ep),
            status: agent[ek + "_status"],
        };
    }

    function headerFor(data, channel) {
        const lm = lastMonth(data);
        const sm = splitMonth(data);
        // The print carries both channels' bars in one heading, "600K/720K",
        // and the same heading sits over the Internal and Outsource tables. We
        // follow it rather than naming only this block's own bar, so the two
        // read the same side by side.
        const bars = (bag) => `${fmtThreshold((bag || {}).Internal)}/${fmtThreshold((bag || {}).Outsource)}`;
        const egaBar = bars(data.targets);
        const esaBar = bars(data.esa_targets);
        // The early-bird bars come from the payload (the Data page's Oct and Nov
        // rungs); the literals are only for a payload that predates them.
        const earlyNov = earlyKind(data) === "nov";
        const earlyBar = earlyNov
            ? bars(data.nov_targets || { Internal: 1200000, Outsource: 1460000 })
            : bars(data.oct_targets || { Internal: 1000000, Outsource: 1360000 });
        const earlyTh = earlyNov
            ? `<th rowspan="2" title="Balance to qualify for the Nov Early Bird (${earlyBar} EP Point till 30 Nov). Anyone who had already cleared the Oct bar by 31 Oct keeps the month they cleared it (Sept or Oct Qualifier).">NOV EARLY BIRD<br>Balance to Qualify<br>(${earlyBar} EP Point Till 30Nov)</th>`
            : `<th rowspan="2" title="Balance to qualify for the Oct Early Bird (${earlyBar} EP Point till 30 Oct).">OCT EARLY BIRD<br>Balance to Qualify<br>(${earlyBar} EP Point Till 30Oct)</th>`;
        const monthCols = [];
        const subCols = [];
        for (let m = 1; m <= lm; m++) {
            if (m === sm && splitJune(data)) {
                monthCols.push(`<th colspan="3" class="sr-col-jun-header">${MONTH_ABBR[m - 1]}</th>`);
                subCols.push(`<th>NOC</th><th class="sr-col-jun-val">1-${data.split_day || 10} ${MONTH_ABBR[m - 1]}</th>`
                    + `<th class="sr-col-jun-val">${(data.split_day || 10) + 1}-30 ${MONTH_ABBR[m - 1]}</th>`);
            } else {
                monthCols.push(`<th colspan="2"${m === 6 ? ' class="sr-col-jun-header"' : ""}>${MONTH_ABBR[m - 1]}</th>`);
                subCols.push(`<th>NOC</th><th${m === 6 ? ' class="sr-col-jun-val"' : ""}>ANS</th>`);
            }
        }
        return `<thead>
            <tr>
                <th rowspan="2" class="sr-no">NO</th>
                <th rowspan="2" class="sr-name">NAME</th>
                <th rowspan="2">TYPE</th>
                ${monthCols.join("")}
                <th rowspan="2" title="Cash received this report year through the selected month, on invoices from any year, less EPP. Credited to the agent linked to each invoice.">COLLECTED<br>PAYMENT</th>
                <th colspan="2" class="sr-col-total">TOTAL</th>
                <th colspan="2" class="sr-col-acc">ACC</th>
                ${showCampaign(data) ? `<th colspan="4" title="Cases invoiced in the ${escapeHtml(campaignLabel(data))} window, and those sales with the multiplier applied. Every third case adds another half point per ringgit, so 3 cases pay 1.5x the window's sales and 6 pay 2x. The after-1/1/26 pair is empty because nothing available identifies a case's vintage.">MAY MULTIPLIER POINT ${escapeHtml(campaignLabel(data))}</th>` : ""}
                <th rowspan="2" class="sr-col-ep">UP TO DATE<br>EP POINT</th>
                ${earlyTh}
                ${showEga(data) ? `<th rowspan="2" title="Balance to qualify for the EGA Hanoi trip. EGA closes at the end of June, so this is measured on EP as at 30 June and cannot be reached on later sales.">EGA - HANOI<br>Balance to Qualify<br>(${egaBar} EP Point Till 30Jun)</th>` : ""}
                ${showEsa(data) ? `<th rowspan="2" title="Balance to qualify for the ESA Chongqing trip. ESA runs to the end of December, so this is measured on the running EP.">ESA - CHONGQING<br>Balance to Qualify<br>(${esaBar} EP Point Till 31Dec)</th>` : ""}
                ${showDt(data) ? `<th rowspan="2" title="ESA qualifiers only: EP from Oct to Dec, without the Oct x1.5 / Nov x2 multipliers, must reach ${fmtThreshold(data.esa_double_bar)}.">DOUBLE TICKET<br>Balance to Qualify<br>(${fmtThreshold(data.esa_double_bar)} EP Point Oct–Dec)</th>` : ""}
            </tr>
            <tr>
                ${subCols.join("")}
                <th class="sr-col-total">NOC</th><th class="sr-col-total">ANS</th>
                <th class="sr-col-acc">NOC</th><th class="sr-col-acc">ANS</th>
                ${showCampaign(data) ? `<th>CASES</th><th>BEFORE<br>31/12/25</th>
                <th>CASES</th><th>AFTER 1/1/26</th>` : ""}
            </tr>
        </thead>`;
    }

    /** Case lists behind the NOC hovers, indexed so a cell can carry a number
     *  rather than a payload of its own. Rebuilt on every render. */
    const caseLists = [];

    /** Registers one NOC cell's cases and returns the attributes that let the
     *  hover panel find them again. An empty list registers nothing, so the
     *  cell stays inert instead of opening an empty panel. */
    function caseAttrs(cases, label) {
        const all = (cases || []).filter(Boolean);
        if (!all.length) return "";
        caseLists.push({ label, cases: all });
        // No class here: the cell template already carries one, and a second
        // class attribute is dropped by the parser. The selector below keys
        // off the data attribute instead.
        return ` data-cases="${caseLists.length - 1}"`;
    }

    /** Registers an agent's EP point cell: hovering it shows how the EP is
     *  worked out (epTable), and clicking opens the same breakdown as a popup
     *  that stays open and can scroll (user, 29 Oct 2026). */
    function epAttrs(agent) {
        if (!agent || !(agent.ep_lines || []).length) return "";
        caseLists.push({ ep: agent });
        const i = caseLists.length - 1;
        return ` data-cases="${i}" data-ep="${i}"`;
    }

    /** Registers an agent's Collected Payment cell: hovering it lists every
     *  case behind the figure with the cash received on it, like the NOC
     *  hover; clicking opens the full list in a popup that can scroll (user,
     *  1 Dec 2026). `groups` is [{label, type, custs}] -- one per NOC cell, so
     *  the cases are exactly the ones the row counts. */
    function collectedAttrs(agentName, total, groups, collectedCases, year, through) {
        const cases = Array.isArray(collectedCases) ? collectedCases.slice() : [];
        if (!Array.isArray(collectedCases)) {
            groups.forEach(g => (g.custs || []).filter(Boolean).forEach(c =>
                cases.push({ ...c, mo: g.label, ty: g.type, ord: g.ord })));
        }
        if (!cases.length) return "";
        cases.sort((x, y) => (x.ord - y.ord) || String(x.n).localeCompare(String(y.n)));
        caseLists.push({ collected: { agent: agentName, total: Number(total) || 0,
            cases, year, through } });
        const i = caseLists.length - 1;
        return ` data-cases="${i}" data-pop="${i}"`;
    }

    /** The Collected Payment table: one row per invoice and paid month,
     *  the payments received (count, latest paid date), the cash collected
     *  and the share of the invoice that is. `full` is the popup, untrimmed. */
    function collectedTable(c, full) {
        // "c" is the server's own figure for the case, the one the cell sums;
        // the payment list is the fallback for an older payload.
        const paidOf = x => x.c !== undefined ? Number(x.c) || 0
            : (x.p || []).reduce((t, p) => t + (Number(p.a) || 0), 0);
        const latest = x => x.last_paid || (x.p || []).map(p => p.d || "").filter(Boolean).sort().pop() || "";
        const shown = full ? c.cases : c.cases.slice(0, 12);
        const more = c.cases.length - shown.length;
        const rows = shown.map((x, i) => {
            const amt = paidOf(x);
            const n = x.payment_count !== undefined ? Number(x.payment_count) || 0 : (x.p || []).length;
            const pct = x.pc === undefined || x.pc === null ? "—"
                : x.pc.toLocaleString("en-MY", { maximumFractionDigits: 1 }) + "%";
            const samePrevMonth = i > 0 && shown[i - 1].mo === x.mo;
            const sameNextMonth = i + 1 < shown.length && shown[i + 1].mo === x.mo;
            const monthEdges = `${samePrevMonth ? "" : " sr-month-start"}${sameNextMonth ? "" : " sr-month-end"}`;
            return `<tr class="${monthEdges.trim()}"><td>${escapeHtml(x.mo)}</td><td class="sr-tip-cust">${escapeHtml(x.n)}</td>`
                + `<td class="sr-collected-center">${escapeHtml(x.inv || x.ty || "")}</td>`
                + `<td class="numeric sr-collected-center">${n || "—"}</td>`
                + `<td class="sr-collected-center">${escapeHtml(latest(x) || "—")}</td>`
                + (n || amt ? `<td class="numeric sr-collected-center">${fmtRM(amt)}</td>` : `<td class="sr-tip-none sr-collected-center">no payment</td>`)
                + `<td class="numeric sr-collected-center">${pct}</td></tr>`;
        }).join("") + (more
            ? `<tr><td colspan="7" class="sr-tip-none">…and ${plural(more, "more case")} — click for all</td></tr>` : "");
        const sumCases = c.cases.reduce((t, x) => t + paidOf(x), 0);
        const payCount = c.cases.reduce((t, x) => t + (x.payment_count !== undefined
            ? Number(x.payment_count) || 0 : (x.p || []).length), 0);
        // The cell's own figure is summed on the server; a case with no
        // customer name has no row here, so say so rather than not add up.
        const gap = Math.abs(sumCases - c.total) >= 0.01
            ? `<div class="sr-tip-note">Cell shows ${fmtRM(c.total)}; ${fmtRM(c.total - sumCases)} is on cases with no customer name.</div>` : "";
        return `<div class="sr-tip-head sr-collected-total-head"><span class="sr-collected-agent">${escapeHtml(c.agent)} — </span>Collected ${fmtRM(c.total)},
                ${plural(c.cases.length, "case")}</div>
            ${gap}
            <table class="sr-tip-table">
                <thead><tr><th>Month</th><th>Customer</th><th class="sr-collected-center">Invoice / line</th>
                    <th class="sr-collected-center">Payments</th><th class="sr-collected-center">Last paid</th>
                    <th class="sr-collected-center">Collected</th><th class="sr-collected-center">% Payment</th></tr></thead>
                <tbody>${rows}</tbody>
                <tfoot><tr class="sr-tip-total"><td colspan="3">Total (${plural(c.cases.length, "case")})</td>
                    <td class="numeric sr-collected-center">${payCount}</td><td></td>
                    <td class="numeric sr-collected-center">${fmtRM(sumCases)}</td><td></td></tr></tfoot>
            </table>`;
    }

    /** How one case's EP was reached, read off its own figures: the rule is
     *  whichever one the numbers fit, so the panel never claims a rule the
     *  calculation did not use. */
    function epBaseRule(l) {
        // The rule is read off the EP before any multiplier (l.x, the Data
        // page's EP Multipliers: October 2026 is 1.5x).
        const e = l.x ? l.e / l.x : l.e;
        if (l.r === "hand") return "Set by hand";
        if (Math.abs(e - l.s) < 0.05) return "1 point per RM";
        if (Math.abs(e - 0.4 * l.s) < 1) return "40% of sales";
        if (l.s > 40000 && Math.abs(e - (40000 + 0.4 * (l.s - 40000))) < 1)
            return "First RM40,000 at 100%, rest at 40%";
        return l.s ? `${(100 * e / l.s).toFixed(1)}% of sales` : "";
    }

    function epRule(l) {
        return epBaseRule(l) + (l.x ? ` x${l.x}` : "");
    }

    /** "x1.5", or "" for a month with no multiplier. */
    /** EP multiplier boxes in the EP pop-up (admin only): each month from
     *  October holds one, read from and saved to the Data page's EP
     *  Multipliers table as a whole-month window (1st to last day). */
    const EP_BOX_FROM_MONTH = 10;
    let isAdmin = false;
    let epWindows = [];

    async function loadEpWindows() {
        try {
            const res = await fetch(`/api/ep-multipliers?_t=${Date.now()}`, { cache: "no-store" });
            if (res.ok) epWindows = await res.json();
        } catch (err) {
            console.error("EP multipliers load failed:", err);
        }
    }

    function monthBounds(year, month) {
        const last = new Date(year, month, 0).getDate();
        const mm = String(month).padStart(2, "0");
        return [`${year}-${mm}-01`, `${year}-${mm}-${String(last).padStart(2, "0")}`];
    }

    function monthWindowMultiplier(year, month) {
        const [from, to] = monthBounds(year, month);
        const w = epWindows.find(r => String(r.date_from).slice(0, 10) === from
            && String(r.date_to).slice(0, 10) === to);
        return w ? String(Number(w.multiplier)) : "";
    }

    /** Saves one month's box: replaces that month's whole-month window (or
     *  removes it when the box is empty or 1), keeps every other row, then
     *  reloads the report and reopens this pop-up on the new figures. */
    async function saveMonthMultiplier(input) {
        // Enter saves, and the blur that follows fires "change" too.
        if (input.disabled || !input.isConnected) return;
        const year = Number(input.dataset.year);
        const month = Number(input.dataset.month);
        const raw = input.value.trim();
        const val = raw === "" ? null : Number(raw);
        if (val !== null && !(val > 0)) {
            alert("Multiplier must be a positive number, or empty for none.");
            return;
        }
        if (raw === monthWindowMultiplier(year, month)) return;
        const [from, to] = monthBounds(year, month);
        const entries = epWindows
            .filter(r => !(String(r.date_from).slice(0, 10) === from && String(r.date_to).slice(0, 10) === to))
            .map(r => ({ date_from: String(r.date_from).slice(0, 10), date_to: String(r.date_to).slice(0, 10),
                         multiplier: String(r.multiplier), note: r.note || "" }));
        if (val !== null && val !== 1) {
            entries.push({ date_from: from, date_to: to, multiplier: String(val),
                           note: `${MONTH_NAMES[month - 1]} ${year}` });
        }
        input.disabled = true;
        try {
            const res = await fetch("/api/ep-multipliers", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ entries }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || "Save failed");
            await loadEpWindows();
            const agentName = input.closest("#srEpBody") && openEpAgent;
            await loadReport();
            if (agentName) reopenEpPopup(agentName);
        } catch (err) {
            alert(`Could not save the ${MONTH_NAMES[month - 1]} multiplier: ${err.message}`);
            input.disabled = false;
        }
    }

    function monthMultiplier(lines, month) {
        const xs = [...new Set(lines.filter(l => l.m === month && l.x).map(l => l.x))];
        return xs.length ? xs.map(x => `x${x}`).join("/") : "";
    }

    /** The EP point hover: EP month by month, the cases not earning a point
     *  per RM and why, then the May multiplier on top. A late payment upload
     *  earns its EP as usual: that rule is ANP and Monthly Contest only. */
    function epTable(agent, editable) {
        const lines = agent.ep_lines || [];
        // First table: only the cases earning a point per RM, by month. The
        // rest are in the Commercial table below.
        const perRM = lines.filter(l => epBaseRule(l) === "1 point per RM");
        const byMonth = new Map();
        perRM.forEach(l => {
            const m = byMonth.get(l.m) || { n: 0, s: 0, e: 0 };
            m.n += 1; m.s += l.s; m.e += l.e;
            byMonth.set(l.m, m);
        });
        // The pop-up, for an admin, carries a multiplier box on every month
        // from October (user, 4 Dec 2026), so a month with no cases yet
        // (December) is listed too and can be set before it fills.
        const year = Number(state.data && state.data.year) || new Date().getFullYear();
        if (editable) {
            for (let k = EP_BOX_FROM_MONTH; k <= lastMonth(state.data); k++) {
                if (!byMonth.has(k)) byMonth.set(k, { n: 0, s: 0, e: 0 });
            }
        }
        const monthRows = [...byMonth.keys()].sort((a, b) => a - b).map(k => {
            const m = byMonth.get(k);
            const x = monthMultiplier(perRM, k);
            const box = editable && k >= EP_BOX_FROM_MONTH
                ? ` <input type="number" class="sr-mult-box" min="0" step="0.1" placeholder="x"`
                    + ` data-year="${year}" data-month="${k}" value="${escapeHtml(monthWindowMultiplier(year, k))}"`
                    + ` title="EP multiplier for every case first paid in ${MONTH_NAMES[k - 1]} ${year}, all agents. Empty = none. Enter to save.">`
                : (x ? ` <strong class="sr-tip-mult">${x}</strong>` : "");
            return `<tr><td>${MONTH_ABBR[k - 1]}${box}</td><td class="numeric">${m.n}</td>`
                + `<td class="numeric">${fmtRM(m.s)}</td><td class="numeric">${fmtRM(m.e)}</td></tr>`;
        }).join("");
        // Cases not earning a point per RM: commercial jobs, and any other
        // case on its own rule.
        const commercial = lines.filter(l => epBaseRule(l) !== "1 point per RM");
        const group = (title, list) => {
            if (!list.length) return "";
            const shown = list.slice(0, 8);
            const rows = shown.map(l =>
                `<tr><td>${MONTH_ABBR[l.m - 1]}</td><td class="sr-tip-cust">${escapeHtml(l.n)}</td>`
                + `<td>${escapeHtml(l.k)}</td><td class="numeric">${fmtRM(l.s)}</td>`
                + `<td class="sr-tip-basis">${escapeHtml(epRule(l))}</td><td class="numeric">${fmtRM(l.e)}</td></tr>`).join("")
                + (list.length > shown.length
                    ? `<tr><td colspan="6" class="sr-tip-none">…and ${plural(list.length - shown.length, "more case")}</td></tr>` : "");
            // Every case in the group, the trimmed ones too.
            const total = `<tfoot><tr class="sr-tip-total"><td colspan="3">Total (${plural(list.length, "case")})</td>`
                + `<td class="numeric">${fmtRM(list.reduce((t, l) => t + l.s, 0))}</td><td></td>`
                + `<td class="numeric">${fmtRM(list.reduce((t, l) => t + l.e, 0))}</td></tr></tfoot>`;
            return `<div class="sr-tip-head" style="margin-top:10px">${title}</div>
            <table class="sr-tip-table">
                <thead><tr><th>Month</th><th>Customer</th><th>Line</th><th>ANS</th><th>Rule</th><th>EP</th></tr></thead>
                <tbody>${rows}</tbody>${total}
            </table>`;
        };
        const bonus = Number(agent.campaign_bonus) || 0;
        const tier = Number(agent.bonus_tier) || 0;
        const bonusRow = bonus
            ? `<tr><td colspan="3">May multiplier: ${tier.toFixed(1)}x on ${fmtRM(agent.campaign_ans)} campaign sales</td>`
                + `<td class="numeric">+ ${fmtRM(bonus)}</td></tr>` : "";
        // The EP multiplier's extra points, already in the totals above:
        // one line per month that has one (October 2026: x1.5).
        const multMonths = [...new Set(lines.filter(l => l.x).map(l => l.m))].sort((a, b) => a - b);
        const multRows = multMonths.map(m => {
            const ls = lines.filter(l => l.m === m && l.x);
            const extra = ls.reduce((t, l) => t + (l.e - l.e / l.x), 0);
            return `<tr><td colspan="3">${MONTH_ABBR[m - 1]} multiplier ${monthMultiplier(ls, m)} on ${plural(ls.length, "case")}`
                + ` <span class="sr-tip-none">(included above)</span></td>`
                + `<td class="numeric">+ ${fmtRM(extra)}</td></tr>`;
        }).join("");
        return `<div class="sr-tip-head">${escapeHtml(agent.agent)} — EP point ${fmtRM(agent.ep)}</div>
            <div class="sr-tip-head" style="margin-top:6px">1 point per RM</div>
            <div class="sr-tip-note">EP is earned on ANS: 100% paid = Commission Price (no EPP); below 100% = invoice total.</div>
            <table class="sr-tip-table sr-ep-cse">
                <thead><tr><th>Month</th><th>Cases</th><th>ANS</th><th>EP</th></tr></thead>
                <tbody>${monthRows}</tbody>
                <tfoot><tr class="sr-tip-total"><td>Total</td>
                    <td class="numeric">${perRM.length}</td>
                    <td class="numeric">${fmtRM(perRM.reduce((t, l) => t + l.s, 0))}</td>
                    <td class="numeric">${fmtRM(perRM.reduce((t, l) => t + l.e, 0))}</td></tr></tfoot>
            </table>
            ${group("Commercial", commercial)}
            <table class="sr-tip-table sr-ep-cse" style="margin-top:10px">
                <thead><tr><th></th><th>Cases</th><th>ANS</th><th>EP</th></tr></thead>
                <tbody>
                    <tr class="sr-tip-total"><td>Grand total</td>
                        <td class="numeric">${lines.length}</td>
                        <td class="numeric">${fmtRM(lines.reduce((t, l) => t + l.s, 0))}</td>
                        <td class="numeric">${fmtRM(agent.base_ep)}</td></tr>
                    ${multRows}
                    ${bonusRow}
                    <tr class="sr-tip-total"><td colspan="3">EP point</td><td class="numeric">${fmtRM(agent.ep)}</td></tr>
                </tbody>
            </table>`;
    }

    /** Registers an ESA qualifier's DOUBLE TICKET cell for its calculation
     *  hover (user, 4 Dec 2026). Non-qualifiers keep the plain title. */
    function dtAttrs(agent, data) {
        if (!agent || !agent.esa_qualified) return "";
        const span = data.esa_double_months || [10, 12];
        caseLists.push({ dt: agent, from: span[0], to: span[1] });
        return ` data-cases="${caseLists.length - 1}"`;
    }

    /** The DOUBLE TICKET hover: each month's EP with its multiplier taken
     *  back out, added up against the bar. */
    function dtTable(entry) {
        const agent = entry.dt;
        const lines = (agent.ep_lines || []).filter(l => l.m >= entry.from && l.m <= entry.to);
        const rows = [];
        const sum = { n: 0, s: 0, p: 0 };
        for (let m = entry.from; m <= entry.to; m++) {
            const ls = lines.filter(l => l.m === m);
            const s = ls.reduce((t, l) => t + (Number(l.s) || 0), 0);
            const p = ls.reduce((t, l) => t + (Number(l.e) || 0) / (Number(l.x) || 1), 0);
            sum.n += ls.length; sum.s += s; sum.p += p;
            // EP and Multiplier columns dropped (user, 4 Dec 2026).
            rows.push(`<tr><td>${MONTH_ABBR[m - 1]}</td><td class="numeric">${ls.length}</td>`
                + `<td class="numeric">${fmtRM(s)}</td><td class="numeric">${fmtRM(p)}</td></tr>`);
        }
        const bar = Number(agent.esa_dt_bar) || 0;
        const result = agent.esa_double
            ? `<tr class="sr-tip-total"><td colspan="3">Reached: ${escapeHtml(agent.esa_dt_status || "Double Ticket")}</td><td class="numeric">✓</td></tr>`
            : `<tr class="sr-tip-total"><td colspan="3">Balance to Qualify (${fmtRM(bar)} − ${fmtRM(sum.p)})</td>`
                + `<td class="numeric">${fmtRM(Math.max(0, bar - sum.p))}</td></tr>`;
        return `<div class="sr-tip-head">${escapeHtml(agent.agent)} — Double Ticket</div>
            <div class="sr-tip-note">${escapeHtml(agent.esa_status || "ESA Qualifier")}: EP from
                ${MONTH_ABBR[entry.from - 1]} to ${MONTH_ABBR[entry.to - 1]}, with the month's multiplier taken out, must reach ${fmtRM(bar)}.</div>
            <table class="sr-tip-table sr-ep-cse">
                <thead><tr><th>Month</th><th>Cases</th><th>ANS</th><th>EP</th></tr></thead>
                <tbody>${rows.join("")}</tbody>
                <tfoot>
                    <tr class="sr-tip-total"><td>Total</td><td class="numeric">${sum.n}</td>
                        <td class="numeric">${fmtRM(sum.s)}</td><td class="numeric">${fmtRM(sum.p)}</td></tr>
                    ${result}
                </tfoot>
            </table>`;
    }

    /** The hover on a nude-shaded cell (user, 30 Oct 2026). */
    const PAID_TITLE = "All invoices full payment";

    /** True when a month cell has cases and every one of them is fully paid
     *  -- that cell is shaded #F7C7AC (user, 28 Oct 2026). */
    function allFullyPaid(cases) {
        const all = (cases || []).filter(Boolean);
        return all.length > 0 && all.every(c => c.f);
    }

    /** A case's first payment -- the one that places it in a month: the
     *  earliest by payment date, a real amount before a RM0 one. */
    function firstPayment(pays) {
        const list = (pays || []).slice().sort((x, y) =>
            ((y.a > 0) - (x.a > 0)) || String(x.d || "").localeCompare(String(y.d || ""))
            || String(x.m || "").localeCompare(String(y.m || "")));
        return list[0] || null;
    }

    /** The hover panel itself: one row per case in the cell -- its first
     *  payment (amount, paid date, created date) and the price it counts at:
     *  Commission price (the Original Price) once fully paid, Sales price until then (user, 28 Oct
     *  2026, revised the same day). A browser tooltip cannot draw a table and wraps long text into
     *  an unreadable block, so this is a panel of our own. */
    function caseTable(entry) {
        const rows = [];
        // The panel cannot be scrolled -- it ignores the mouse so it never
        // swallows a hover -- so a long month is trimmed rather than running
        // off the bottom where nobody can reach it.
        const shown = entry.cases.slice(0, 12);
        const more = entry.cases.length - shown.length;
        shown.forEach(c => {
            const name = `<td class="sr-tip-cust">${escapeHtml(c.n)}</td>`;
            // Share of the invoice total paid to date.
            const pct = `<td class="numeric">${c.pc === undefined ? "—"
                : c.pc.toLocaleString("en-MY", { maximumFractionDigits: 1 }) + "%"}</td>`;
            // Figure and label in cells of their own, so the figures and the
            // total line up while the label still sits beside each figure.
            const price = c.v === undefined ? `<td class="sr-tip-none">—</td><td></td>`
                : `<td class="numeric">${fmtRM(c.v)}</td><td class="sr-tip-basis">${c.f ? "Commission price" : "Sales price"}</td>`;
            const p = firstPayment(c.p);
            if (!p) {
                rows.push(`<tr>${name}${pct}<td colspan="3" class="sr-tip-none">`
                    + `no payment recorded in this period</td>${price}</tr>`);
                return;
            }
            rows.push(`<tr>${name}${pct}`
                + `<td class="numeric">${fmtRM(p.a)}</td>`
                + `<td>${escapeHtml(p.d || "—")}</td>`
                + `<td>${escapeHtml(p.m || "—")}</td>${price}</tr>`);
        });
        if (more) {
            rows.push(`<tr><td colspan="7" class="sr-tip-none">`
                + `…and ${plural(more, "more case")}</td></tr>`);
        }
        // Every case in the cell, the trimmed ones too, so it reads as the ANS.
        const priced = entry.cases.filter(c => c.v !== undefined);
        const total = priced.length
            ? `<tfoot><tr class="sr-tip-total"><td colspan="5">Total</td>`
                + `<td class="numeric">${fmtRM(priced.reduce((s, c) => s + c.v, 0))}</td><td></td></tr></tfoot>`
            : "";
        // Says what the nude shading on the cell means (user, 30 Oct 2026).
        const allPaid = allFullyPaid(entry.cases)
            ? `<div class="sr-tip-note"><span class="sr-tip-paid-swatch"></span>All invoices full payment</div>` : "";
        return `<div class="sr-tip-head">${escapeHtml(entry.label)} —
                ${plural(entry.cases.length, "case")}</div>${allPaid}
            <table class="sr-tip-table">
                <thead><tr><th>Customer</th><th>% Payment</th><th>1st payment</th>
                    <th>Paid</th><th>Created</th><th colspan="2">Price</th></tr></thead>
                <tbody>${rows.join("")}</tbody>${total}
            </table>`;
    }

    /** Shows the panel beside the cell, flipped left or up when it would run
     *  off the screen. The table is wide, so the naive "always below right"
     *  placement puts the December columns' panels out of view. */
    function showCaseTip(cell) {
        const entry = caseLists[Number(cell.dataset.cases)];
        if (!entry) return;
        const tip = document.getElementById("srCaseTip");
        tip.innerHTML = entry.ep ? epTable(entry.ep)
            : entry.dt ? dtTable(entry)
            : entry.collected ? collectedTable(entry.collected, false) : caseTable(entry);
        tip.hidden = false;
        // Measured against documentElement rather than window.innerWidth: the
        // latter reads 0 in an embedded preview, which sent the clamp the wrong
        // way and pushed wide panels off the right edge. offsetWidth forces the
        // layout, so the size is the one this content actually takes.
        const box = cell.getBoundingClientRect();
        const w = tip.offsetWidth;
        const h = tip.offsetHeight;
        // A hidden or embedded frame can report a zero-sized viewport. Clamping
        // against that would throw the panel off screen, so fall back to
        // placing it at the cell and leave the clamping to a real layout.
        const vw = document.documentElement.clientWidth || 0;
        const vh = document.documentElement.clientHeight || 0;
        const pad = 8;
        let left = box.left;
        if (vw && left + w > vw - pad) left = vw - w - pad;
        if (left < pad) left = pad;
        let top = box.bottom + 6;
        if (vh && top + h > vh - pad) top = box.top - h - 6;
        if (top < pad) top = pad;
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(top)}px`;
    }

    function showEpPopup(cell) {
        const entry = caseLists[Number(cell.dataset.ep ?? cell.dataset.pop)];
        if (!entry || !(entry.ep || entry.collected)) return;
        openEpEntry(entry);
    }

    let openEpAgent = null;
    let openCollectedCase = null;

    function openEpEntry(entry) {
        hideCaseTip();
        openEpAgent = entry.ep ? entry.ep.agent : null;
        openCollectedCase = entry.collected || null;
        document.getElementById("srEpTitle").textContent = entry.ep
            ? "How the EP point is worked out" : "Collected payment by case";
        document.getElementById("srCollectedPdf").hidden = !entry.collected;
        document.getElementById("srEpBody").innerHTML = entry.ep
            ? epTable(entry.ep, isAdmin) + (isAdmin
                ? `<div class="sr-tip-note" style="margin-top:8px">Multiplier boxes apply to every agent's cases first paid in that month. Type a number and press Enter; leave empty for none.</div>` : "")
            : collectedTable(entry.collected, true);
        document.getElementById("srEpModal").style.display = "flex";
    }

    async function downloadCollectedPdf(btn) {
        if (!openCollectedCase || (btn && btn.disabled)) return;
        const c = openCollectedCase;
        const label = btn ? btn.innerHTML : "";
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="icon">⏳</span><span class="btn-label"> Building PDF…</span>';
        }
        try {
            const params = new URLSearchParams({
                agent: c.agent,
                year: String(c.year || state.year),
                month: String(c.through || lastMonth(state.data)),
            });
            const res = await fetch(`/api/sales-report/collected-pdf?${params}`);
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                alert(body.message || body.error || "Failed to build the PDF.");
                return;
            }
            const blob = await res.blob();
            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement("a");
            const safeAgent = c.agent.replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "");
            link.href = objectUrl;
            link.download = `collected_payment_${safeAgent}_${c.year || state.year}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(objectUrl);
        } catch (err) {
            console.error("Failed to download Collected Payment PDF:", err);
            alert("Failed to download the PDF: " + err.message);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = label;
            }
        }
    }

    /** After a multiplier save, the report is rebuilt: open the same agent's
     *  EP pop-up again on the new figures. */
    function reopenEpPopup(agentName) {
        const entry = caseLists.find(e => e.ep && e.ep.agent === agentName);
        if (entry) openEpEntry(entry);
    }

    function hideEpPopup() {
        const modal = document.getElementById("srEpModal");
        if (modal) modal.style.display = "none";
    }

    function hideCaseTip() {
        const tip = document.getElementById("srCaseTip");
        if (tip) tip.hidden = true;
    }

    /** Clicking any line of an agent highlights all of that agent's lines
     *  (RES and COM) in that table; clicking the same agent again clears it
     *  (user, 7 Dec 2026). The merged NO / NAME cells sit in the first line
     *  only, so the lines are matched by their shared data-agent-row. */
    function highlightAgentRows(tr) {
        const table = tr && tr.closest("table");
        const was = tr && tr.classList.contains("sr-row-picked");
        document.querySelectorAll(".sr-table tr.sr-row-picked")
            .forEach(r => r.classList.remove("sr-row-picked"));
        if (!tr || was) return;
        const key = tr.dataset.agentRow;
        table.querySelectorAll("tr[data-agent-row]").forEach(r => {
            if (r.dataset.agentRow === key) r.classList.add("sr-row-picked");
        });
    }

    function agentRows(agent, no, data) {
        const lm = lastMonth(data);
        const sm = splitMonth(data);
        const types = agent.types.length ? agent.types : [{
            type: "RES", months: [], jun_early: 0, jun_late: 0, total_noc: 0, total_ans: 0,
        }];
        // Per-agent figures (NO, NAME, ACC, EP, Collected, the award columns)
        // are one merged cell down the agent's RES and COM lines: the first
        // line carries it with a rowspan and the later lines leave it out.
        const span = ` rowspan="${types.length}"`;
        return types.map((t, i) => {
            const first = i === 0;
            // A Fast Track agent's name is shaded blue (user, 30 Oct 2026).
            const fastTrack = ((data.fast_track || {}).agents || []).some(f => f.agent === agent.agent);
            const cells = first ? [
                `<td class="sr-no"${span}>${no}</td>`,
                fastTrack
                    ? `<td class="sr-name sr-fast-track"${span} title="Fast Track">${escapeHtml(agent.agent)}</td>`
                    : `<td class="sr-name"${span}>${escapeHtml(agent.agent)}</td>`,
            ] : [];
            cells.push(`<td class="sr-type">${escapeHtml(t.type)}</td>`);
            for (let m = 1; m <= lm; m++) {
                const cell = t.months[m - 1] || { noc: 0, ans: 0 };
                const paid = allFullyPaid(cell.custs) ? " sr-all-paid" : "";
                // The NOC cell's case panel says it too; the ANS cell has no
                // panel of its own, so it carries a plain hover.
                const paidTitle = paid ? ` title="${PAID_TITLE}"` : "";
                if (m === sm && splitJune(data)) {
                    cells.push(`<td class="numeric${paid}"${caseAttrs(cell.custs, MONTH_ABBR[m - 1])}>${cell.noc}</td>`,
                        `<td class="numeric sr-col-jun-val${paid}"${paidTitle}>${fmtRM(t.jun_early)}</td>`,
                        `<td class="numeric sr-col-jun-val${paid}"${paidTitle}>${fmtRM(t.jun_late)}</td>`);
                } else {
                    cells.push(`<td class="numeric${paid}"${caseAttrs(cell.custs, MONTH_ABBR[m - 1])}>${cell.noc}</td>`,
                        `<td class="numeric${m === 6 ? " sr-col-jun-val" : ""}${paid}"${paidTitle}>${fmtRM(cell.ans)}</td>`);
                }
            }
            const tier = Number(agent.bonus_tier) || 0;
            // The campaign opens on 1 May. A period that stops before then
            // earns no bonus at all, so both cells say so rather than printing
            // a case count beside a zero and letting it read as an earning.
            const noCampaign = data.campaign_in_period === false;
            // The print carries one figure here, the window's sales with the
            // multiplier already in them, which is what feeds EP. The raw
            // window sales are still on the row, in the May and 1-10 June
            // month columns, so nothing is lost by showing the multiplied one.
            const campaignPaid = (Number(agent.campaign_ans) || 0)
                + (Number(agent.campaign_bonus) || 0);
            const campaignTitle = noCampaign
                ? "The period on screen ends before the campaign opens on 1 May."
                : (tier
                    ? `${fmtRM(agent.campaign_ans)} of window sales, ${agent.campaign_cases} cases`
                      + ` giving a ${tier.toFixed(1)}x multiplier worth ${fmtRM(agent.campaign_bonus)}`
                    : `${fmtRM(agent.campaign_ans)} of window sales; under three cases, so no multiplier`);
            // Blank unless a multiplier is actually earned. Under three cases
            // there is nothing to multiply, and the window's own sales are
            // already on the row in the May and 1-10 June columns, so printing
            // them again here would read as an award that was not made. The
            // printed report leaves the cell at zero for the same reason.
            // The print splits these cases into two vintages and appears to pay
            // the newer one double. Nothing in the data identifies a case's
            // vintage -- it is not the customer's history, since every campaign
            // case here is a first-time customer -- so all of them sit on the
            // older side and this pair stays empty rather than guessing.
            const vintageTitle = "Not derivable yet: no field identifies a case's vintage, "
                + "so every campaign case is counted on the before-31/12/25 side.";
            const afterCell = `<span class="sr-muted">—</span>`;
            const campaignCell = (noCampaign || !tier)
                ? `<span class="sr-muted">—</span>`
                : fmtRM(campaignPaid);
            // Sales are counted when invoiced, so the share actually paid is
            // worth showing rather than making a reader divide two columns.
            const collected = Number(agent.collected) || 0;
            const collectedCell = collected
                ? fmtRM(collected)
                : `<span class="sr-muted">—</span>`;
            const collectedTitle = `Cash received in ${data.year} through ${MONTH_ABBR[lm - 1]}, regardless of invoice date, less EPP; credited to invoice agent.`;
            // Collected sits between the months and TOTAL, one merged cell per agent.
            if (first) {
                // Every NOC cell on the agent's lines, the cases the figure sums.
                const groups = [];
                types.forEach(tt => {
                    for (let m = 1; m <= lm; m++) {
                        const c = tt.months[m - 1];
                        if (c) groups.push({ label: MONTH_ABBR[m - 1], type: tt.type, ord: m, custs: c.custs });
                    }
                });
                const pop = collectedAttrs(agent.agent, collected, groups,
                    agent.collected_cases, data.year, lm);
                cells.push(`<td class="numeric"${span}${pop}${pop ? "" : ` title="${escapeHtml(collectedTitle)}"`}>${collectedCell}</td>`);
            }
            cells.push(`<td class="numeric sr-col-total">${t.total_noc}</td>`,
                `<td class="numeric sr-col-total">${fmtRM(t.total_ans)}</td>`);
            // ACC adds RES and COM together, so it is one merged cell down the
            // agent's lines: carried by the first line and spanning the rest.
            if (first) {
                cells.push(`<td class="numeric sr-col-acc"${span}>${agent.acc_noc}</td>`,
                    `<td class="numeric sr-strong sr-col-acc"${span}>${fmtRM(agent.acc_ans)}</td>`);
            }
            if (showCampaign(data)) {
                cells.push(
                    `<td class="numeric"${first ? caseAttrs(agent.campaign_custs, "Campaign window") : ""} title="${escapeHtml(campaignTitle)}">${first ? agent.campaign_cases : ""}</td>`,
                    `<td class="numeric" title="${escapeHtml(campaignTitle)}">${first ? campaignCell : ""}</td>`,
                    `<td class="numeric" title="${escapeHtml(vintageTitle)}">${first ? afterCell : ""}</td>`,
                    `<td class="numeric" title="${escapeHtml(vintageTitle)}">${first ? afterCell : ""}</td>`);
            }
            if (first) {
                cells.push(
                    `<td class="numeric sr-strong sr-col-ep"${span}${epAttrs(agent)}>${fmtRM(agent.ep)}</td>`);
                // Early Bird Balance to Qualify: October's bar until the end of
                // October, November's from 1 November (earlyKind decides).
                const early = earlyStatus(agent, data);
                const earlyTitle = `EP to date ${fmtRM(early.ep)} against ${fmtThreshold(early.threshold)} for ${early.name} Early Bird`;
                if (early.qualified) {
                    cells.push(`<td class="sr-qualified"${span} title="${escapeHtml(earlyTitle)}">${escapeHtml(early.status || "Qualifier")}</td>`);
                } else {
                    cells.push(`<td class="numeric sr-short"${span} title="${escapeHtml(earlyTitle)}">${fmtRM(early.balance)}</td>`);
                }
                // Each award cell says one of two things: the label when the
                // bar is cleared, or how much EP is still missing. Same shape
                // the printed report uses.
                if (showEga(data)) {
                    const egaTitle = `EP as at 30 June ${fmtRM(agent.ep_jun)} against ${fmtRM(agent.ega_threshold)}`;
                    if (agent.ega_double) {
                        // Deliberately spelled out: the printed report shows
                        // this label on one agent only, whose figures satisfy
                        // both "twice the EGA bar" and "won EGA and ESA", so
                        // the print cannot tell the two readings apart. We take
                        // the first, and say so rather than leaving a reader to
                        // count one agent's win twice.
                        const doubleTitle = `${egaTitle} — at least twice the bar, so two trip tickets.`
                            + ` This is about EGA alone; whether they also won ESA is a separate question.`;
                        cells.push(`<td class="sr-qualified"${span} title="${escapeHtml(doubleTitle)}">DOUBLE TICKET</td>`);
                    } else if (agent.qualified) {
                        cells.push(`<td class="sr-qualified"${span} title="${escapeHtml(egaTitle)}">${escapeHtml(agent.status || "Qualifier")}</td>`);
                    } else {
                        cells.push(`<td class="numeric sr-short"${span} title="${escapeHtml(egaTitle)}">${fmtRM(agent.balance)}</td>`);
                    }
                }
                if (showEsa(data)) {
                    // ESA is judged on plain sales points. The May multiplier is
                    // an EGA device and never counts toward it, whatever the
                    // period.
                    const esaEp = agent.esa_ep != null ? agent.esa_ep : agent.ep;
                    const esaTitle = `EP to date ${fmtRM(esaEp)} against `
                        + `${fmtRM(agent.esa_threshold)}, excluding the May multiplier`;
                    if (agent.esa_qualified) {
                        cells.push(`<td class="sr-qualified"${span} title="${escapeHtml(esaTitle)}">${escapeHtml(agent.esa_status || "Qualifier")}</td>`);
                    } else {
                        cells.push(`<td class="numeric sr-short"${span} title="${escapeHtml(esaTitle)}">${fmtRM(agent.esa_balance)}</td>`);
                    }
                }
                if (showDt(data)) {
                    // ESA qualifiers get the calculation hover (dtTable).
                    const dtHover = dtAttrs(agent, data);
                    if (agent.esa_double) {
                        cells.push(`<td class="sr-qualified"${span}${dtHover}>${escapeHtml(agent.esa_dt_status || "Double Ticket")}</td>`);
                    } else if (agent.esa_qualified) {
                        cells.push(`<td class="numeric sr-short"${span}${dtHover}>${fmtRM(agent.esa_dt_balance)}</td>`);
                    } else {
                        cells.push(`<td class="sr-muted"${span} style="text-align:center" title="Not an ESA qualifier, so not eligible for the Double Ticket">-</td>`);
                    }
                }
            }
            return `<tr data-agent-row="${escapeHtml(agent.agent)}">${cells.join("")}</tr>`;
        }).join("");
    }

    /** The SUBTOTAL line under one table; with a label and class it is also
     *  the section's Internal + Outsource total under the last table. */
    function subtotalRow(members, data, label = "SUBTOTAL", extraClass = "") {
        const lm = lastMonth(data);
        const sm = splitMonth(data);
        const cells = ['<td class="sr-no"></td>', `<td class="sr-name">${escapeHtml(label)}</td>`, "<td></td>"];
        const monthAns = m => members.reduce((sum, a) =>
            sum + a.types.reduce((s, t) => s + ((t.months[m] || {}).ans || 0), 0), 0);
        const monthNoc = m => members.reduce((sum, a) =>
            sum + a.types.reduce((s, t) => s + ((t.months[m] || {}).noc || 0), 0), 0);
        const sum = fn => members.reduce((s, a) => s + fn(a), 0);
        for (let m = 1; m <= lm; m++) {
            if (m === sm && splitJune(data)) {
                cells.push(`<td class="numeric">${monthNoc(m - 1)}</td>`,
                    `<td class="numeric sr-col-jun-val">${fmtRM(sum(a => a.types.reduce((s, t) => s + t.jun_early, 0)))}</td>`,
                    `<td class="numeric sr-col-jun-val">${fmtRM(sum(a => a.types.reduce((s, t) => s + t.jun_late, 0)))}</td>`);
            } else {
                cells.push(`<td class="numeric">${monthNoc(m - 1)}</td>`,
                    `<td class="numeric${m === 6 ? " sr-col-jun-val" : ""}">${fmtRM(monthAns(m - 1))}</td>`);
            }
        }
        cells.push(`<td class="numeric">${fmtRM(sum(a => a.collected || 0))}</td>`,
            `<td class="numeric sr-col-total">${sum(a => a.acc_noc)}</td>`,
            `<td class="numeric sr-col-total">${fmtRM(sum(a => a.acc_ans))}</td>`,
            `<td class="numeric sr-col-acc">${sum(a => a.acc_noc)}</td>`,
            `<td class="numeric sr-strong sr-col-acc">${fmtRM(sum(a => a.acc_ans))}</td>`);
        if (showCampaign(data)) {
            cells.push(`<td class="numeric">${sum(a => a.campaign_cases)}</td>`,
                `<td class="numeric">${fmtRM(sum(a => (Number(a.bonus_tier) || 0)
                    ? (a.campaign_ans || 0) + (a.campaign_bonus || 0) : 0))}</td>`,
                `<td class="numeric sr-muted">—</td>`,
                `<td class="numeric sr-muted">—</td>`);
        }
        // EP, the early-bird column, then one blank per award column the header carries.
        cells.push(`<td class="sr-col-ep"></td>`, `<td></td>`);
        if (showEga(data)) cells.push("<td></td>");
        if (showEsa(data)) cells.push("<td></td>");
        if (showDt(data)) cells.push("<td></td>");
        return `<tr class="sr-subtotal${extraClass ? " " + extraClass : ""}">${cells.join("")}</tr>`;
    }

    /** One table. `sectionTotal`, when given, is every agent in the section,
     *  added up under this table's own SUBTOTAL as the Internal + Outsource line. */
    function renderBlock(title, members, data, sectionTotal) {
        if (!members.length) return "";
        const award = awardOnScreen(data);
        const target = award.bars[members[0].channel];
        let body = "";
        members.forEach((a, i) => { body += agentRows(a, i + 1, data); });
        body += subtotalRow(members, data);
        if (sectionTotal) {
            body += subtotalRow(sectionTotal, data, "TOTAL (INTERNAL + OUTSOURCE)", "sr-grandtotal");
        }
        return `<div class="card table-card sr-block">
            <div class="card-header">
                <h3>${escapeHtml(title)}</h3>
                <span class="row-count-badge">${plural(members.length, "agent")} ·
                    ${escapeHtml(award.name)} target RM ${fmtRM(target)} EP</span>
            </div>
            <div class="table-container" tabindex="0" aria-label="${escapeHtml(title)} table; use the left and right arrow keys to scroll">
                <table class="dashboard-table sr-table">
                    ${headerFor(data, members[0].channel)}
                    <tbody>${body}</tbody>
                </table>
            </div>
        </div>`;
    }

    // Fast Track (user, 30 Oct 2026): a few agents restart on 1 October with
    // their ACC reset, an ESA target of RM 400k EP over October-December, and
    // their RM 200 restart fee refunded at RM 200k EP. A table of its own; the
    // main report above is unchanged. Follows the agent search box.
    /** The EP hover for a Fast Track row: the main table's case list for the
     *  agent, kept to the Fast Track months, with its totals from those cases
     *  alone. Null when nothing falls in the window, so the cell stays inert. */
    function fastTrackEpAgent(a, data) {
        const main = (data.agents || []).find(x => x.agent === a.agent);
        const months = new Set(data.fast_track.months || []);
        // No multiplier on Fast Track (user, 4 Dec 2026): each case's EP with
        // the Oct x1.5 / Nov x2 divided back out, so no multiplier rows show.
        const lines = ((main || {}).ep_lines || []).filter(l => months.has(l.m))
            .map(l => { const { x, ...rest } = l; return { ...rest, e: (Number(l.e) || 0) / (Number(x) || 1) }; });
        if (!lines.length) return null;
        return { ...main, ep_lines: lines, ep: a.ep, base_ep: a.ep,
                 campaign_bonus: 0, bonus_tier: 0 };
    }

    function renderFastTrack(data) {
        const ft = data.fast_track;
        if (!ft || !(ft.months || []).length) return "";
        const q = normalizeName(state.search || "");
        const rows = (ft.agents || []).filter(a => !q || normalizeName(a.agent).includes(q));
        if (!rows.length) return "";
        const mon = m => ["", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][m];
        // Laid out as the main table: NO, NAME, TYPE, the months, COLLECTED
        // PAYMENT, TOTAL, ACC, EP, then the two award columns (user, 30 Oct 2026).
        const head = `<thead>
            <tr>
                <th rowspan="2" class="sr-no">NO</th><th rowspan="2" class="sr-name">NAME</th>
                <th rowspan="2">TYPE</th>
                ${ft.months.map(m => `<th colspan="2">${mon(m)}</th>`).join("")}
                <th rowspan="2" title="Cash received against this agent's invoices from 1 Oct, less EPP.">COLLECTED<br>PAYMENT</th>
                <th colspan="2" class="sr-col-total">TOTAL</th>
                <th colspan="2" class="sr-col-acc">ACC<br>(from 1 Oct)</th>
                <th rowspan="2" class="sr-col-ep">UP TO DATE<br>EP POINT<br>(from 1 Oct)</th>
                <th rowspan="2">ESA - CHONGQING<br>Balance to Qualify<br>(400k EP Point Till 31Dec)</th>
                <th rowspan="2">REFUND RM ${fmtRM(ft.refund_rm)}<br>(at ${fmtThreshold(ft.refund_at)} EP Point)</th>
            </tr>
            <tr>
                ${ft.months.map(() => "<th>NOC</th><th>ANS</th>").join("")}
                <th class="sr-col-total">NOC</th><th class="sr-col-total">ANS</th>
                <th class="sr-col-acc">NOC</th><th class="sr-col-acc">ANS</th>
            </tr>
        </thead>`;
        // One line per RES / COM; the per-agent cells are merged down them.
        const body = rows.map((a, i) => {
            const types = a.types || [];
            const span = ` rowspan="${types.length}"`;
            const fromOct = `Measured on EP from 1 Oct: ${fmtRM(a.ep)}`;
            return types.map((t, k) => {
                const first = k === 0;
                const cells = first ? [`<td class="sr-no"${span}>${i + 1}</td>`,
                    `<td class="sr-name"${span}>${escapeHtml(a.agent)}</td>`] : [];
                cells.push(`<td class="sr-type">${escapeHtml(t.type)}</td>`);
                t.months.forEach((x, j) => {
                    const paid = allFullyPaid(x.custs) ? " sr-all-paid" : "";
                    cells.push(`<td class="numeric${paid}"${caseAttrs(x.custs, mon(ft.months[j]))}>${x.noc}</td>`,
                        `<td class="numeric${paid}"${paid ? ` title="${PAID_TITLE}"` : ""}>${fmtRM(x.ans)}</td>`);
                });
                if (first) {
                    const groups = [];
                    types.forEach(tt => tt.months.forEach((x, j) => groups.push(
                        { label: mon(ft.months[j]), type: tt.type, ord: ft.months[j], custs: x.custs })));
                    const pop = collectedAttrs(a.agent, a.collected, groups);
                    cells.push(`<td class="numeric"${span}${pop}>${a.collected ? fmtRM(a.collected) : '<span class="sr-muted">—</span>'}</td>`);
                }
                cells.push(`<td class="numeric sr-col-total">${t.total_noc}</td>`,
                    `<td class="numeric sr-col-total">${fmtRM(t.total_ans)}</td>`);
                if (first) {
                    cells.push(`<td class="numeric sr-col-acc"${span}>${a.acc_noc}</td>`,
                        `<td class="numeric sr-strong sr-col-acc"${span}>${fmtRM(a.acc_ans)}</td>`,
                        // EP from 1 Oct, as the targets beside it are measured:
                        // Fast Track restarts the count (user, 30 Oct 2026).
                        // The hover is the main table's, cut to these cases.
                        `<td class="numeric sr-strong sr-col-ep"${span}${epAttrs(fastTrackEpAgent(a, data))}>${fmtRM(a.ep)}</td>`,
                        a.qualified
                            ? `<td class="sr-qualified"${span} title="${escapeHtml(fromOct)}">Qualified</td>`
                            : `<td class="numeric sr-short"${span} title="${escapeHtml(fromOct)}">${fmtRM(a.balance)}</td>`,
                        a.refund
                            ? `<td${span} title="${escapeHtml(fromOct)}" style="color:#DC2626; font-weight:600;">Refund RM ${fmtRM(ft.refund_rm)}</td>`
                            : `<td class="numeric sr-short"${span} title="${escapeHtml(fromOct)}">${fmtRM(a.refund_balance)}</td>`);
                }
                return `<tr data-agent-row="${escapeHtml(a.agent)}">${cells.join("")}</tr>`;
            }).join("");
        }).join("");
        const sum = f => rows.reduce((t, a) => t + (f(a) || 0), 0);
        const monthSum = (j, key) => sum(a => (a.types || []).reduce((s, t) => s + ((t.months[j] || {})[key] || 0), 0));
        const total = `<tr class="sr-subtotal">
            <td class="sr-no"></td><td class="sr-name">TOTAL</td><td></td>
            ${ft.months.map((m, j) => `<td class="numeric">${monthSum(j, "noc")}</td>
                <td class="numeric">${fmtRM(monthSum(j, "ans"))}</td>`).join("")}
            <td class="numeric">${fmtRM(sum(a => a.collected))}</td>
            <td class="numeric sr-col-total">${sum(a => a.acc_noc)}</td><td class="numeric sr-col-total">${fmtRM(sum(a => a.acc_ans))}</td>
            <td class="numeric sr-col-acc">${sum(a => a.acc_noc)}</td><td class="numeric sr-strong sr-col-acc">${fmtRM(sum(a => a.acc_ans))}</td>
            <td class="numeric sr-col-ep">${fmtRM(sum(a => a.ep))}</td>
            <td>${rows.filter(a => a.qualified).length} qualified</td>
            <td>${rows.filter(a => a.refund).length} to refund</td>
        </tr>`;
        const day = s => { const d = new Date(s + "T00:00:00");
            return `${d.getDate()} ${mon(d.getMonth() + 1).charAt(0)}${mon(d.getMonth() + 1).slice(1).toLowerCase()} ${d.getFullYear()}`; };
        return `<h3 class="sr-section-title">Fast Track (${day(ft.start)} – ${day(ft.end)})</h3>
        <div class="card table-card sr-block">
            <div class="card-header">
                <h3>Fast Track Sales Report</h3>
                <span class="row-count-badge">${plural(rows.length, "agent")} ·
                    ESA target RM ${fmtRM(ft.target)} EP · refund RM ${fmtRM(ft.refund_rm)} at RM ${fmtRM(ft.refund_at)} EP</span>
            </div>
            <div class="table-container" tabindex="0" aria-label="Fast Track table">
                <table class="dashboard-table sr-table">${head}<tbody>${body}${total}</tbody></table>
            </div>
        </div>`;
    }

    function renderSections(data) {
        // The index the cells point into is rebuilt with the cells themselves,
        // so a stale entry can never outlive the row it described.
        caseLists.length = 0;
        hideCaseTip();
        const shown = visibleAgents(data);
        const pick = (channel, branch) => shown.filter(a =>
            a.channel === channel && (branch === null || a.branch === branch));
        const chunks = [];

        if (!shown.length) {
            sectionsBox.innerHTML = `<div class="card" style="padding:28px; text-align:center;">
                <p style="margin:0; color:var(--text-muted);">
                    No agent or customer matches <strong>${escapeHtml(state.search)}</strong>.
                </p></div>`;
            return;
        }

        // The month columns are headed with two bare abbreviations that repeat
        // across the whole table, so say once what they hold rather than
        // leaving every reader to infer it.
        chunks.push(`<p class="sr-legend">
            <strong>NOC</strong>: number of cases &middot;
            <strong>ANS</strong>: 100% paid = Commission Price, below 100% = Sales Price (invoice total)
            <span class="sr-legend-hint">&middot; Right-click a column header to hide it</span>
        </p>`);

        // Company-wide takes every visible agent, so it always has something
        // under it by the time we get past the no-matches return above.
        // Each section closes on its Internal + Outsource total, carried by the
        // Outsource table, or by Internal when the section has no outsource agent.
        const section = (internal, outsource) => {
            const all = internal.concat(outsource);
            chunks.push(renderBlock("Internal Sales Agent", internal, data,
                outsource.length ? null : all));
            chunks.push(renderBlock("Outsource Sales Agent", outsource, data, all));
        };

        chunks.push('<h3 class="sr-section-title">Company-wide</h3>');
        section(pick("Internal", null), pick("Outsource", null));
        chunks.push(renderFastTrack(data));

        (data.branches || []).forEach(branch => {
            const internal = pick("Internal", branch);
            const outsource = pick("Outsource", branch);
            if (!internal.length && !outsource.length) return;
            chunks.push(`<h3 class="sr-section-title">${escapeHtml(branch)} Branch</h3>`);
            section(internal, outsource);
        });

        sectionsBox.innerHTML = chunks.join("");
        applyHiddenColumns();
        syncStickyHeads();
    }

    // Phone view (user, 2026-12-07): each table box fits the screen and
    // scrolls inside, its two header rows pinned. The second row sits just
    // under the first, so each table records the first row's height.
    function syncStickyHeads() {
        document.querySelectorAll(".sr-block table").forEach(t => {
            const first = t.tHead && t.tHead.rows[0];
            if (first) t.style.setProperty("--sr-head1", `${Math.max(0, Math.floor(first.getBoundingClientRect().height) - 1)}px`);
        });
    }
    window.addEventListener("resize", () => syncStickyHeads());

    // ── Hide / unhide columns, as in Excel (user, 29 Oct 2026) ──────────────
    // Right-click a header to hide its column (a group header such as JAN
    // hides all of its columns); a double line marks where columns are hidden,
    // and double-clicking it, or the right-click menu, brings them back. The
    // choice is per column name, so it holds in every table on the page and
    // in this browser next time. The CSV and PDF leave them out as well.
    const HIDDEN_KEY = "sr.hiddenColumns";
    const hiddenCols = new Set(readHidden());
    const colMenu = document.createElement("div");
    colMenu.className = "sr-col-menu";
    colMenu.hidden = true;
    document.body.appendChild(colMenu);
    const showColsBtn = document.getElementById("srShowCols");

    function readHidden() {
        try {
            const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
            return Array.isArray(v) ? v : [];
        } catch (e) { return []; }
    }

    function saveHidden() {
        try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hiddenCols])); } catch (e) { /* private window */ }
    }

    /** A header's name, without the figures in brackets, which differ between
     *  the Internal and Outsource tables ("(1,000,000 EP Point Till 30Oct)"). */
    function headLabel(cell) {
        // Read from the markup, not innerText: a hidden header has no innerText,
        // and its name must not change once it is hidden.
        const tmp = document.createElement("div");
        tmp.innerHTML = cell.innerHTML.replace(/<br\s*\/?>/gi, " ");
        return tmp.textContent.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    }

    /** Every cell of a table with the columns it covers, worked out through
     *  the rowspans and colspans, and each column's name: its header labels,
     *  top to bottom ("JAN › NOC"). */
    function tableGrid(table) {
        const taken = [];
        const cells = [];
        const names = [];
        [...table.rows].forEach((tr, r) => {
            taken[r] = taken[r] || new Set();
            let c = 0;
            [...tr.cells].forEach(cell => {
                while (taken[r].has(c)) c++;
                if (!cell.dataset.span) cell.dataset.span = String(cell.colSpan || 1);
                const span = Number(cell.dataset.span);
                for (let i = 0; i < (cell.rowSpan || 1); i++) {
                    taken[r + i] = taken[r + i] || new Set();
                    for (let j = 0; j < span; j++) taken[r + i].add(c + j);
                }
                const head = tr.parentElement.tagName === "THEAD";
                cells.push({ cell, start: c, span, row: r, head });
                if (head) {
                    const label = headLabel(cell);
                    for (let j = 0; j < span; j++) {
                        names[c + j] = names[c + j] || [];
                        if (label) names[c + j].push(label);
                    }
                }
                c += span;
            });
        });
        // Two columns can share a name (the May multiplier's two CASES); the
        // second is "… › CASES #2", so hiding one leaves the other.
        const seen = {};
        const keys = names.map(n => {
            const k = (n || []).join(" › ");
            seen[k] = (seen[k] || 0) + 1;
            return seen[k] > 1 ? `${k} #${seen[k]}` : k;
        });
        return { cells, keys };
    }

    /** The hidden columns by position, read off the first table on screen:
     *  { cols: how many columns it has, idx: the hidden ones }. The exports
     *  lay their columns out in the same order, so they drop the same ones. */
    function hiddenColumnIndexes() {
        const table = sectionsBox.querySelector("table.sr-table");
        if (!table) return { cols: 0, idx: [], keys: [] };
        const { keys } = tableGrid(table);
        return { cols: keys.length, keys,
            idx: keys.map((k, i) => hiddenCols.has(k) ? i : -1).filter(i => i >= 0) };
    }

    function applyHiddenColumns() {
        sectionsBox.querySelectorAll("table.sr-table").forEach(table => {
            const { cells, keys } = tableGrid(table);
            const hidden = keys.map(k => hiddenCols.has(k));
            cells.forEach(({ cell, start, span }) => {
                let shown = 0;
                for (let j = start; j < start + span; j++) if (!hidden[j]) shown++;
                cell.classList.toggle("sr-col-hidden", shown === 0);
                if (cell.dataset.unhide) {
                    // Give the header back its own explanation.
                    cell.title = cell.dataset.title0 || "";
                    if (!cell.title) cell.removeAttribute("title");
                }
                cell.classList.remove("sr-unhide-left", "sr-unhide-right");
                delete cell.dataset.unhide;
                if (shown) cell.colSpan = shown;
            });
            // The double line: on the deepest header over the first column
            // after each hidden run, or before it when the run ends the table.
            const deepest = col => cells.filter(x => x.head && x.start <= col && col < x.start + x.span)
                .sort((a, b) => b.row - a.row)[0];
            for (let c = 0; c < keys.length; c++) {
                if (!hidden[c]) continue;
                let end = c;
                while (end + 1 < keys.length && hidden[end + 1]) end++;
                const run = keys.slice(c, end + 1);
                const after = end + 1 < keys.length ? deepest(end + 1) : null;
                const before = !after && c > 0 ? deepest(c - 1) : null;
                const mark = after || before;
                if (mark) {
                    mark.cell.classList.add(after ? "sr-unhide-left" : "sr-unhide-right");
                    const prior = mark.cell.dataset.unhide ? JSON.parse(mark.cell.dataset.unhide) : [];
                    if (!prior.length) mark.cell.dataset.title0 = mark.cell.title || "";
                    mark.cell.dataset.unhide = JSON.stringify(prior.concat(run));
                    mark.cell.title = `${plural(prior.length + run.length, "hidden column")} here: double-click to unhide`;
                }
                c = end;
            }
        });
        if (showColsBtn) {
            showColsBtn.hidden = !hiddenCols.size;
            showColsBtn.textContent = `Unhide all columns (${hiddenCols.size})`;
        }
    }

    /** The column names a header covers, read off its own table. */
    function headerKeys(th) {
        const { cells, keys } = tableGrid(th.closest("table"));
        const me = cells.find(x => x.cell === th);
        return me ? keys.slice(me.start, me.start + me.span) : [];
    }

    function setHidden(keys, hide) {
        keys.forEach(k => { if (k) hide ? hiddenCols.add(k) : hiddenCols.delete(k); });
        saveHidden();
        hideColMenu();
        applyHiddenColumns();
    }

    function hideColMenu() { colMenu.hidden = true; colMenu.innerHTML = ""; }

    function showColMenu(th, x, y) {
        const keys = headerKeys(th).filter(k => !hiddenCols.has(k));
        const back = th.dataset.unhide ? JSON.parse(th.dataset.unhide) : [];
        const items = [];
        if (keys.length) {
            items.push({ text: keys.length > 1 ? `Hide ${headLabel(th)} (${keys.length} columns)` : `Hide ${keys[0]}`,
                run: () => setHidden(keys, true) });
        }
        if (back.length) items.push({ text: `Unhide ${plural(back.length, "column")} here`, run: () => setHidden(back, false) });
        if (hiddenCols.size) items.push({ text: `Unhide all columns (${hiddenCols.size})`, run: () => setHidden([...hiddenCols], false) });
        if (!items.length) return;
        colMenu.innerHTML = items.map((it, i) => `<button type="button" data-i="${i}">${escapeHtml(it.text)}</button>`).join("");
        colMenu.querySelectorAll("button").forEach(b => b.addEventListener("click", () => items[Number(b.dataset.i)].run()));
        colMenu.hidden = false;
        const w = colMenu.offsetWidth, h = colMenu.offsetHeight;
        colMenu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
        colMenu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - h - 4))}px`;
    }

    sectionsBox.addEventListener("contextmenu", (e) => {
        const th = e.target.closest("table.sr-table thead th");
        if (!th) return;
        e.preventDefault();
        showColMenu(th, e.clientX, e.clientY);
    });
    sectionsBox.addEventListener("dblclick", (e) => {
        const th = e.target.closest("table.sr-table thead th[data-unhide]");
        if (th) setHidden(JSON.parse(th.dataset.unhide), false);
    });
    document.addEventListener("mousedown", (e) => { if (!colMenu.hidden && !colMenu.contains(e.target)) hideColMenu(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideColMenu(); });
    window.addEventListener("scroll", hideColMenu, true);
    if (showColsBtn) showColsBtn.addEventListener("click", () => setHidden([...hiddenCols], false));

    function exportCsv() {
        const data = state.data;
        if (!data) return;
        const lm = lastMonth(data);
        const sm = splitMonth(data);
        const head = ["SECTION", "CHANNEL", "NO", "NAME", "TYPE"];
        for (let m = 1; m <= lm; m++) {
            if (m === sm && splitJune(data)) {
                head.push(`${MONTH_ABBR[m - 1]} NOC`, `${MONTH_ABBR[m - 1]} 1-${data.split_day}`,
                    `${MONTH_ABBR[m - 1]} ${data.split_day + 1}-30`);
            } else {
                head.push(`${MONTH_ABBR[m - 1]} NOC`, `${MONTH_ABBR[m - 1]} ANS`);
            }
        }
        head.push("COLLECTED PAYMENT", "TOTAL NOC", "TOTAL ANS",
            "ACC NOC", "ACC ANS", "CAMPAIGN CASES", "CAMPAIGN ANS",
            "MULTIPLIER RATE", "CAMPAIGN BONUS", "SALES EP",
            "UP TO DATE EP POINT", "EP AT 30 JUN",
            "EGA THRESHOLD", "EGA BALANCE", "EGA STATUS",
            "ESA THRESHOLD", "ESA BALANCE", "ESA STATUS",
            "DOUBLE TICKET OCT-DEC EP", "DOUBLE TICKET BALANCE", "DOUBLE TICKET STATUS");

        // The screen column each CSV column comes from (-1: none), so a column
        // hidden on the page is left out of the file too. The CSV carries more
        // than the page (thresholds, statuses), each following its column.
        const monthCols = head.length - 5 - 21;
        const collected = 3 + monthCols;
        let next = collected + 5;
        const camp = showCampaign(data) ? [next, next + 1] : [-1, -1];
        if (showCampaign(data)) next += 4;
        const ep = next;
        next += 2;                                  // EP, then the early bird
        const ega = showEga(data) ? next++ : -1;
        const esa = showEsa(data) ? next++ : -1;
        const dt = showDt(data) ? next++ : -1;
        const src = [-1, -1, 0, 1, 2];
        for (let i = 0; i < monthCols; i++) src.push(3 + i);
        src.push(collected, collected + 1, collected + 2, collected + 3, collected + 4,
            camp[0], camp[1], camp[1], camp[1], ep, ep, ega, ega, ega, ega, esa, esa, esa, dt, dt, dt);
        const hiddenIdx = new Set(hiddenColumnIndexes().idx);
        const keep = src.map(s => s < 0 || !hiddenIdx.has(s));

        const lines = [head];
        const push = (section, members) => members.forEach((a, i) => {
            a.types.forEach((t, ti) => {
                const row = [section, a.channel, ti === 0 ? i + 1 : "", ti === 0 ? a.agent : "", t.type];
                for (let m = 1; m <= lm; m++) {
                    const c = t.months[m - 1] || { noc: 0, ans: 0 };
                    if (m === sm && splitJune(data)) {
                        row.push(c.noc, t.jun_early.toFixed(2), t.jun_late.toFixed(2));
                    } else {
                        row.push(c.noc, c.ans.toFixed(2));
                    }
                }
                const last = ti === a.types.length - 1;
                row.push(ti === 0 ? (a.collected || 0).toFixed(2) : "",
                    t.total_noc, t.total_ans.toFixed(2),
                    last ? a.acc_noc : "", last ? a.acc_ans.toFixed(2) : "",
                    ti === 0 ? a.campaign_cases : "", ti === 0 ? a.campaign_ans.toFixed(2) : "",
                    ti === 0 ? (Number(a.bonus_tier) || 0).toFixed(1) : "",
                    ti === 0 ? (a.campaign_bonus || 0).toFixed(2) : "",
                    ti === 0 ? (a.base_ep || 0).toFixed(2) : "",
                    ti === 0 ? a.ep.toFixed(2) : "",
                    ti === 0 ? (a.ep_jun || 0).toFixed(2) : "",
                    ti === 0 ? (a.ega_threshold || 0).toFixed(2) : "",
                    ti === 0 && !a.qualified ? a.balance.toFixed(2) : "",
                    ti === 0 ? (a.ega_double ? "DOUBLE TICKET"
                        : (a.qualified ? (a.status || "Qualifier") : "")) : "",
                    ti === 0 ? (a.esa_threshold || 0).toFixed(2) : "",
                    ti === 0 && !a.esa_qualified ? (a.esa_balance || 0).toFixed(2) : "",
                    ti === 0 && a.esa_qualified ? (a.esa_status || "Qualifier") : "",
                    ti === 0 && a.esa_qualified ? (a.esa_dt_ep || 0).toFixed(2) : "",
                    ti === 0 && a.esa_qualified && !a.esa_double ? (a.esa_dt_balance || 0).toFixed(2) : "",
                    ti === 0 && a.esa_double ? (a.esa_dt_status || "Double Ticket") : "");
                lines.push(row);
            });
        });

        // Exports what is on screen. Filtering to one agent and then getting
        // the whole company back in the file would be the surprising result.
        const shown = visibleAgents(data);
        const byChannel = c => shown.filter(a => a.channel === c);
        push("Company-wide", byChannel("Internal"));
        push("Company-wide", byChannel("Outsource"));
        (data.branches || []).forEach(branch => {
            ["Internal", "Outsource"].forEach(c => {
                push(`${branch} Branch`, shown.filter(a => a.channel === c && a.branch === branch));
            });
        });

        const csv = lines.map(r => r.filter((v, i) => keep[i]).map(v => {
            const s = String(v == null ? "" : v);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        }).join(",")).join("\r\n");

        const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `sales_report_${data.year}_jan_${MONTH_ABBR[lm - 1].toLowerCase()}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }

    /** Downloads the same report as a PDF. The file is built server-side from
     *  the same payload the page renders, so the two cannot drift; the agent
     *  search travels with it for the same reason the CSV honours it. */
    async function exportPdf() {
        const btn = document.getElementById("srExportPdf");
        if (!state.data || (btn && btn.disabled)) return;
        const label = btn ? btn.innerHTML : "";
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="icon">⏳</span><span class="btn-label"> Building PDF…</span>';
        }
        try {
            // Hidden columns by position, with the column count they were read
            // against: the server drops them only if its table has as many.
            const hidden = hiddenColumnIndexes();
            const url = `/api/sales-report/pdf?year=${encodeURIComponent(state.year)}`
                + `&month=${encodeURIComponent(state.through || "")}`
                + `&agent=${encodeURIComponent(state.search || "")}`
                + (hidden.idx.length ? `&cols=${hidden.cols}&hide=${hidden.idx.join(",")}` : "");
            const res = await fetch(url);
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                alert(body.message || body.error || "Failed to build the PDF.");
                return;
            }
            const blob = await res.blob();
            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = objectUrl;
            link.download = `sales_report_${state.data.year}_jan_`
                + `${MONTH_ABBR[lastMonth(state.data) - 1].toLowerCase()}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(objectUrl);
        } catch (err) {
            console.error("Failed to download the sales report PDF:", err);
            alert("Failed to download the PDF: " + err.message);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = label;
            }
        }
    }

    /** Fills the period picker from the payload and marks the month on
     *  screen. Rebuilt on every load so a year with a different ledger length
     *  never leaves a month behind that has no data. */
    function syncPeriodSelect(data) {
        if (!periodSelect) return;
        const max = Number(data.max_month) || lastMonth(data);
        const options = [];
        for (let m = 1; m <= max; m++) {
            // The month alone, not the range. The report always starts in
            // January, so naming both ends here only repeats the header above
            // the table; the select's tooltip says what the month means.
            options.push(`<option value="${m}">${MONTH_NAMES[m - 1]}</option>`);
        }
        periodSelect.innerHTML = options.join("");
        periodSelect.value = String(lastMonth(data));
        state.through = Number(periodSelect.value);
    }

    /** One agent's customers for January to the reporting month, in a single
     *  table: a Month column (the month each case is counted in on the report)
     *  groups each month's customers, and each customer carries its System
     *  Price and every payment recorded up to the end of the period. An agent
     *  the search found by a customer's name lists only the matching customers;
     *  one found by their own name lists all. */
    function customerListCard(agent, data, q, qk) {
        const byCustomerOnly = q && !nameMatches(agent, q, qk);
        const period = `${MONTH_NAMES[0]} – ${MONTH_NAMES[lastMonth(data) - 1]} ${data.year}`;
        const title = `Customer list · ${agent.agent} · ${period}`;
        const rows = [];
        let caseCount = 0;
        let payCount = 0;
        let systemTotal = 0;
        let paidTotal = 0;
        for (let m = 1; m <= lastMonth(data); m++) {
            const cases = [];
            (agent.types || []).forEach(t => {
                const cell = (t.months || [])[m - 1];
                (cell && cell.custs || []).forEach(c => {
                    if (!c) return;
                    if (byCustomerOnly
                        && !normalizeName(c.n).replace(/ /g, "").includes(qk)) return;
                    cases.push(c);
                });
            });
            if (!cases.length) continue;
            caseCount += cases.length;
            const monthRows = [];
            cases.forEach(c => {
                // Oldest first, so each customer's payments read in order; the
                // payload holds them newest first for the hover panel.
                const pays = [...(c.p || [])].sort((x, y) => String(x.d).localeCompare(String(y.d)));
                const span = Math.max(1, pays.length);
                systemTotal += Number(c.s) || 0;
                const lead = `<td class="sr-name" rowspan="${span}">${escapeHtml(c.n)}</td>`
                    + `<td rowspan="${span}">${c.s ? fmtRM(c.s) : `<span class="sr-muted">—</span>`}</td>`;
                if (!pays.length) {
                    monthRows.push(`<tr>${lead}<td colspan="3" class="sr-muted sr-cust-none">`
                        + `no payment recorded in this period</td></tr>`);
                    return;
                }
                pays.forEach((p, i) => {
                    paidTotal += Number(p.a) || 0;
                    payCount += 1;
                    monthRows.push(`<tr>${i === 0 ? lead : ""}`
                        + `<td>${fmtRM(p.a)}</td>`
                        + `<td class="sr-cust-date">${escapeHtml(p.d || "—")}</td>`
                        + `<td class="sr-cust-date">${escapeHtml(p.m || "—")}</td></tr>`);
                });
            });
            // The month cell spans every row of that month's customers.
            const monthCell = `<td class="sr-cust-month" rowspan="${monthRows.length}">`
                + `${escapeHtml(`${MONTH_NAMES[m - 1]} ${data.year}`)}</td>`;
            monthRows[0] = monthRows[0].replace("<tr>", `<tr>${monthCell}`);
            rows.push(...monthRows);
        }
        if (!rows.length) {
            return `<div class="card" style="padding:20px; text-align:center;">
                <p style="margin:0; color:var(--text-muted);">No cases in this period.</p></div>`;
        }
        rows.push(`<tr class="sr-subtotal"><td class="sr-name" colspan="2">TOTAL</td>`
            + `<td>${fmtRM(systemTotal)}</td><td>${fmtRM(paidTotal)}</td>`
            + `<td></td><td></td></tr>`);

        return `<div class="card table-card sr-block">
            <div class="card-header">
                <h3>${escapeHtml(title)}</h3>
                <span class="row-count-badge">${plural(caseCount, "customer")} ·
                    ${plural(payCount, "payment")}</span>
            </div>
            <div class="table-container">
                <table class="dashboard-table sr-table sr-cust-table">
                    <thead><tr>
                        <th>Month</th>
                        <th class="sr-name">Customer</th>
                        <th>System Price</th>
                        <th>Payments Amount</th>
                        <th title="The day the money was paid">Paid Date</th>
                        <th title="The day the payment was entered into the system">Created At Date</th>
                    </tr></thead>
                    <tbody>${rows.join("")}</tbody>
                </table>
            </div>
        </div>`;
    }

    /** Customer lists for whoever the search box finds, over the period the
     *  left panel's Month picks. Hidden while the box is empty: the whole
     *  company's customers are what the report tables already summarise. */
    function renderCustomerList() {
        if (!custListBox) return;
        const data = state.data;
        const q = normalizeName(state.search);
        if (!data || !q) {
            custListBox.hidden = true;
            custListBox.innerHTML = "";
            return;
        }
        const qk = q.replace(/ /g, "");
        const cards = visibleAgents(data).map(a => customerListCard(a, data, q, qk));
        custListBox.innerHTML = cards.join("");
        custListBox.hidden = !cards.length;
    }

    /** Pull fresh invoices and payments, wait for the rebuild, then reload. */
    async function syncData() {
        const btn = document.getElementById("srSync");
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `<span class="icon">⌛</span><span class="btn-label"> Syncing…</span>`;
        setBusy(true);
        try {
            const before = await (await fetch("/api/data-version", { cache: "no-store" })).json();
            const res = await fetch(`/api/sales-report/sync?year=${encodeURIComponent(state.year)}`,
                                    { method: "POST" });
            if (!res.ok) throw new Error("Could not start the sync");
            const started = Date.now();
            // The rebuild bumps the data version when the new figures are in.
            // Without a bump, a rebuild that has stopped (it failed, and the
            // old figures stay) ends the wait after a short grace period.
            for (;;) {
                await new Promise(r => setTimeout(r, 3000));
                const v = await (await fetch("/api/data-version", { cache: "no-store" })).json();
                const waited = Date.now() - started;
                if (v.version !== before.version && !v.rebuilding) break;
                if (!v.rebuilding && waited > 20000) break;
                if (waited > 480000) break;
            }
            await loadReport();
        } catch (err) {
            alert(`Sync error: ${err.message}`);
        } finally {
            btn.disabled = false;
            btn.innerHTML = original;
            setBusy(false);
        }
    }

    function setBusy(busy) {
        loader.classList.toggle("hidden", !busy);
    }

    /** Re-render everything the search box affects. */
    function applySearch() {
        const data = state.data;
        if (clearSearchBtn) clearSearchBtn.hidden = !state.search;
        if (!data) {
            if (matchNote) matchNote.textContent = "";
            return;
        }
        renderCards(data);
        renderSections(data);
        renderCustomerList();
        if (matchNote) {
            const list = visibleAgents(data);
            // Say how many are here because of a customer, not their own name,
            // so a surprising row is explained rather than puzzling.
            const q = normalizeName(state.search);
            const qk = q.replace(/ /g, "");
            const byCustomer = q ? list.filter(a => !nameMatches(a, q, qk)).length : 0;
            matchNote.textContent = state.search
                ? `Showing ${list.length} of ${data.agents.length} agents`
                    + (byCustomer ? ` · ${byCustomer} by customer` : "")
                : "";
        }
    }

    // Matches the overview: a cold cache resolves itself within seconds of a
    // restart, so poll rather than stranding the user on a dead page.
    let retryTimer = null;
    const RETRY_MS = 5000;
    const MAX_RETRIES = 24;
    let retries = 0;

    // Each load takes a ticket. Changing the month again before the first
    // answer arrives makes that answer stale, and rendering it would leave the
    // wrong period on screen under the right label in the picker.
    let loadSeq = 0;

    async function loadReport(isRetry) {
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        if (!isRetry) retries = 0;
        const seq = ++loadSeq;
        setBusy(true);
        emptyView.classList.add("hidden");
        try {
            const res = await fetch(`/api/sales-report?year=${encodeURIComponent(state.year)}`
                + `&month=${encodeURIComponent(state.through || "")}&_t=${Date.now()}`, {
                    cache: "no-store",
                    headers: { "Cache-Control": "no-cache" }
                });
            const data = await res.json().catch(() => ({}));
            if (seq !== loadSeq) return;      // overtaken; a newer period wins
            if (!res.ok) throw new Error(data.error || "Failed to load sales report");

            if (!data.ready) {
                state.data = null;
                cardsRow.innerHTML = "";
                sectionsBox.innerHTML = "";
                caveatBox.hidden = true;
                propReviewBox.hidden = true;
                if (filterPanel) filterPanel.hidden = true;
                renderCustomerList();
                const keepTrying = retries < MAX_RETRIES;
                document.getElementById("srEmptyMsg").textContent = keepTrying
                    ? `${data.message || "Sales data is still being prepared."} Retrying…`
                    : (data.message || "Sales data is still being prepared.");
                emptyView.classList.remove("hidden");
                if (keepTrying) {
                    retries += 1;
                    retryTimer = setTimeout(() => loadReport(true), RETRY_MS);
                }
                return;
            }

            state.data = data;
            document.getElementById("srSync").hidden = !!data.scoped_to_agent;
            syncPeriodSelect(data);
            renderCaveat(data);
            if (filterPanel) filterPanel.hidden = false;
            // Draws the cards and the tables, honouring a search the user
            // typed before this reload finished.
            applySearch();

            document.getElementById("srPeriod").textContent =
                `${MONTH_NAMES[0]} – ${MONTH_NAMES[lastMonth(data) - 1]} ${data.year}`;
            document.getElementById("srSubHeader").textContent = data.scoped_to_agent
                ? `Cases and net sales — ${data.scoped_to_agent}`
                : "Cases and net sales per agent, with EGA qualification";
        } catch (err) {
            if (seq !== loadSeq) return;
            console.error("Sales report load failed:", err);
            document.getElementById("srEmptyMsg").textContent = err.message;
            emptyView.classList.remove("hidden");
        } finally {
            // The spinner belongs to the newest request, so an overtaken one
            // must not clear it while that request is still in flight.
            if (seq === loadSeq) setBusy(false);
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
            isAdmin = me.role === "admin";
            if (isAdmin) loadEpWindows();
        } catch (err) {
            console.error("Failed to load account info:", err);
        }
    }

    function init() {
        // Delegated, because the rows are replaced on every search keystroke
        // and per-cell listeners would have to be rebound each time.
        sectionsBox.addEventListener("mouseover", (e) => {
            const cell = e.target.closest("td[data-cases]");
            if (cell) showCaseTip(cell);
        });
        sectionsBox.addEventListener("mouseout", (e) => {
            const cell = e.target.closest("td[data-cases]");
            if (cell && !cell.contains(e.relatedTarget)) hideCaseTip();
        });
        sectionsBox.addEventListener("click", (e) => {
            const cell = e.target.closest("td[data-ep], td[data-pop]");
            if (cell) showEpPopup(cell);
            highlightAgentRows(e.target.closest("tr[data-agent-row]"));
        });
        const epModal = document.getElementById("srEpModal");
        document.getElementById("srEpClose").addEventListener("click", hideEpPopup);
        epModal.addEventListener("click", (e) => { if (e.target === epModal) hideEpPopup(); });
        const epBody = document.getElementById("srEpBody");
        document.getElementById("srCollectedPdf").addEventListener("click", (e) =>
            downloadCollectedPdf(e.currentTarget));
        epBody.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && e.target.matches(".sr-mult-box")) {
                e.preventDefault();
                saveMonthMultiplier(e.target);
            }
        });
        epBody.addEventListener("change", (e) => {
            if (e.target.matches(".sr-mult-box")) saveMonthMultiplier(e.target);
        });
        document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideEpPopup(); });
        // A panel anchored to a cell that has moved is worse than no panel.
        window.addEventListener("scroll", hideCaseTip, true);
        window.addEventListener("resize", hideCaseTip);

        state.year = yearSelect.value;
        yearSelect.addEventListener("change", () => {
            state.year = yearSelect.value;
            state.through = null;
            loadReport();
        });

        if (periodSelect) {
            periodSelect.addEventListener("change", () => {
                state.through = Number(periodSelect.value) || null;
                loadReport();
            });
        }

        document.getElementById("srSync").addEventListener("click", syncData);
        document.getElementById("srExport").addEventListener("click", exportCsv);
        const pdfBtn = document.getElementById("srExportPdf");
        if (pdfBtn) pdfBtn.addEventListener("click", exportPdf);

        if (searchInput) {
            searchInput.addEventListener("input", () => {
                state.search = searchInput.value.trim();
                applySearch();
            });
            // Escape clears from the keyboard, matching the Clear button.
            searchInput.addEventListener("keydown", (e) => {
                if (e.key !== "Escape" || !searchInput.value) return;
                searchInput.value = "";
                state.search = "";
                applySearch();
            });
        }
        if (clearSearchBtn) {
            clearSearchBtn.addEventListener("click", () => {
                if (searchInput) searchInput.value = "";
                state.search = "";
                applySearch();
                if (searchInput) searchInput.focus();
            });
        }

        const logoutBtn = document.getElementById("logoutBtn");
        if (logoutBtn) {
            logoutBtn.addEventListener("click", async () => {
                await fetch("/logout", { method: "POST" });
                window.location.href = "/login";
            });
        }

        initAccountBar();
        loadReport();

        // Allow ArrowLeft and ArrowRight keys to scroll table containers horizontally
        document.addEventListener("keydown", (e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            const active = document.activeElement;
            if (active && (
                active.tagName === "INPUT" ||
                active.tagName === "TEXTAREA" ||
                active.tagName === "SELECT" ||
                active.isContentEditable
            )) {
                return;
            }
            // The table the user clicked or tabbed into wins; the containers
            // are focusable, so a click anywhere in one gives it focus. With
            // nothing selected, fall back to the first table on screen.
            const focused = active && active.closest ? active.closest(".table-container") : null;
            const containers = Array.from(document.querySelectorAll(".table-container"))
                .filter(c => c.offsetWidth > 0 && c.offsetHeight > 0 && c.scrollWidth > c.clientWidth);
            if (!focused && !containers.length) return;
            const target = focused || containers.find(c => {
                const rect = c.getBoundingClientRect();
                return rect.top < window.innerHeight && rect.bottom > 0;
            }) || containers[0];
            const scrollAmount = e.key === "ArrowLeft" ? -180 : 180;
            // Instant, not smooth: a smooth scroll is cut short by the next
            // key repeat, so holding the key barely moved the table.
            target.scrollBy({ left: scrollAmount });
            e.preventDefault();
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
