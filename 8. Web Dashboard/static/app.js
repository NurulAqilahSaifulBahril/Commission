document.addEventListener("DOMContentLoaded", () => {
    // -------------------------------------------------------------
    // User Roles Configuration & Permissions System
    // -------------------------------------------------------------
    const USER_ROLES = {
        "finance_shuyee": {
            name: "Shu Yee",
            role: "Finance Manager",
            avatarColor: "#3b82f6",
            allowedScopes: ["internal", "outsource"],
            filterAgentName: null,
            readOnly: false
        },
        "hr_elise": {
            name: "Elise",
            role: "HR Executive",
            avatarColor: "#f59e0b",
            allowedScopes: ["internal"],
            filterAgentName: null,
            readOnly: true
        },
        "admin 1_gan zhi hong": {
            name: "Gan Zhi Hong",
            role: "Admin 1",
            avatarColor: "#ef4444",
            allowedScopes: ["internal", "outsource"],
            filterAgentName: null,
            readOnly: false
        },
        "admin 2_aqilah": {
            name: "Aqilah",
            role: "Admin 2",
            avatarColor: "#ec4899",
            allowedScopes: ["internal", "outsource"],
            filterAgentName: null,
            readOnly: false
        },
        "gan lai soon": {
            name: "Gan Lai Soon",
            role: "Outsource Agent",
            avatarColor: "#10b981",
            allowedScopes: ["outsource"],
            filterAgentName: "Gan Lai Soon",
            readOnly: true
        },
        "yin chou": {
            name: "Yin Chou",
            role: "Internal Agent",
            avatarColor: "#8b5cf6",
            allowedScopes: ["internal"],
            filterAgentName: "Teoh Yin Chiou",
            readOnly: true
        }
    };

    // -------------------------------------------------------------
    // State Management
    // -------------------------------------------------------------
    // The overview page's sub-nav links here as /report?section=<id>, so the
    // requested section is what opens. Anything unrecognised falls back to
    // Basic & NFP rather than leaving the page on a section that renders
    // nothing.
    const VALID_SECTIONS = new Set([
        "basic_nfp", "anp", "ega_esa", "production_bonus", "monthly_contest",
    ]);
    const requestedSection = new URLSearchParams(window.location.search).get("section");

    let state = {
        currentUser: "finance_shuyee",
        isAdmin: false,   // set by initAccountBar(); gates editing the slip's IC
        activeYear: "2026",
        activeAgentType: "internal",
        activeMonth: "5", // May
        activeSection: VALID_SECTIONS.has(requestedSection) ? requestedSection : "basic_nfp",
        rawData: null,
        // Basic & NFP: the agent clicked in Summary Agent Commission, whose
        // customers the Summary Agent by Customer table shows ("" = none).
        selectedSummaryAgent: "",
        detailAgentKey: "",
        // ANP: the agent clicked in its Summary Agent Commission ("" = none).
        selectedAnpAgent: "",
        // EGA/ESA Award: the agent clicked in Summary Agent Award ("" = none).
        selectedEgaAgent: "",
        // Production Bonus: the OUM clicked in Production Bonus Summary ("" = none).
        selectedPbAgent: "",
        filters: {
            search: "",
            // "all" | "advance" (RM300 tranche payable this month) | "balance"
            // (75%-milestone balance payable this month). July 2026+ only.
            payoutStage: "all",
            // "all" | "ega" | "esa". EGA/ESA Award section only. Each agent
            // carries ONE eligibility label and ESA outranks EGA, so the two
            // lists never overlap: an ESA winner appears under ESA only.
            egaAward: "all",
            // November Box Office agent ranking: filter by prize place.
            boxOfficeAwardType: "all",
            boxOfficeAwardUserPicked: false
        },
        specialCaseRowRefs: new Set(), // Set of row-array references that were added via modal
        specialCasePairs: [],         // Array of [basicRow, nfpRow] pairs for bulk deletion
        factoryRates: [],
        editingFactoryRate: null,
        specialCaseMode: "standard",
        // Which commission row the open modal was raised from: "basic", "nfp",
        // or "all". Decides which rows the case creates.
        specialCaseRowKind: "all",
        customerSearchTimer: null,
        agentSearchTimer: null,
        selectedSpecialCaseAgent: "",
        selectedSpecialCaseCustomer: "",
        // Set when the modal is opened from the Gan Lai Soon column, so the
        // preview knows to focus that rate field. Cleared once it has.
        focusGanOverride: false,
        // Opened from that column the modal edits one thing: his override rate.
        // The case-type selector and the inputs it drives are hidden, since
        // none of them are what the click was about. Lives until the modal
        // closes, unlike focusGanOverride which is consumed on first use.
        specialCaseGanMode: false
    };
    // Months the contest workbook has a sheet for; populated by initContestMonths().
    // Starts null so the tab is not hidden before the list arrives.
    let contestMonths = null;

    function hasContestData(month) {
        if (contestMonths === null) return true;
        return contestMonths.includes(parseInt(month));
    }

    // Canonical agent full-name lookup (nickname -> full name), sourced from
    // the Agent Roles & Hierarchy page (agent_roles table) via
    // /api/agent-name-map. Used to display full agent names in Title Case
    // across every table. ic_map is the same table's IC No, keyed on every
    // alias that page stores, so the Monthly Commission Slip can print it
    // without depending on which spelling the commission row carries.
    let agentNameMap = {};
    let agentIcMap = {};

    function normalizeAgentKey(name) {
        return String(name == null ? "" : name).replace(/\s+/g, "").toLowerCase();
    }

    function titleCaseName(name) {
        return String(name == null ? "" : name).replace(/[A-Za-z]+/g, w =>
            w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
        );
    }

    // Resolve any stored agent name to its canonical Title Case full name.
    // Blank values are returned unchanged; unknown names are Title Cased.
    function resolveAgentName(name) {
        if (name === null || name === undefined) return name;
        const text = String(name).trim();
        if (!text) return name;
        const full = agentNameMap[normalizeAgentKey(text)];
        return full ? full : titleCaseName(text);
    }

    function isAgentHeader(header) {
        return typeof header === "string" && header.toLowerCase().includes("agent");
    }

    // Every Commission Section table lists agents A to Z by the full name it
    // displays. A table names the agent on the first row of their block only,
    // so whole blocks move together (special-case rows rely on sitting in
    // their agent's block), each block keeps its own row order, and Total
    // rows stay at the bottom. Tables with no Agent column (Team
    // Championship) keep their order.
    function sortSectionsByAgentName(data) {
        const sections = data && data.sections;
        if (!sections || typeof sections !== "object") return;
        const isBlank = (v) => { const s = String(v ?? "").trim(); return !s || s === "-"; };
        const isTotal = (v) => /^(grand\s+)?total\b/i.test(String(v ?? "").trim());
        Object.values(sections).forEach(sec => {
            if (!sec || typeof sec !== "object") return;
            Object.keys(sec).forEach(key => {
                if (!key.startsWith("rows") || !Array.isArray(sec[key])) return;
                const headers = sec["headers" + key.slice(4)];
                if (!Array.isArray(headers)) return;
                // Production Bonus names its agents "OUM Name" / "OGM Name".
                const agentIdx = headers.findIndex(h => isAgentHeader(h)
                    || /^(oum|ogm) name$/i.test(String(h ?? "").trim()));
                if (agentIdx === -1) return;
                const lead = [], blocks = [], totals = [];
                sec[key].forEach(r => {
                    const cell = Array.isArray(r) ? r[agentIdx] : "";
                    if (Array.isArray(r) && isTotal(r[0])) {
                        totals.push(r);
                    } else if (!isBlank(cell)) {
                        const name = String(resolveAgentName(cell)).toLowerCase();
                        blocks.push({ name, rows: [r] });
                    } else if (blocks.length) {
                        blocks[blocks.length - 1].rows.push(r);
                    } else {
                        lead.push(r);
                    }
                });
                // Array.prototype.sort is stable, so one agent's blocks (an
                // agent in both Internal and Outsource under "All") stay in
                // their original order -- Outsource first, as the All view
                // merges them (mergeCommissionPayloads).
                blocks.sort((a, b) => a.name.localeCompare(b.name));
                sec[key] = lead.concat(...blocks.map(b => b.rows), totals);
            });
        });
    }

    async function initAgentNameMap() {
        try {
            const res = await fetch("/api/agent-name-map");
            const data = await res.json();
            agentNameMap = data && data.map ? data.map : {};
            agentIcMap = data && data.ic_map ? data.ic_map : {};
        } catch (err) {
            agentNameMap = {};
            agentIcMap = {};
        }
        agentAliasIndex = null;
    }

    // Letters and digits only, lower case: "Caryn Dong" -> "caryndong".
    function searchKey(value) {
        return String(value == null ? "" : value).toLowerCase().replace(/[^a-z0-9]+/g, "");
    }

    // Canonical full name -> every name the Data page holds for that person,
    // inverted from agentNameMap. Built on first use after the map loads.
    let agentAliasIndex = null;
    function aliasIndex() {
        if (agentAliasIndex) return agentAliasIndex;
        agentAliasIndex = new Map();
        Object.entries(agentNameMap || {}).forEach(([alias, canon]) => {
            const ck = searchKey(canon);
            if (!ck) return;
            if (!agentAliasIndex.has(ck)) agentAliasIndex.set(ck, new Set([ck]));
            const ak = searchKey(alias);
            if (ak) agentAliasIndex.get(ck).add(ak);
        });
        return agentAliasIndex;
    }

    /** True when the search matches any name this agent goes by. The table
     *  shows the Full Name ("Dong Leong Moi") but people type whichever name
     *  they know -- the eeAdmin name or a nickname ("Caryn Dong"). */
    function agentAliasMatches(agentName, query) {
        const q = searchKey(query);
        if (!q) return false;
        const clean = String(agentName == null ? "" : agentName).replace(/\*/g, "").trim();
        const own = searchKey(clean);
        if (!own) return false;
        if (own.includes(q)) return true;
        const index = aliasIndex();
        const keys = index.get(searchKey(resolveAgentName(clean))) || index.get(own);
        if (!keys) return false;
        for (const k of keys) if (k.includes(q)) return true;
        return false;
    }

    function rememberAgentIc(ic, ...names) {
        const value = String(ic || "").trim();
        names.forEach((n) => {
            const k = normalizeAgentKey(n);
            if (k) agentIcMap[k] = value;
            const resolved = resolveAgentName(n);
            const rk = normalizeAgentKey(resolved);
            if (rk) agentIcMap[rk] = value;
        });
    }

    function lookupAgentIc(...names) {
        const keys = [];
        names.forEach((n) => {
            const k = normalizeAgentKey(n);
            if (k) keys.push(k);
            const resolved = resolveAgentName(n);
            const rk = normalizeAgentKey(resolved);
            if (rk) keys.push(rk);
        });
        for (const k of keys) {
            if (agentIcMap[k]) return agentIcMap[k];
            const fromState = state.rawData && state.rawData.agent_ics && state.rawData.agent_ics[k];
            if (fromState) return fromState;
            const fromRole = state.rawData && state.rawData.agent_roles && state.rawData.agent_roles[k]
                && state.rawData.agent_roles[k].ic_no;
            if (fromRole) return fromRole;
        }
        return "";
    }

    async function initContestMonths() {
        try {
            const res = await fetch("/api/contest-months");
            const data = await res.json();
            contestMonths = Array.isArray(data.months) ? data.months : [];
        } catch (err) {
            contestMonths = [];
        }
        normalizeActiveSection();
        renderSectionTabs();
    }

    // The empty-state element is shared, so its default copy is captured once and
    // restored before each render (an error message may have overwritten it).
    const NO_DATA_DEFAULTS = (() => {
        const view = document.getElementById("noDataView");
        return {
            heading: view?.querySelector("h4")?.textContent ?? "",
            detail: view?.querySelector("p")?.textContent ?? ""
        };
    })();

    function resetNoDataView() {
        const view = document.getElementById("noDataView");
        if (!view) return;
        const heading = view.querySelector("h4");
        const detail = view.querySelector("p");
        if (heading) heading.textContent = NO_DATA_DEFAULTS.heading;
        if (detail) detail.textContent = NO_DATA_DEFAULTS.detail;
    }

    let commissionFetchToken = 0;
    let commissionRefreshInFlight = false;

    function getViewStateCacheKey() {
        return `commission_view_state_v1:${state.currentUser || "guest"}`;
    }

    function loadSavedViewState() {
        try {
            const raw = localStorage.getItem(getViewStateCacheKey());
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (!saved || typeof saved !== "object") return;
            if (saved.activeYear) state.activeYear = String(saved.activeYear);
            if (saved.activeMonth) state.activeMonth = String(saved.activeMonth);
            if (saved.activeAgentType) state.activeAgentType = String(saved.activeAgentType);
            if (saved.activeSection) state.activeSection = String(saved.activeSection);
        } catch (_) {}
    }

    function saveViewState() {
        try {
            localStorage.setItem(getViewStateCacheKey(), JSON.stringify({
                activeYear: state.activeYear,
                activeMonth: state.activeMonth,
                activeAgentType: state.activeAgentType,
                activeSection: state.activeSection
            }));
        } catch (err) {
            console.warn("Failed to persist commission view state", err);
        }
    }

    function syncViewControls() {
        if (yearSelect) yearSelect.value = state.activeYear;
        if (agentTypeSelect) agentTypeSelect.value = state.activeAgentType;
        if (monthSelect) monthSelect.value = state.activeMonth;
    }

    function normalizeActiveSection() {
        let validConfigs = [...sectionConfigs[state.activeAgentType]];
        if (!hasContestData(state.activeMonth)) {
            validConfigs = validConfigs.filter(cfg => cfg.id !== "monthly_contest");
        }
        const validSections = validConfigs.map(s => s.id);
        if (!validSections.includes(state.activeSection)) {
            state.activeSection = "basic_nfp";
        }
    }

    // Monthly Contest opens on All Agents: the contest is one company-wide
    // ranking. Only a default -- the dropdown stays free to change afterwards.
    // Skipped for a user who may not see both agent types. Returns true when
    // the agent type actually changed, so the caller knows to re-fetch.
    function defaultContestAgentTypeToAll() {
        if (state.activeSection !== "monthly_contest" || state.activeAgentType === "all") {
            return false;
        }
        const agentTypeSelectEl = document.getElementById("agentTypeSelect");
        const allOption = agentTypeSelectEl
            ? Array.from(agentTypeSelectEl.options).find(o => o.value === "all")
            : null;
        if (!allOption || allOption.disabled || allOption.hidden) return false;
        if (!(sectionConfigs.all || []).some(cfg => cfg.id === "monthly_contest")) return false;
        state.activeAgentType = "all";
        agentTypeSelectEl.value = "all";
        saveViewState();
        renderSectionTabs();
        renderSectionTotalCards();
        return true;
    }

    // ANP Commission is internal agents only. Viewing the ANP tab always
    // forces Agent Type back to Internal (the dropdown is also disabled
    // while the tab is active — see renderActiveSection). Returns true when
    // the agent type actually changed, so the caller knows to re-fetch.
    function enforceAnpAgentTypeLock() {
        if (state.activeSection !== "anp" || state.activeAgentType === "internal") {
            return false;
        }
        state.activeAgentType = "internal";
        const agentTypeSelectEl = document.getElementById("agentTypeSelect");
        if (agentTypeSelectEl) agentTypeSelectEl.value = "internal";
        normalizeActiveSection();
        saveViewState();
        renderSectionTabs();
        return true;
    }

    // -------------------------------------------------------------
    // User Session Initialization
    // -------------------------------------------------------------
    function initUserSession() {
        const loginOverlay = document.getElementById("loginOverlay");
        const headerProfile = document.getElementById("headerProfile");
        const profileName = document.getElementById("profileName");
        const profileRole = document.getElementById("profileRole");
        const headerAvatar = document.getElementById("headerAvatar");
        const appContainer = document.querySelector(".app-container");
        
        if (!state.currentUser || !USER_ROLES[state.currentUser]) {
            if (loginOverlay) loginOverlay.classList.remove("hidden");
            if (headerProfile) headerProfile.classList.add("hidden");
            if (appContainer) {
                appContainer.style.filter = "blur(12px)";
                appContainer.classList.add("role-disabled");
            }
            return false;
        } else {
            if (loginOverlay) loginOverlay.classList.add("hidden");
            if (headerProfile) headerProfile.classList.remove("hidden");
            if (appContainer) {
                appContainer.style.filter = "none";
                appContainer.classList.remove("role-disabled");
            }
            
            const user = USER_ROLES[state.currentUser];
            if (profileName) profileName.textContent = user.name;
            if (profileRole) profileRole.textContent = user.role;
            if (headerAvatar) {
                headerAvatar.textContent = user.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);
                headerAvatar.style.backgroundColor = user.avatarColor;
            }
            
            // Adjust Scope Options based on allowedScopes
            const agentTypeSelect = document.getElementById("agentTypeSelect");
            if (agentTypeSelect) {
                const scopeAllowed = (scope) => scope === "all"
                    ? (user.allowedScopes.includes("internal") && user.allowedScopes.includes("outsource"))
                    : user.allowedScopes.includes(scope);

                for (let i = 0; i < agentTypeSelect.options.length; i++) {
                    const option = agentTypeSelect.options[i];
                    const isAllowed = scopeAllowed(option.value);
                    if (!isAllowed) {
                        option.disabled = true;
                        option.style.display = "none";
                    } else {
                        option.disabled = false;
                        option.style.display = "block";
                    }
                }

                // If currently selected scope is not allowed, switch automatically
                if (!scopeAllowed(state.activeAgentType)) {
                    state.activeAgentType = user.allowedScopes[0];
                    agentTypeSelect.value = state.activeAgentType;
                    normalizeActiveSection();
                    saveViewState();
                    // Render appropriate tabs
                    renderSectionTabs();
                }
            }

            // Sync, PDF and Excel button visibility
            const syncBtn = document.getElementById("syncDataBtn");
            const pdfBtn = document.getElementById("downloadPdfBtn");
            const excelBtn = document.getElementById("downloadExcelBtn");
            
            if (syncBtn) {
                syncBtn.classList.toggle("role-hidden", user.readOnly);
            }
            if (pdfBtn) {
                pdfBtn.classList.toggle("role-hidden", user.filterAgentName !== null);
            }
            if (excelBtn) {
                excelBtn.classList.toggle("role-hidden", user.filterAgentName !== null);
            }
            const tablesPdfBtn = document.getElementById("downloadTablesPdfBtn");
            if (tablesPdfBtn) {
                tablesPdfBtn.classList.toggle("role-hidden", user.filterAgentName !== null);
            }
            
            return true;
        }
    }

    // -------------------------------------------------------------
    // DOM Elements
    // -------------------------------------------------------------
    const yearSelect = document.getElementById("yearSelect");
    const agentTypeSelect = document.getElementById("agentTypeSelect");
    const monthSelect = document.getElementById("monthSelect");
    const sectionList = document.getElementById("sectionList");
    
    const monthHeader = document.getElementById("monthHeader");
    const subHeader = document.getElementById("subHeader");
    const tableTitle = document.getElementById("tableTitle");
    const rowCount = document.getElementById("rowCount");
    
    const totalAgents = document.getElementById("totalAgents");
    const totalCustomers = document.getElementById("totalCustomers");
    
    const searchFilter = document.getElementById("searchFilter");
    const clearFiltersBtn = document.getElementById("clearFiltersBtn");
    const rm300FilterGroup = document.getElementById("rm300FilterGroup");
    const payoutStageFilter = document.getElementById("payoutStageFilter");
    const egaAwardFilterGroup = document.getElementById("egaAwardFilterGroup");
    const egaAwardFilter = document.getElementById("egaAwardFilter");
    const boxOfficeAwardFilterGroup = document.getElementById("boxOfficeAwardFilterGroup");
    const boxOfficeAwardFilter = document.getElementById("boxOfficeAwardFilter");
    const rateCardsContainer = document.getElementById("rateCardsContainer");
    
    const syncDataBtn = document.getElementById("syncDataBtn");
    const downloadPdfBtn = document.getElementById("downloadPdfBtn");
    const downloadExcelBtn = document.getElementById("downloadExcelBtn");
    const downloadTablesPdfBtn = document.getElementById("downloadTablesPdfBtn");

    const dataTable = document.getElementById("dataTable");
    const tableHeaders = document.getElementById("tableHeaders");
    // Grouping row for the Basic & NFP detail table only ("Other Commission"
    // spanning OVERRIDE / Safwan / Gan Lai Soon). Created once and inserted
    // ahead of #tableHeaders so every other report table -- which never
    // populates it -- renders exactly as before with a single header row.
    const tableGroupHeaders = document.createElement("tr");
    tableGroupHeaders.id = "tableGroupHeaders";
    tableGroupHeaders.style.display = "none";
    tableHeaders.parentElement.insertBefore(tableGroupHeaders, tableHeaders);
    const tableBody = document.getElementById("tableBody");
    const loader = document.getElementById("loader");
    const noDataView = document.getElementById("noDataView");
    const tableContainer = document.querySelector(".table-container");


    const MONTH_KEY_MAP = {
        1: "jan", 2: "feb", 3: "mac", 4: "mac", 5: "mac",
        6: "jun", 7: "jul", 8: "aug", 9: "sep", 10: "oct", 11: "nov", 12: "dec"
    };

    // Residential / Shop Lot / Commercial rates
    const TIER_RATE_TABLE = {
        internal: {
            Senior:    { jan: 3.25, feb: 3.25, mac: 3.25, jun: 4.25, jul: 4.25, aug: 4.25, sep: 4.25, oct: 4.25, nov: 4.25, dec: 4.25 },
            Executive: { jan: 3,    feb: 3,    mac: 3,    jun: 4,    jul: 4,    aug: 4,    sep: 4,    oct: 4,    nov: 4,    dec: 4    }
        },
        outsource: {
            OGM: { jan: 5,   feb: 5,   mac: 5,   jun: 6,   jul: 6,   aug: 6,   sep: 6,   oct: 6,   nov: 6,   dec: 6   },
            OUM: { jan: 4.5, feb: 4.5, mac: 4.5, jun: 5.5, jul: 5.5, aug: 5.5, sep: 5.5, oct: 5.5, nov: 5.5, dec: 5.5 },
            OSA: { jan: 4.5, feb: 4.5, mac: 4.5, jun: 5.5, jul: 5.5, aug: 5.5, sep: 5.5, oct: 5.5, nov: 5.5, dec: 5.5 }
        }
    };
    // Factory rates (base rate; agent earns base + extra per contract)
    const FACTORY_RATE_TABLE = {
        internal: {
            Senior:    { res: 2.0 },   // 2% + x
            Executive: { res: 2.0 }
        },
        outsource: {
            OGM: { res: 2.5 },         // 2.5% + x
            OUM: { res: 2.5 },
            OSA: { res: 2.5 }
        }
    };

    const INTERNAL_TIER_ORDER = ["Senior", "Executive"];
    const OUTSOURCE_TIER_ORDER = ["OGM", "OUM", "OSA"];
    const sectionConfigs = {
        internal: [
            { id: "basic_nfp", label: "Basic & Net Floor Price Commission" },
            { id: "anp", label: "ANP Commission" },
            { id: "ega_esa", label: "EGA/ESA Award" },
            { id: "production_bonus", label: "Production Bonus" },
            { id: "monthly_contest", label: "Monthly Contest" }
        ],
        outsource: [
            { id: "basic_nfp", label: "Basic & Net Floor Price Commission" },
            { id: "anp", label: "ANP Commission" },
            { id: "ega_esa", label: "EGA/ESA Award" },
            { id: "production_bonus", label: "Production Bonus" },
            { id: "monthly_contest", label: "Monthly Contest" }
        ],
        all: [
            { id: "basic_nfp", label: "Basic & Net Floor Price Commission" },
            { id: "anp", label: "ANP Commission" },
            { id: "ega_esa", label: "EGA/ESA Award" },
            { id: "production_bonus", label: "Production Bonus" },
            { id: "monthly_contest", label: "Monthly Contest" }
        ]
    };

    // -------------------------------------------------------------
    // Event Listeners Setup
    // -------------------------------------------------------------
    function initEventListeners() {
        // Dropdown changes
        yearSelect.addEventListener("change", (e) => {
            state.activeYear = e.target.value;
            saveViewState();
            fetchData();
        });
        
        agentTypeSelect.addEventListener("change", (e) => {
            state.activeAgentType = e.target.value;
            normalizeActiveSection();
            saveViewState();
            renderSectionTabs();
            renderSectionTotalCards();
            fetchData();
        });

        // Month dropdown change
        monthSelect.addEventListener("change", (e) => {
            state.activeMonth = e.target.value;
            state.egaAwardUserPicked = false;
            normalizeActiveSection();
            saveViewState();
            renderSectionTabs();
            fetchData();
        });

        // Section tab clicks
        sectionList.addEventListener("click", (e) => {
            const item = e.target.closest("li");
            if (!item) return;
            
            sectionList.querySelectorAll("li").forEach(li => li.classList.remove("active"));
            item.classList.add("active");
            
            const previousSection = state.activeSection;
            state.activeSection = item.getAttribute("data-section");
            saveViewState();
            const contestDefaulted = previousSection !== "monthly_contest"
                && defaultContestAgentTypeToAll();
            if (contestDefaulted || enforceAnpAgentTypeLock()) {
                fetchData();
            } else {
                renderActiveSection();
            }
        });

        // Data page link carries the current section's commission type so the
        // Data page opens pre-filtered to it (sections without a wired data
        // type fall back to the generic Data page).
        const dataPageLink = document.getElementById("dataPageLink");
        if (dataPageLink) {
            dataPageLink.addEventListener("click", () => {
                const sectionTypeMap = {
                    basic_nfp: "Basic Commission",
                    anp: "ANP Commission",
                    ega_esa: "EGA/ESA Award",
                    production_bonus: "Production Bonus Rate",
                    monthly_contest: "Monthly Contest"
                };
                const type = sectionTypeMap[state.activeSection];
                const params = new URLSearchParams();
                if (type) {
                    params.set("type", type);
                    params.set("agent_type", state.activeAgentType === "outsource" ? "Outsource" : "Internal");
                }
                dataPageLink.href = "/data" + (params.toString() ? "?" + params.toString() : "");
            });
        }

        // Search input (instant filtering across agent and customer)
        if (searchFilter) {
            searchFilter.addEventListener("input", (e) => {
                state.filters.search = e.target.value.toLowerCase().trim();
                renderActiveSection();
            });
        }

        // Payout Stage filter on Basic & Net Floor Price Commission. The
        // advance/balance stages start in July 2026; Referral keeps rows with
        // referral earnings so agents without referral fees are excluded.
        if (payoutStageFilter) {
            payoutStageFilter.addEventListener("change", (e) => {
                state.filters.payoutStage = e.target.value;
                renderActiveSection();
            });
        }

        // EGA/ESA Award section only: keep agents whose eligibility is an EGA
        // award or an ESA award. Early-bird labels count under their own award.
        if (egaAwardFilter) {
            egaAwardFilter.addEventListener("change", (e) => {
                state.egaAwardUserPicked = true;
                state.filters.egaAward = e.target.value;
                renderActiveSection();
            });
        }

        if (boxOfficeAwardFilter) {
            boxOfficeAwardFilter.addEventListener("change", (e) => {
                state.filters.boxOfficeAwardType = e.target.value;
                state.filters.boxOfficeAwardUserPicked = true;
                renderActiveSection();
            });
        }

        // Clear filters button
        clearFiltersBtn.addEventListener("click", () => {
            if (searchFilter) searchFilter.value = "";
            state.filters.search = "";
            if (payoutStageFilter) payoutStageFilter.value = "all";
            state.filters.payoutStage = "all";
            state.egaAwardUserPicked = true;
            if (egaAwardFilter) egaAwardFilter.value = "all";
            state.filters.egaAward = "all";
            if (boxOfficeAwardFilter) boxOfficeAwardFilter.value = "all";
            state.filters.boxOfficeAwardType = "all";
            state.filters.boxOfficeAwardUserPicked = false;
            renderActiveSection();
        });

        // Download actions
        downloadPdfBtn.addEventListener("click", () => showPdfModal());
        downloadExcelBtn.addEventListener("click", () => triggerDownload("excel"));
        // Download PDF: the Excel file as a PDF (user, 2026-10-23).
        if (downloadTablesPdfBtn) downloadTablesPdfBtn.addEventListener("click", () => triggerDownload("excel-pdf"));

        // PDF Modal handlers
        document.getElementById("pdfModalClose").addEventListener("click", closePdfModal);
        document.getElementById("pdfCloseBtn").addEventListener("click", closePdfModal);
        document.getElementById("pdfDownloadBtn").addEventListener("click", () => triggerDownload("pdf"));

        // Close modal when clicking outside
        document.getElementById("pdfModal").addEventListener("click", (e) => {
            if (e.target.id === "pdfModal") closePdfModal();
        });

        // Referral editor handlers
        const referralModal = document.getElementById("referralModal");
        if (referralModal) {
            document.getElementById("referralModalClose").addEventListener("click", closeReferralModal);
            document.getElementById("referralCancelBtn").addEventListener("click", closeReferralModal);
            document.getElementById("payoutApprovalClose").addEventListener("click", closePayoutApprovalModal);
            document.getElementById("payoutApprovalCancelBtn").addEventListener("click", closePayoutApprovalModal);
            document.getElementById("payoutApprovalActionBtn").addEventListener("click", payoutApprovalAction);
            document.getElementById("payoutApprovalConfirmInput").addEventListener("input", payoutApprovalConfirmReady);
            document.getElementById("referralSaveBtn").addEventListener("click", saveReferralModal);
            referralModal.addEventListener("click", (e) => {
                if (e.target.id === "referralModal") closeReferralModal();
            });
            ["referralNameInput", "referralRateInput"].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.addEventListener("input", referralFeePreview);
            });
            document.getElementById("referralRateInput").addEventListener("keydown", (e) => {
                if (e.key === "Enter") saveReferralModal();
            });
        }

        // Sync cache action
        if (syncDataBtn) {
            syncDataBtn.addEventListener("click", async () => {
                syncDataBtn.disabled = true;
                const originalText = syncDataBtn.innerHTML;
                syncDataBtn.innerHTML = originalText.replace("Sync Data", "Syncing...");
                showLoader(true);
                
                try {
                    const res = await fetch("/api/cache/clear", { method: "POST" });
                    if (!res.ok) throw new Error("Failed to clear cache");
                    
                    // Trigger a data reload. Since clear/prefetch starts in background,
                    // we reload to let the user see the loader while the backend fetches data.
                    await fetchData();
                } catch (err) {
                    alert(`Sync error: ${err.message}`);
                } finally {
                    syncDataBtn.disabled = false;
                    syncDataBtn.innerHTML = originalText;
                }
            });
        }
    }

    // -------------------------------------------------------------
    // Page Tab/Section Builders
    // -------------------------------------------------------------
    function renderSectionTabs() {
        sectionList.innerHTML = "";
        let configs = [...sectionConfigs[state.activeAgentType]];
        
        if (!hasContestData(state.activeMonth)) {
            configs = configs.filter(cfg => cfg.id !== "monthly_contest");
        }
        
        configs.forEach(cfg => {
            const li = document.createElement("li");
            li.setAttribute("data-section", cfg.id);
            if (cfg.id === state.activeSection) {
                li.classList.add("active");
            }
            
            li.innerHTML = `
                <span class="bullet"></span>
                <span class="label-text">${cfg.label}</span>
            `;
            sectionList.appendChild(li);
        });
    }

    function updateHeaders() {
        const monthOption = monthSelect.querySelector(`option[value="${state.activeMonth}"]`);
        const monthLabel = monthOption ? monthOption.textContent : "";
        const agentTypeLabel = state.activeAgentType === "all" ? "All Agents" : (state.activeAgentType === "internal" ? "Internal Agents" : "Outsource Agents");
        
        monthHeader.textContent = monthLabel;
        subHeader.textContent = `${agentTypeLabel} Commission Summary`;
        
        const currentConfig = sectionConfigs[state.activeAgentType].find(s => s.id === state.activeSection);
        if (state.activeSection === "basic_nfp") {
            tableTitle.textContent = "Basic & Net Floor Price Commission";
        } else if (state.activeSection === "monthly_contest") {
            tableTitle.textContent = `${monthLabel} Monthly Contest`;
        } else {
            tableTitle.textContent = currentConfig ? currentConfig.label : "";
        }
    }

    function getCommissionCacheKey() {
        // v5: v4 payloads predate "agent_role_history", so a returning browser
        // would fall back to the report-month role on every agent hover for up
        // to six hours -- silently wrong for invoices that predate a role
        // change. (v4 did the same for "agent_roles", v3 for "system_details".)
        return `commission_api_cache_v7:${state.activeYear}:${state.activeMonth}:${state.activeAgentType}`;
    }

    function loadCachedCommissionPayload() {
        try {
            const raw = localStorage.getItem(getCommissionCacheKey());
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || !parsed.payload) return null;
            const age = Date.now() - Number(parsed.updatedAt || 0);
            if (Number.isFinite(age) && age > 6 * 60 * 60 * 1000) return null;
            return parsed.payload;
        } catch (_) {
            return null;
        }
    }

    function saveCachedCommissionPayload(payload) {
        try {
            localStorage.setItem(getCommissionCacheKey(), JSON.stringify({
                updatedAt: Date.now(),
                payload
            }));
        } catch (err) {
            console.warn("Failed to persist commission payload cache", err);
        }
    }

    // The server regenerates a random boot id every time it starts (e.g. after
    // a code fix is deployed and the process is restarted). If that id doesn't
    // match what we last saw, our localStorage commission cache was computed
    // by the old process and is stale — drop it so we hit the network instead
    // of showing outdated numbers.
    async function invalidateStaleCommissionCacheOnServerRestart() {
        try {
            const res = await fetch("/api/boot-id");
            if (!res.ok) return;
            const data = await res.json();
            const bootId = data && data.boot_id;
            if (!bootId) return;
            const storedBootId = localStorage.getItem("dashboard_server_boot_id");
            if (storedBootId !== bootId) {
                // Version-agnostic on purpose: pinning the prefix to one cache
                // version silently stops the eviction the day the version is
                // bumped, and leaves the superseded entries behind forever.
                Object.keys(localStorage)
                    .filter(k => k.startsWith("commission_api_cache_"))
                    .forEach(k => localStorage.removeItem(k));
                localStorage.setItem("dashboard_server_boot_id", bootId);
            }
        } catch (_) {
            // A network hiccup on this check shouldn't block the app from loading.
        }
    }

    function hydrateSpecialCaseState(data) {
        state.specialCaseRowRefs.clear();
        state.specialCasePairs = [];

        const nfpSection = data.sections ? data.sections.basic_nfp : null;
        if (!nfpSection || !nfpSection.rows || !nfpSection.headers) return;

        const headers = nfpSection.headers;
        const rows = nfpSection.rows;
        const scRows = [];
        rows.forEach(r => {
            if (r.length > headers.length) {
                const rawDataStr = r[r.length - 1];
                try {
                    const scData = JSON.parse(rawDataStr);
                    if (scData && scData.agent && scData.customer) {
                        r.specialCaseData = scData;
                        state.specialCaseRowRefs.add(r);
                        scRows.push(r);
                    }
                } catch (_) {}
            }
        });

        const paired = new Set();
        for (let i = 0; i < scRows.length; i++) {
            const row1 = scRows[i];
            if (paired.has(row1)) continue;
            for (let j = i + 1; j < scRows.length; j++) {
                const row2 = scRows[j];
                if (paired.has(row2)) continue;
                if (JSON.stringify(row1.specialCaseData) === JSON.stringify(row2.specialCaseData)) {
                    state.specialCasePairs.push([row1, row2]);
                    paired.add(row1);
                    paired.add(row2);
                    break;
                }
            }
            // A case that restated only one commission row has no partner. It
            // still needs a group of its own, or it cannot be opened or deleted
            // after a reload -- same as the cold-load path in fetchData().
            if (!paired.has(row1)) {
                state.specialCasePairs.push([row1]);
                paired.add(row1);
            }
        }
        foldSpecialCaseRows();
    }

    // Safwan (RM) shows after Gan Lai Soon (user, 2026-10-23). The server
    // keeps its own order -- its code reads these rows by position -- so the
    // swap is made here, once, on every table carrying both columns, before
    // anything looks a column up by name. Only a table still in the server's
    // order is swapped, so a cached, already-swapped payload is left alone; a
    // row shared between two tables is moved only once.
    function moveSafwanAfterGanLaiSoon(data) {
        const done = new WeakSet();
        const walk = (o) => {
            if (!o || typeof o !== "object") return;
            if (Array.isArray(o)) { o.forEach(walk); return; }
            if (Array.isArray(o.headers) && Array.isArray(o.rows)) {
                const si = o.headers.indexOf("Safwan (RM)");
                const gi = o.headers.indexOf("Gan Lai Soon");
                if (si !== -1 && gi !== -1 && si < gi) {
                    const order = o.headers.map((_, i) => i);
                    order.splice(si, 1);
                    order.splice(order.indexOf(gi) + 1, 0, si);
                    const reorder = (arr) => order.map(i => arr[i]).concat(arr.slice(o.headers.length));
                    o.rows.forEach(r => {
                        if (!Array.isArray(r) || done.has(r)) return;
                        const moved = reorder(r);
                        moved.forEach((v, i) => { r[i] = v; });
                        done.add(r);
                    });
                    o.headers = reorder(o.headers);
                }
            }
            Object.keys(o).forEach(k => { if (k !== "rows" && k !== "headers") walk(o[k]); });
        };
        walk(data && data.sections);
    }

    async function applyCommissionPayload(data, { persistCache = false } = {}) {
        moveSafwanAfterGanLaiSoon(data);
        ensureSummaryReferralFee(data);
        sortSectionsByAgentName(data);
        state.rawData = data;
        if (data && data.agent_ics && typeof data.agent_ics === "object") {
            agentIcMap = Object.assign({}, agentIcMap, data.agent_ics);
        }
        hydrateSpecialCaseState(data);

        // Don't block first paint on the rate lookup.
        void loadFactoryRates();

        totalAgents.textContent = data.summary?.total_agents ?? "0";
        totalCustomers.textContent = data.summary?.total_customers ?? "0";

        if (persistCache) {
            saveCachedCommissionPayload(data);
        }

        renderActiveSection();
    }

    /** Re-read the role maps for the selected month and re-render if they
     *  changed. Cheap enough to run on every cache-rendered load, and it is
     *  what makes a Data page role edit show up in the report immediately
     *  instead of whenever the payload cache happens to expire. */
    async function refreshAgentRoleMaps() {
        if (!state.rawData) return;
        try {
            const res = await fetch(`/api/agent-role-maps?year=${encodeURIComponent(state.activeYear)}`
                                  + `&month=${encodeURIComponent(state.activeMonth)}`);
            if (!res.ok) return;
            const maps = await res.json();
            if (!maps || maps.error || !state.rawData) return;
            if (maps.agent_ics && typeof maps.agent_ics === "object") {
                agentIcMap = Object.assign({}, agentIcMap, maps.agent_ics);
                state.rawData.agent_ics = maps.agent_ics;
            }
            const changed =
                JSON.stringify(state.rawData.agent_roles || null) !== JSON.stringify(maps.agent_roles || null) ||
                JSON.stringify(state.rawData.agent_role_history || null) !== JSON.stringify(maps.agent_role_history || null);
            if (!changed) return;
            state.rawData.agent_roles = maps.agent_roles;
            state.rawData.agent_role_history = maps.agent_role_history;
            renderActiveSection();
        } catch (_) {
            // Stale roles are a display nuisance, not a reason to fail the page.
        }
    }

    function normalizeApiErrorMessage(message) {
        const text = String(message || "").trim();
        const lower = text.toLowerCase();
        if (
            lower.includes("winerror 10061") ||
            lower.includes("connection refused") ||
            lower.includes("urlopen error")
        ) {
            return "Unable to reach PG Proxy. Check the proxy/server connection and try again.";
        }
        if (lower.includes("traceback (most recent call last):")) {
            return "Dashboard request failed. Check dashboard.log for details.";
        }
        if (lower.includes("timed out") || lower.includes("timeout")) {
            return "The dashboard request timed out. Please try again in a moment.";
        }
        return text || "Dashboard request failed.";
    }

    // Fetches and parses one agent-type's commission payload. Throws a
    // normalized Error on any HTTP/JSON failure.
    async function fetchCommissionJson(agentType) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        let res;
        try {
            res = await fetch(`/api/commission?year=${state.activeYear}&month=${state.activeMonth}&agent_type=${agentType}`, {
                signal: ctrl.signal,
            });
        } catch (err) {
            if (err && err.name === "AbortError") {
                const readyErr = new Error("Commission data is still being prepared.");
                readyErr.code = "NOT_READY";
                throw readyErr;
            }
            throw err;
        } finally {
            clearTimeout(timer);
        }
        const text = await res.text();
        if (!res.ok) {
            let errMsg = `Server error (HTTP ${res.status})`;
            try {
                const errData = JSON.parse(text);
                errMsg = errData.error || errMsg;
            } catch (_) {
                const stripped = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
                errMsg = stripped || errMsg;
            }
            throw new Error(normalizeApiErrorMessage(errMsg));
        }
        try {
            const data = JSON.parse(text);
            if (data && data.ready === false) {
                const err = new Error(data.message || "Commission data is still being prepared.");
                err.code = "NOT_READY";
                throw err;
            }
            return data;
        } catch (jsonErr) {
            if (jsonErr && jsonErr.code === "NOT_READY") throw jsonErr;
            console.error("JSON parsing failed. Raw response text was:", text);
            console.error("Parse error was:", jsonErr);
            throw new Error("Server returned invalid JSON. Check the server console for errors.");
        }
    }

    // Merges two same-shaped {headers, rows} sections into one by unioning
    // their headers (order preserved, Internal's ordering first) and padding
    // each side's rows with "-" for columns only the other side has. Any
    // trailing elements past headers.length (special-case JSON blobs) are
    // preserved so hydrateSpecialCaseState keeps working on the merged rows.
    // `headerAlias`, if given, maps a raw header name to a display name before
    // union'ing, so e.g. Internal's "Count of Customer" and Outsource's
    // "Total Invoice" can be treated as the same column instead of two.
    function unionMergeSections(sectionA, sectionB, headerAlias) {
        const alias = headerAlias || (h => h);
        const parts = [sectionA, sectionB].filter(s => s && s.headers && s.rows);
        if (parts.length === 0) return { headers: [], rows: [] };
        // A column only one side has goes where that side keeps it -- directly
        // after the column it follows there -- not on the end of the table.
        // Outsource's "Gan Lai Soon" sits between "Safwan (RM)" and "Referral
        // Name"; appending it instead stranded it past Remarks, which broke the
        // "Other Commission" group header (see renderTable): that scan collects
        // a contiguous run, so it produced one group over OVERRIDE + Safwan and
        // a second, orphaned one over Gan Lai Soon at the far right.
        const unionHeaders = [];
        parts.forEach(s => {
            let anchor = -1;   // where this part's previous column landed
            s.headers.forEach(h => {
                const ah = alias(h);
                const at = unionHeaders.indexOf(ah);
                if (at !== -1) {
                    anchor = at;
                    return;
                }
                anchor += 1;
                unionHeaders.splice(anchor, 0, ah);
            });
        });
        // Rows go second section first: callers pass (Internal, Outsource),
        // and an agent listed under both shows the Outsource block first once
        // sortSectionsByAgentName (a stable sort) puts the table in A-Z order.
        const rows = [];
        [...parts].reverse().forEach(s => {
            const idxMap = s.headers.map(h => unionHeaders.indexOf(alias(h)));
            s.rows.forEach(r => {
                const newRow = new Array(unionHeaders.length).fill("-");
                idxMap.forEach((ui, oi) => { newRow[ui] = r[oi]; });
                for (let extra = s.headers.length; extra < r.length; extra++) newRow.push(r[extra]);
                rows.push(newRow);
            });
        });
        return { headers: unionHeaders, rows };
    }

    // Internal's "Count of Customer" and Outsource's "Total Invoice" mean the
    // same thing (invoice/customer count per agent) — merge them into one
    // "Total Invoices" column instead of showing both side by side.
    function agentSummaryHeaderAlias(h) {
        const n = String(h || "").toLowerCase().trim();
        if (n === "count of customer" || n === "total invoice") return "Total Invoices";
        return h;
    }

    // Sums the "Referral Fee" column of basic_nfp per agent (excluding
    // Total/Summary/Grand rows), so it can be attached to agent_summary,
    // which doesn't carry Referral Fee from the backend.
    function computeReferralFeeByAgent(basicNfpSection) {
        const map = new Map();
        if (!basicNfpSection || !basicNfpSection.headers || !basicNfpSection.rows) return map;
        const headers = basicNfpSection.headers;
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const referralFeeIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral fee");
        if (agentIdx === -1 || referralFeeIdx === -1) return map;
        let cur = "";
        basicNfpSection.rows.forEach(r => {
            const v = r[agentIdx] ? String(r[agentIdx]).trim() : "";
            if (v) cur = v;
            const nameLower = cur.toLowerCase();
            if (!cur || nameLower.includes("total") || nameLower.includes("summary") || nameLower.includes("grand")) return;
            const fee = parseMoneyValue(r[referralFeeIdx]);
            if (fee) map.set(nameLower, (map.get(nameLower) || 0) + fee);
        });
        return map;
    }

    // Summary Agent Commission shows a Referral Fee column after Other
    // Commission in every view (2026-10-21). The All view's merge adds it
    // already; a single Internal or Outsource payload gets it here, from the
    // same detail rows. Idempotent, so a cached payload is left as it is.
    function ensureSummaryReferralFee(data) {
        const sections = data && data.sections;
        const summary = sections && sections.agent_summary;
        if (!summary || !Array.isArray(summary.headers) || !Array.isArray(summary.rows)) return;
        if (summary.headers.some(h => String(h).toLowerCase().trim() === "referral fee")) return;
        sections.agent_summary = addReferralFeeColumn(summary, computeReferralFeeByAgent(sections.basic_nfp));
    }

    // Appends a "Referral Fee" column to agent_summary, placing each agent's
    // total on the first row of that agent's block (blank elsewhere) — the
    // same convention the backend already uses for the "Agent" column itself,
    // so renderAgentSummaryInline's existing group-rowspan logic applies to it
    // unchanged, and summing the column once per agent (not per row) is safe.
    function addReferralFeeColumn(agentSummarySection, referralFeeByAgent) {
        const headers = [...agentSummarySection.headers, "Referral Fee"];
        const agentIdx = agentSummarySection.headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const rows = agentSummarySection.rows.map(r => {
            const rawAgentCell = agentIdx !== -1 && r[agentIdx] ? String(r[agentIdx]).trim() : "";
            let feeCell = "-";
            if (rawAgentCell) {
                const nameLower = rawAgentCell.toLowerCase();
                if (!nameLower.includes("total") && !nameLower.includes("summary") && !nameLower.includes("grand")) {
                    const total = referralFeeByAgent.get(nameLower) || 0;
                    feeCell = total ? total.toFixed(2) : "-";
                }
            }
            return [...r, feeCell];
        });
        return { headers, rows };
    }

    // Builds a lowercased-agent-name -> "internal"|"outsource" lookup from the
    // two source payloads (before merging), so rows in the combined "All"
    // table can be colored by their true origin instead of guessing a tier
    // from the agent's name (which risks misclassifying a mixed set).
    function buildAgentTypeMap(internalData, outsourceData) {
        const map = {};
        function addNames(payload, type) {
            const sections = payload?.sections;
            if (!sections) return;
            ["basic_nfp", "anp", "agent_summary"].forEach(key => {
                const sec = sections[key];
                if (!sec || !sec.headers || !sec.rows) return;
                const agentIdx = sec.headers.findIndex(h => h.toLowerCase().trim() === "agent");
                if (agentIdx === -1) return;
                let cur = "";
                sec.rows.forEach(r => {
                    const v = r[agentIdx] ? String(r[agentIdx]).trim() : "";
                    if (v) cur = v;
                    const nameLower = cur.toLowerCase();
                    if (!cur || nameLower.includes("total") || nameLower.includes("summary") || nameLower.includes("grand")) return;
                    map[nameLower] = type;
                });
            });
        }
        addNames(internalData, "internal");
        addNames(outsourceData, "outsource");
        return map;
    }

    function mergeEgaEsaSections(internalEga, outsourceEga) {
        if (!internalEga && !outsourceEga) return null;
        const egaHdr = "EGA - HANOI\nBalance to Qualify\n(600K/720K EP Point Till 30Jun)";
        const esaHdr = "ESA - CHONGQING\nBalance to Qualify\n(1.3M/1.56M EP Point Till 31Dec)";
        return {
            headers_t1: internalEga?.headers_t1 || outsourceEga?.headers_t1 || ["Agent Name", "Customer Count", "Accumulated Sales Price", "Accumulated EP Point", egaHdr, esaHdr],
            // Outsource rows first, so the same agent's Outsource block leads
            // after the A-Z sort (see unionMergeSections).
            rows_t1: [...(outsourceEga?.rows_t1 || []), ...(internalEga?.rows_t1 || [])],
            headers_t2: internalEga?.headers_t2 || outsourceEga?.headers_t2 || ["Agent Name", "Customer Name", "Invoice Date", "1st Payment Date", "Sales Price", "Accumulated EP Point", egaHdr, esaHdr],
            rows_t2: [...(outsourceEga?.rows_t2 || []), ...(internalEga?.rows_t2 || [])]
        };
    }

    function mergeProductionBonusSections(internalPb, outsourcePb) {
        if (!internalPb && !outsourcePb) return outsourcePb || internalPb || null;
        const outHeaders = outsourcePb?.headers_oum || [];
        const intHeaders = internalPb?.headers_oum || [];
        const outRows = outsourcePb?.rows_oum || [];
        const intRowsRaw = internalPb?.rows_oum || [];
        // When both Outsource (6-col) and Internal (5-col) rows exist, map
        // Internal rows into Outsource's column layout so All Agents stays aligned.
        let intRowsAligned = intRowsRaw;
        if (outHeaders.length && intHeaders.length && outHeaders.length !== intHeaders.length) {
            const idx = (hs, needle) => hs.findIndex(h => String(h || "").toLowerCase().includes(needle));
            const iName = Math.max(0, idx(intHeaders, "agent"));
            const iColl = idx(intHeaders, "collected");
            const iBonus = idx(intHeaders, "production bonus");
            intRowsAligned = intRowsRaw.map(r => outHeaders.map(h => {
                const hl = String(h || "").toLowerCase();
                if (hl.includes("personal")) return "-";
                if (hl.includes("name") || hl.includes("agent")) return r[iName] ?? "-";
                if (hl.includes("team total") || hl.includes("collected")) return iColl !== -1 ? (r[iColl] ?? "-") : "-";
                if (hl.includes("qualified")) return "Yes";
                if (hl.includes("production bonus") || hl.includes("bonus")) return iBonus !== -1 ? (r[iBonus] ?? "-") : "-";
                return "-";
            }));
        }
        return {
            headers_oum: (outHeaders.length ? outHeaders : intHeaders) || ["Agent", "Total Sales", "Status", "Bonus Amount"],
            // Outsource rows first, as in mergeEgaEsaSections.
            rows_oum: [...outRows, ...intRowsAligned],
            headers_ogm: outsourcePb?.headers_ogm || internalPb?.headers_ogm || ["Agent", "Total Sales", "Status", "Bonus Amount"],
            rows_ogm: [...(outsourcePb?.rows_ogm || []), ...(internalPb?.rows_ogm || [])],
            headers_detail: (outsourcePb?.headers_detail?.length ? outsourcePb.headers_detail : internalPb?.headers_detail) || ["Agent", "Customer", "Sales Price"],
            rows_detail: [...(outsourcePb?.rows_detail || []), ...(internalPb?.rows_detail || [])],
            oum_members: Object.assign({}, internalPb?.oum_members || {}, outsourcePb?.oum_members || {}),
        };
    }

    // Combines an Internal and an Outsource commission payload into one
    // payload for the "All Agents" view.
    // Customer -> invoice system details, combined across both agent types.
    // Each side is keyed by lowercased customer name; an invoice present in
    // both payloads is kept once so a customer never lists it twice.
    function mergeSystemDetails(a, b) {
        const merged = {};
        [a, b].forEach(map => {
            Object.keys(map || {}).forEach(key => {
                const list = merged[key] || (merged[key] = []);
                (map[key] || []).forEach(entry => {
                    const dup = entry && entry.invoice
                        && list.some(e => e.invoice === entry.invoice);
                    if (!dup) list.push(entry);
                });
            });
        });
        return merged;
    }

    function mergeCustomerInvoices(a, b) {
        const merged = {};
        [a, b].forEach(map => Object.keys(map || {}).forEach(k => {
            const list = merged[k] || (merged[k] = []);
            (map[k] || []).forEach(inv => { if (!list.includes(inv)) list.push(inv); });
        }));
        return merged;
    }

    function mergeCommissionPayloads(internalData, outsourceData) {
        const basicNfp = unionMergeSections(internalData?.sections?.basic_nfp, outsourceData?.sections?.basic_nfp);
        // unionMergeSections rebuilds the section as bare {headers, rows}, so
        // anything else it carried is lost unless re-attached. Without this the
        // Customer hover has no data under "All Agents", and the Balance Payout
        // filter silently falls back to the column that holds the 100% date.
        basicNfp.system_details = mergeSystemDetails(
            internalData?.sections?.basic_nfp?.system_details,
            outsourceData?.sections?.basic_nfp?.system_details
        );
        basicNfp.payout_policies = mergeSystemDetails(
            internalData?.sections?.basic_nfp?.payout_policies,
            outsourceData?.sections?.basic_nfp?.payout_policies
        );
        basicNfp.special_case = unionMergeSections(
            internalData?.sections?.basic_nfp?.special_case,
            outsourceData?.sections?.basic_nfp?.special_case
        );
        basicNfp.special_case.customers = Object.assign({},
            internalData?.sections?.basic_nfp?.special_case?.customers,
            outsourceData?.sections?.basic_nfp?.special_case?.customers);
        const agentSummaryMerged = unionMergeSections(internalData?.sections?.agent_summary, outsourceData?.sections?.agent_summary, agentSummaryHeaderAlias);
        const referralFeeByAgent = computeReferralFeeByAgent(basicNfp);
        return {
            summary: {
                total_agents: (parseInt(internalData?.summary?.total_agents, 10) || 0) + (parseInt(outsourceData?.summary?.total_agents, 10) || 0),
                total_customers: (parseInt(internalData?.summary?.total_customers, 10) || 0) + (parseInt(outsourceData?.summary?.total_customers, 10) || 0)
            },
            sections: {
                basic_nfp: basicNfp,
                anp: Object.assign(
                    unionMergeSections(internalData?.sections?.anp, outsourceData?.sections?.anp),
                    // Re-attached: unionMergeSections keeps only headers/rows.
                    { customer_invoices: mergeCustomerInvoices(
                        internalData?.sections?.anp?.customer_invoices,
                        outsourceData?.sections?.anp?.customer_invoices) }),
                agent_summary: addReferralFeeColumn(agentSummaryMerged, referralFeeByAgent),
                ega_esa: mergeEgaEsaSections(internalData?.sections?.ega_esa, outsourceData?.sections?.ega_esa),
                production_bonus: mergeProductionBonusSections(internalData?.sections?.production_bonus, outsourceData?.sections?.production_bonus),
                monthly_contest: outsourceData?.sections?.monthly_contest || internalData?.sections?.monthly_contest
            },
            agentTypeMap: buildAgentTypeMap(internalData, outsourceData),
            // Both maps are identical on either response -- they are keyed by
            // agent and cover every type -- but have to be re-attached
            // explicitly, since this object is rebuilt from scratch and would
            // otherwise drop them. Losing agent_role_history here is invisible
            // except that every agent-name hover in the combined view reports
            // "no role", which is exactly what happened.
            agent_roles: internalData?.agent_roles || outsourceData?.agent_roles || null,
            agent_role_history: internalData?.agent_role_history || outsourceData?.agent_role_history || null,
            agent_ics: Object.assign({}, outsourceData?.agent_ics || {}, internalData?.agent_ics || {})
        };
    }

    async function fetchCommissionDataForSelection() {
        if (state.activeAgentType === "all") {
            const [internalData, outsourceData] = await Promise.all([
                fetchCommissionJson("internal"),
                fetchCommissionJson("outsource")
            ]);
            return mergeCommissionPayloads(internalData, outsourceData);
        }
        return fetchCommissionJson(state.activeAgentType);
    }

    async function fetchCommissionDataUntilReady({ retries = 60, pauseMs = 1000, onWaiting } = {}) {
        let lastErr;
        for (let attempt = 0; attempt <= retries; attempt++) {
            try {
                return await fetchCommissionDataForSelection();
            } catch (err) {
                lastErr = err;
                if (err.code !== "NOT_READY" || attempt === retries) throw err;
                if (typeof onWaiting === "function") onWaiting(err.message);
                await new Promise(resolve => setTimeout(resolve, pauseMs));
            }
        }
        throw lastErr;
    }

    async function fetchCommissionPayload({ showErrors = true, persistCache = true } = {}) {
        const requestToken = ++commissionFetchToken;
        try {
            const data = await fetchCommissionDataUntilReady({
                onWaiting: showErrors ? () => showPreparingCommission() : undefined,
            });
            if (requestToken !== commissionFetchToken) return;
            noDataView.classList.add("hidden");
            await applyCommissionPayload(data, { persistCache });
        } catch (err) {
            if (requestToken !== commissionFetchToken) return;
            if (showErrors) {
                console.error(err);
                alert(`Error: ${err.message}`);
            } else {
                console.warn("Background commission refresh failed:", err);
            }
        } finally {
            if (requestToken === commissionFetchToken && showErrors) {
                showLoader(false);
            }
        }
    }

    // An open report reloads itself when its figures change on the server --
    // a rate, rule, role, special case or profit sharing rate saved on the Data
    // page, from this browser or any other. The server rebuilds in a few
    // seconds (see clear_commission_cache in app.py); this picks the result up
    // without anyone pressing refresh. It waits for the rebuild to finish, and
    // never reloads under an open editor, so a half-typed entry is not lost.
    let lastDataVersion = null;
    async function pollDataVersion() {
        if (document.hidden || !state.rawData) return;
        try {
            const res = await fetch("/api/data-version");
            if (!res.ok) return;
            const v = await res.json();
            if (lastDataVersion === null) { lastDataVersion = v.version; return; }
            if (v.version === lastDataVersion || v.rebuilding || commissionRefreshInFlight) return;
            const editorOpen = [...document.querySelectorAll(".modal")]
                .some(m => !m.classList.contains("hidden") && m.style.display !== "none");
            if (editorOpen) return;
            lastDataVersion = v.version;
            commissionRefreshInFlight = true;
            try {
                await loadFactoryRates();
                await fetchCommissionPayload({ showErrors: false, persistCache: true });
            } finally {
                commissionRefreshInFlight = false;
            }
        } catch (_) {
            // A missed poll is harmless; the next one tries again.
        }
    }
    setInterval(pollDataVersion, 5000);

    // -------------------------------------------------------------
    // Data Loading & API Calls
    // -------------------------------------------------------------
    async function fetchData() {
        commissionFetchToken += 1;
        const cachedPayload = loadCachedCommissionPayload();
        if (cachedPayload) {
            showLoader(false);
            noDataView.classList.add("hidden");
            await applyCommissionPayload(cachedPayload, { persistCache: false });
            // A cached payload carries the roles as they stood when it was
            // saved -- up to six hours ago, and from before any Data page edit
            // made since. Roles are cheap and are edited without rebuilding
            // commissions, so re-read them rather than showing a stale answer;
            // the full refresh below is silent, so it cannot be relied on to
            // correct this.
            void refreshAgentRoleMaps();
            if (!commissionRefreshInFlight) {
                commissionRefreshInFlight = true;
                void fetchCommissionPayload({ showErrors: false, persistCache: true }).finally(() => {
                    commissionRefreshInFlight = false;
                });
            }
            return;
        }

        showPreparingCommission();

        try {
            const data = await fetchCommissionDataUntilReady({
                onWaiting: () => showPreparingCommission(),
            });
            noDataView.classList.add("hidden");
            moveSafwanAfterGanLaiSoon(data);
            ensureSummaryReferralFee(data);
            sortSectionsByAgentName(data);
            state.rawData = data;
            await loadFactoryRates();
            
            // Reconstruct Special Cases from backend-injected rows
            state.specialCaseRowRefs.clear();
            state.specialCasePairs = [];

            const nfpSection = data.sections ? data.sections.basic_nfp : null;
            if (nfpSection && nfpSection.rows && nfpSection.headers) {
                const headers = nfpSection.headers;
                const rows = nfpSection.rows;
                const scRows = [];
                rows.forEach(r => {
                    if (r.length > headers.length) {
                        const rawDataStr = r[r.length - 1];
                        try {
                            const scData = JSON.parse(rawDataStr);
                            if (scData && scData.agent && scData.customer) {
                                r.specialCaseData = scData;
                                state.specialCaseRowRefs.add(r);
                                scRows.push(r);
                            }
                        } catch (_) {}
                    }
                });
                
                const paired = new Set();
                for (let i = 0; i < scRows.length; i++) {
                    const row1 = scRows[i];
                    if (paired.has(row1)) continue;
                    for (let j = i + 1; j < scRows.length; j++) {
                        const row2 = scRows[j];
                        if (paired.has(row2)) continue;
                        
                        if (JSON.stringify(row1.specialCaseData) === JSON.stringify(row2.specialCaseData)) {
                            state.specialCasePairs.push([row1, row2]);
                            paired.add(row1);
                            paired.add(row2);
                            break;
                        }
                    }
                    // A case that replaced only one commission row has no
                    // partner. It still needs a group of its own, or it would be
                    // un-editable and un-deletable after a reload.
                    if (!paired.has(row1)) {
                        state.specialCasePairs.push([row1]);
                        paired.add(row1);
                    }
                }
                foldSpecialCaseRows();
            }

            // Populate KPI totals
            totalAgents.textContent = data.summary.total_agents;
            totalCustomers.textContent = data.summary.total_customers;
            saveCachedCommissionPayload(data);

            // Render active section
            showLoader(false);
            renderActiveSection();

        } catch (err) {
            console.error(err);
            alert(`Error: ${err.message}`);
            showLoader(false);
        }
    }

    // Which agent-type buckets were read in full for the month on screen. A
    // save replaces a whole bucket, so a bucket that failed to load must never
    // be written back -- it would be saved as empty and wipe its rates.
    let factoryBucketsLoaded = new Set();

    async function fetchFactoryBucket(agentType) {
        const res = await fetch(`/api/factory-rates?year=${state.activeYear}&month=${state.activeMonth}&agent_type=${agentType}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = await res.json();
        if (!Array.isArray(rows)) throw new Error("not a list");
        // Remember where each rate came from, for an agent the All Agents
        // view cannot place by name.
        rows.forEach(r => { r._bucket = agentType; });
        return rows;
    }

    async function loadFactoryRates() {
        factoryBucketsLoaded = new Set();
        // The All Agents view shows internal and outsource factory jobs side by
        // side, so it needs both buckets. It used to load neither: every
        // factory cell read as unset, and a rate entered there was filed under
        // "all", which the commission report never reads.
        const types = state.activeAgentType === "all" ? ["internal", "outsource"] : [state.activeAgentType];
        const loaded = [];
        await Promise.all(types.map(async (t) => {
            try {
                loaded.push(...await fetchFactoryBucket(t));
                factoryBucketsLoaded.add(t);
            } catch (err) {
                console.error(`Error loading ${t} profit sharing rates:`, err);
            }
        }));
        state.factoryRates = loaded;
    }

    function setSpecialCaseModalMode(mode) {
        state.specialCaseMode = mode;
        const isCustomerMode = mode === "customer";
        const modalAgentCustomerDisplayRow = document.getElementById("modalAgentCustomerDisplayRow");
        if (modalSelectionGroupRow) modalSelectionGroupRow.classList.toggle("hidden", !isCustomerMode);
        if (modalAgentCustomerDisplayRow) modalAgentCustomerDisplayRow.classList.toggle("hidden", isCustomerMode);
        // Package Type shares a row with Agent and Customer: the name boxes
        // for a row's case, the two dropdowns for a customer case.
        const modalPackageTypeRow = document.getElementById("modalPackageTypeRow");
        const packageHome = isCustomerMode ? modalSelectionGroupRow : modalAgentCustomerDisplayRow;
        if (modalPackageTypeRow && packageHome) packageHome.appendChild(modalPackageTypeRow);
        if (modalProfitSharingRow) modalProfitSharingRow.classList.remove("hidden");
        if (previewProfitSharingRow) previewProfitSharingRow.classList.remove("hidden");
        // The Restated Total / Invoice Number pair only makes sense for a
        // hand-added customer -- a standard case restates an existing row that
        // already has its own real invoice/dates.
        if (modalRestatementRow) modalRestatementRow.classList.toggle("hidden", !isCustomerMode);
        if (!isCustomerMode) {
            state.selectedSpecialCaseAgent = "";
            state.selectedSpecialCaseCustomer = "";
            state.customerInvoices = [];
            state.restatementPlacement = null;
            if (modalInvoiceNumberRow) modalInvoiceNumberRow.classList.add("hidden");
            if (modalRestatementPreviewRow) modalRestatementPreviewRow.classList.add("hidden");
        }
        if (modalAgentName) modalAgentName.disabled = true;
        if (modalCustomerName) modalCustomerName.disabled = true;
        if (modalSalesPrice) modalSalesPrice.disabled = true;
        if (modalPackageType) modalPackageType.disabled = true;
        if (modalSystemPrice) modalSystemPrice.disabled = true;
        if (modalBaselineRate) modalBaselineRate.disabled = true;
        if (modalOrigBasicComm) modalOrigBasicComm.disabled = true;
        if (modalOrigNfpComm) modalOrigNfpComm.disabled = true;
    }

    function getDefaultBasicRateForPackage(pkg, agentName = "") {
        const packageName = String(pkg || "").toLowerCase();
        if (packageName.includes("factory")) {
            return state.activeAgentType === "internal" ? 2.0 : 2.5;
        }
        const tier = getAgentTier(agentName);
        if (tier) {
            const tierRate = getBasicRateForTier(tier);
            if (Number.isFinite(tierRate)) {
                return tierRate;
            }
        }
        return state.activeAgentType === "internal" ? 3.0 : 4.5;
    }

    function findCurrentBasicNfpRowByCustomer(customerName, agentName = "") {
        const section = state.rawData?.sections?.basic_nfp;
        if (!section || !Array.isArray(section.rows) || !Array.isArray(section.headers)) return null;
        const headers = section.headers;
        const rows = section.rows;
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const customerIdx = headers.findIndex(h => h.toLowerCase().trim() === "customer");
        const commissionIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission");

        let currentAgent = "";
        for (const row of rows) {
            if (state.specialCaseRowRefs.has(row)) continue;
            if (agentIdx !== -1 && row[agentIdx] && String(row[agentIdx]).trim() !== "") {
                currentAgent = String(row[agentIdx]).trim();
            }
            if (agentName && currentAgent.toLowerCase() !== agentName.toLowerCase()) continue;
            const custVal = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
            if (custVal.toLowerCase() === customerName.toLowerCase()) {
                const commType = commissionIdx !== -1 ? String(row[commissionIdx] || "").toLowerCase() : "";
                if (commType.includes("basic") || commType === "") {
                    return { row, agent: currentAgent, customer: custVal };
                }
            }
        }
        currentAgent = "";
        for (const row of rows) {
            if (state.specialCaseRowRefs.has(row)) continue;
            if (agentIdx !== -1 && row[agentIdx] && String(row[agentIdx]).trim() !== "") {
                currentAgent = String(row[agentIdx]).trim();
            }
            if (agentName && currentAgent.toLowerCase() !== agentName.toLowerCase()) continue;
            const custVal = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
            if (custVal.toLowerCase() === customerName.toLowerCase()) {
                return { row, agent: currentAgent, customer: custVal };
            }
        }
        return null;
    }

    function getCustomerSpecialCaseDefaults(customerName) {
        const found = findCurrentBasicNfpRowByCustomer(customerName, state.selectedSpecialCaseAgent);
        if (!found) return null;

        const headers = state.rawData.sections.basic_nfp.headers;
        const packageIdx = headers.findIndex(h => h.toLowerCase().trim() === "package type" || h.toLowerCase().trim() === "property type" || h.toLowerCase().trim() === "package");
        const systemIdx = headers.findIndex(h => h.toLowerCase().trim() === "system price");
        const nfpIdx = headers.findIndex(h => h.toLowerCase().trim() === "net floor price" || h.toLowerCase().trim() === "netfloor price");
        const salesIdx = headers.findIndex(h => h.toLowerCase().trim() === "sales price" || h.toLowerCase().trim() === "total amount");
        const pkg = packageIdx !== -1 ? String(found.row[packageIdx] || "").trim() : "-";

        return {
            agent: found.agent || "",
            customer: found.customer || customerName,
            pkg,
            system: systemIdx !== -1 ? parseMoneyValue(found.row[systemIdx]) : 0,
            nfp: nfpIdx !== -1 ? parseMoneyValue(found.row[nfpIdx]) : 0,
            sales: salesIdx !== -1 ? parseMoneyValue(found.row[salesIdx]) : 0,
            rate: getDefaultBasicRateForPackage(pkg, found.agent)
        };
    }

    async function searchCustomers(query) {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(query || "")}&limit=20`);
        if (!res.ok) {
            throw new Error("Failed to load customers");
        }
        const data = await res.json();
        return Array.isArray(data) ? data : [];
    }

    async function searchAgents(query) {
        const res = await fetch(`/api/agents/search?q=${encodeURIComponent(query || "")}&agent_type=${encodeURIComponent(state.activeAgentType)}&year=${encodeURIComponent(state.activeYear)}&month=${encodeURIComponent(state.activeMonth)}&limit=20`);
        if (!res.ok) {
            throw new Error("Failed to load agents");
        }
        const data = await res.json();
        return Array.isArray(data) ? data : [];
    }

    function renderAgentSearchResults(agents) {
        if (!agentSearchResults) return;
        agentSearchResults.innerHTML = "";
        if (!agents.length) {
            agentSearchResults.classList.add("hidden");
            return;
        }
        agents.forEach(agent => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "customer-search-result";
            btn.textContent = agent.name;
            btn.addEventListener("click", () => {
                selectAgentForSpecialCase(agent.name);
            });
            agentSearchResults.appendChild(btn);
        });
        agentSearchResults.classList.remove("hidden");
    }

    function renderCustomerSearchResults(customers) {
        if (!customerSearchResults) return;
        customerSearchResults.innerHTML = "";
        if (!customers.length) {
            customerSearchResults.classList.add("hidden");
            return;
        }

        customers.forEach(cust => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "customer-search-result";
            btn.textContent = cust.name;
            btn.addEventListener("click", () => {
                selectCustomerForSpecialCase(cust.name);
            });
            customerSearchResults.appendChild(btn);
        });
        customerSearchResults.classList.remove("hidden");
    }

    function placeSpecialCaseSalesPriceRow() {
        if (!rowAdjustedSalesPrice || !rowCaseType || !rowCaseType.parentNode) return;
        // NFP form: New Sales Price above Type. Basic form: below Type.
        if (state.specialCaseRowKind === "nfp") {
            rowCaseType.parentNode.insertBefore(rowAdjustedSalesPrice, rowCaseType);
        } else {
            rowCaseType.insertAdjacentElement("afterend", rowAdjustedSalesPrice);
        }
    }

    // The NFP form's Baseline Rate: which rate this invoice's Net Floor Price
    // commission takes (NFP commission = (Cash Price - Net Floor Price) x Rate) --
    //   Cash Price above the package price      100%
    //   Cash Price above the Net Floor Price     25%
    //   Cash Price below the Net Floor Price     20%  (the gap is negative,
    //                                                 so it comes out a deduction)
    // Decided from the prices, not worked back from the row's commission: a
    // stale or pre-2026 figure would otherwise show a rate like -0.3%.
    function setNfpBaselineRate(cash, floor, comm, customer) {
        const box = document.getElementById("modalNfpBaselineRates");
        if (!box) return;
        if (!floor || !cash) { box.value = "-"; box.title = ""; return; }
        const packagePrice = packagePriceFor(customer);
        if (packagePrice > 0 && cash > packagePrice && cash > floor) {
            box.value = "100%";
            box.title = "Cash Price is above the package price";
        } else if (cash > floor) {
            box.value = "25%";
            box.title = "Cash Price is above the Net Floor Price";
        } else if (cash < floor) {
            box.value = "20%";
            box.title = "Cash Price is below the Net Floor Price: the shortfall is deducted";
        } else {
            box.value = "0%";
            box.title = "Cash Price equals the Net Floor Price";
        }
    }

    // The NFP rates a case is worked on: 25% above the floor and 20% (a
    // deduction) below it, unless it is an "Adjusted Net Floor Price
    // Commission Rate %" case, whose typed rate replaces whichever applies.
    // Mirrors _inject_special_case_rows() in app.py.
    function nfpRatesFor(type) {
        if (type === "adjusted_nfp_rate") {
            const pct = parseFloat(modalNfpRatePct?.value);
            if (Number.isFinite(pct)) return { above: 0.25, below: 0.20, package: 1.00, typed: pct / 100 };
        }
        // "Adjusted Rate on (Adjusted) Cash Price %": the typed rate on the
        // whole Cash Price -- the invoice's, or the one typed with it.
        if (isCashRateType(type)) {
            const pct = parseFloat(modalNfpRatePct?.value);
            if (Number.isFinite(pct)) return { above: 0.25, below: 0.20, package: 1.00, cashTyped: pct / 100 };
        }
        return { above: 0.25, below: 0.20, package: 1.00 };
    }

    // "Adjusted Rate on Cash Price %" (cash_price_rate) and "Adjusted Rate on
    // Adjusted Cash Price %" (adjusted_cash_price_rate): Cash Price x rate.
    function isCashRateType(type) {
        return type === "cash_price_rate" || type === "adjusted_cash_price_rate";
    }

    // The types that take a new Cash Price typed on the NFP form.
    function takesAdjustedCashPrice(type) {
        return type === "adjusted_cash_price" || type === "adjusted_cash_price_rate";
    }

    // The customer's package price (the package line on their invoices), from
    // system_details -- the table's System Price column is the Total Amount.
    function packagePriceFor(customer) {
        const details = state.rawData?.sections?.basic_nfp?.system_details;
        const invoices = (details && customer) ? (details[String(customer).trim().toLowerCase()] || []) : [];
        return invoices.reduce((sum, e) => sum + (parseFloat(e && e.package_price) || 0), 0);
    }

    // NFP commission = (Cash Price - Net Floor Price) x Rate (corrected 13 Oct
    // 2026; mirrors invoice_price_basis.nfp_commission in Python): 100% when
    // the Cash Price is above the package price, else 25% above the floor and
    // 20% below it, where the gap is negative and so deducts.
    function nfpCommissionFor(cash, floor, packagePrice, rates) {
        // "Adjusted Rate on (Adjusted) Cash Price %": Cash Price x the typed rate, sign included
        // (2 pays 2% of the Cash Price, -2 deducts it); the floor plays no part.
        if (rates.cashTyped !== undefined) return cash * rates.cashTyped;
        const gap = cash - floor;
        // "Adjusted Net Floor Price Commission Rate %": the typed rate as it
        // stands -- 0.5 pays (Cash Price - Floor) x 0.5%.
        if (rates.typed !== undefined) return gap * rates.typed;
        if (packagePrice > 0 && cash > packagePrice && gap > 0) return gap * rates.package;
        if (gap > 0) return gap * rates.above;
        if (gap < 0) return gap * rates.below;
        return 0;
    }

    function specialCaseCustomerName() {
        return state.selectedSpecialCaseCustomer || modalCustomerName?.value || "";
    }

    // The standard rate this invoice's NFP commission uses today, as a percent.
    function standardNfpRatePct() {
        const sales = parseFloat(modalAdjustedSalesPrice?.value) || parseFloat(modalSalesPrice?.value) || 0;
        const nfp = parseFloat(modalNetFloorPrice?.value) || 0;
        const pkg = packagePriceFor(specialCaseCustomerName());
        if (pkg > 0 && sales > pkg && sales > nfp) return 100;
        // Below the floor the rate is still 20: the negative gap makes it a deduction.
        return sales < nfp ? 20 : 25;
    }

    // The Cash Price typed under "Adjusted Cash Price After Discount" or
    // "Adjusted Rate on Adjusted Cash Price %", or null when neither type is
    // selected or nothing valid has been typed. It beats the Basic case's New
    // Sales Price, which the NFP form otherwise mirrors.
    function adjustedCashPriceFor(type) {
        if (!takesAdjustedCashPrice(type) || !modalAdjustedCashPrice) return null;
        const raw = String(modalAdjustedCashPrice.value ?? "").trim();
        if (raw === "") return null;
        const value = parseFloat(raw);
        return Number.isFinite(value) ? value : null;
    }

    function onSpecialCaseTypeChange() {
        const type = modalCaseType ? modalCaseType.value : "adjusted_nfp";
        // Grey while it still shows the "Select Type of Special Case" prompt.
        if (modalCaseType) modalCaseType.classList.toggle("is-placeholder", !type);
        const openedFromNfp = state.specialCaseRowKind === "nfp";
        const openedFromBasic = state.specialCaseRowKind === "basic";
        // Basic cell: New Sales Price only, never New Net Floor Price.
        // NFP cell: New Net Floor Price only. A Basic case's New Sales Price is
        // still copied into the (hidden) field and used by the NFP preview.
        const showNewSales = !openedFromNfp && type === "adjusted_sales_price";
        // NFP form: New Net Floor Price only for "Adjusted Net Floor Price" (not
        // before a type is picked). Hidden, it goes back to the invoice's own
        // floor, so a figure typed under that type cannot carry over unseen.
        const showNewNfp = openedFromNfp
            ? type === "adjusted_nfp"
            : (!openedFromBasic && (type === "adjusted_nfp" || type === "adjusted_sales_price"));
        placeSpecialCaseSalesPriceRow();
        if (rowAdjustedNfp) rowAdjustedNfp.classList.toggle("hidden", !showNewNfp);
        if (openedFromNfp && !showNewNfp && modalNetFloorPrice
            && modalNetFloorPrice.dataset.original !== undefined) {
            modalNetFloorPrice.value = modalNetFloorPrice.dataset.original;
        }
        // A fee waiver sets the NFP commission to RM 0, so there is no amount
        // to type; the preview shows what was waived instead.
        if (rowFeeWaiver) rowFeeWaiver.classList.add("hidden");
        if (rowAdjustedRate) rowAdjustedRate.classList.toggle("hidden", type !== "adjusted_rate");
        // One rate box serves every rate type: "Adjusted Net Floor Price
        // Commission Rate %" (on the price above the floor) and the two
        // "Adjusted Rate on ... Cash Price %" (on the whole Cash Price), each
        // with its own label.
        const isNfpRateType = type === "adjusted_nfp_rate" || isCashRateType(type);
        if (rowAdjustedNfpRate) {
            rowAdjustedNfpRate.classList.toggle("hidden", !isNfpRateType);
            const rateLabel = rowAdjustedNfpRate.querySelector("label");
            if (rateLabel) rateLabel.textContent = type === "adjusted_cash_price_rate"
                ? "Adjusted Rate on Adjusted Cash Price (%)"
                : type === "cash_price_rate"
                    ? "Adjusted Rate on Cash Price (%)" : "New Net Floor Price Commission Rate (%)";
        }
        if (modalNfpRatePct) {
            modalNfpRatePct.placeholder = isCashRateType(type) ? "e.g. 2 or -2" : "e.g. 0.5";
            // A pre-filled rate belongs to the type it was filled for: 25% of the
            // price above the floor must not carry over as 25% of the Cash Price.
            if (modalNfpRatePct.dataset.autoFor && modalNfpRatePct.dataset.autoFor !== type) {
                modalNfpRatePct.value = "";
                delete modalNfpRatePct.dataset.autoFor;
            }
        }
        // Starts on the rate the case would otherwise get, so typing a new one
        // is a visible change from it. The Cash Price rate types have no such
        // rate and start empty.
        if (type === "adjusted_nfp_rate" && modalNfpRatePct && String(modalNfpRatePct.value).trim() === "") {
            modalNfpRatePct.value = String(standardNfpRatePct());
            modalNfpRatePct.dataset.autoFor = "adjusted_nfp_rate";
        }
        if (rowAdjustedSalesPrice) rowAdjustedSalesPrice.classList.toggle("hidden", !showNewSales);
        if (rowRevisedSalesPrice) rowRevisedSalesPrice.classList.toggle("hidden", !showNewSales);
        // The NFP row's own Cash Price, typed here rather than mirrored from a
        // Basic case. Only offered on the NFP form (see SPECIAL_CASE_TYPES_BY_ROW).
        if (rowAdjustedCashPrice) {
            rowAdjustedCashPrice.classList.toggle("hidden", !(openedFromNfp && takesAdjustedCashPrice(type)));
        }
        // NFP form: New Sales Price comes from the Basic Commission special
        // case and is edited there, so it is read-only here.
        if (modalAdjustedSalesPrice) {
            modalAdjustedSalesPrice.readOnly = openedFromNfp;
            modalAdjustedSalesPrice.classList.toggle("readonly-input", openedFromNfp);
            modalAdjustedSalesPrice.placeholder = openedFromNfp
                ? "No Basic Commission special case — invoice sales price is used"
                : "e.g. 25000.00";
        }
        // Each row's price has its own name (invoice_price_basis.py): the
        // Basic row's is the Original Price, the NFP row's the Cash Price. A
        // case added for a whole customer covers both, so it says Sales Price.
        const salesLabel = modalSalesPrice?.closest(".form-row")?.querySelector("label");
        if (salesLabel) {
            salesLabel.textContent = openedFromNfp ? "Cash Price After Discount (RM)"
                : openedFromBasic ? "Original Price After Discount (RM)"
                : "Sales Price (RM)";
        }
        // Each form shows only its own row's original commission: the Basic
        // form works on the Original Price, the NFP form on the Cash Price.
        const origNfpRow = document.getElementById("modalOrigNfpComm")?.closest(".form-row");
        if (origNfpRow) origNfpRow.classList.toggle("hidden", openedFromBasic);
        const origBasicRow = document.getElementById("modalOrigBasicComm")?.closest(".form-row");
        if (origBasicRow) origBasicRow.classList.toggle("hidden", openedFromNfp);
        // Baseline Rate: the Basic Commission rate on the Basic form, the three
        // Net Floor Price rates (25% / 20% / 100%) on the NFP form. The Basic
        // figure stays in its hidden box either way -- saving reads it.
        if (modalBaselineRate) modalBaselineRate.classList.toggle("hidden", openedFromNfp);
        const nfpBaselineRates = document.getElementById("modalNfpBaselineRates");
        if (nfpBaselineRates) nfpBaselineRates.classList.toggle("hidden", !openedFromNfp);
        const previewBasicRow = previewBasicComm?.closest(".preview-row");
        if (previewBasicRow) previewBasicRow.classList.toggle("hidden", openedFromNfp);
        const previewNfpRow = previewNfpComm?.closest(".preview-row");
        if (previewNfpRow) previewNfpRow.classList.toggle("hidden", openedFromBasic);
        const salesHint = rowAdjustedSalesPrice?.querySelector("label span");
        if (salesHint) {
            salesHint.textContent = openedFromNfp
                ? "(from Special Case Basic Commission — edit it there)"
                : "(used instead of the invoice sales price for commission)";
        }
        
        const pkgName = String(modalPackageType?.value || "").toLowerCase();
        const isSpecialPkg = pkgName.includes("factory") || pkgName.includes("ngo") || pkgName.includes("goverment") || pkgName.includes("government");
        const showProfitSharing = type === "profit_sharing" || isSpecialPkg;
        
        if (rowProfitSharing) rowProfitSharing.classList.toggle("hidden", !showProfitSharing);
        if (previewProfitSharingRow) previewProfitSharingRow.classList.toggle("hidden", !showProfitSharing);
        if (rowWaiverSummary) rowWaiverSummary.classList.toggle("hidden", type !== "fee_waiver");

        updateSpecialCasePreview();
    }

    // Gan Lai Soon's OGM override, mirroring _inject_special_case_rows() in
    // app.py so a saved case can never render differently from its preview.
    // He takes a cut of the sales price on outsource invoices only, and never
    // on his own. The rate is negotiated per agent, so a case may carry its
    // own; blank falls back to the standard 0.75%.
    const DEFAULT_GAN_OVERRIDE_PCT = 0.75;

    // The sales figure a special case actually uses. Adjusted Sales Price wins
    // when it was entered; otherwise the case's own sales field. Used so a
    // Basic-row edit of the sales price is also what the paired NFP row
    // calculates from and what the merged Sales Price column stacks.
    function specialCaseRevisedSalesAmount(sc) {
        if (!sc) return null;
        const adj = Number(sc.adjustedSalesPrice);
        if (Number.isFinite(adj) && adj !== 0) return adj;
        const sales = Number(sc.sales);
        if (Number.isFinite(sales) && sales !== 0) return sales;
        return null;
    }

    function formatSpecialCaseRm(amount) {
        return `RM ${Number(amount).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    }

    // Where the modal's agent actually lives, matching how confirmModalBtn
    // resolves it at save time. In standard mode it is only ever in the
    // modalAgentName field: state.selectedSpecialCaseAgent is cleared when the
    // modal opens and set again only in customer mode or when editing, so
    // reading state alone left this blank and hid the override field.
    function currentSpecialCaseAgent() {
        return state.specialCaseMode === "customer"
            ? (state.selectedSpecialCaseAgent || (modalAgentName ? modalAgentName.value : ""))
            : ((modalAgentName ? modalAgentName.value : "") || state.selectedSpecialCaseAgent);
    }

    // The agent-type bucket a case belongs to. "all" is a view, not a bucket:
    // the report is rebuilt one agent type at a time (_inject_special_case_rows
    // is only ever called with "internal" or "outsource"), so anything filed
    // under "all" is written once and then never read back. Resolve it to the
    // agent's own type instead. Returns "" when the agent is unknown to the
    // merged payload, which callers must treat as "cannot file this".
    function agentTypeBucketFor(agentName) {
        if (state.activeAgentType !== "all") return state.activeAgentType;
        const agent = String(agentName || "").trim().toLowerCase();
        return String(state.rawData?.agentTypeMap?.[agent] || "");
    }

    function ganOverrideApplies(agentName) {
        const agent = String(agentName || "").trim();
        if (!agent) return false;
        return agentTypeBucketFor(agent) === "outsource" && getOutsourceAgentTier(agent) !== "OGM";
    }

    function ganOverridePctFor(rawValue) {
        const pct = parseFloat(rawValue);
        // 0 is a deliberate "no override"; only blank/garbage means "use default".
        return isNaN(pct) ? DEFAULT_GAN_OVERRIDE_PCT : pct;
    }

    // Reduce the modal to the one thing the Gan Lai Soon column is about.
    //
    // Runs at the end of updateSpecialCasePreview rather than in
    // onSpecialCaseTypeChange, because that function decides row visibility
    // from the selected case type and would put these back on the next
    // keystroke. Last writer wins, so this has to be last.
    function applyGanModeVisibility() {
        const on = !!state.specialCaseGanMode;
        // Left as-is when off: the type selector drives them normally.
        if (!on) return;
        [rowCaseType, rowAdjustedNfp, rowFeeWaiver, rowAdjustedRate,
         rowProfitSharing, rowAdjustedSalesPrice, rowAdjustedCashPrice, rowRevisedSalesPrice, rowAdjustedNfpRate,
         rowWaiverSummary, previewProfitSharingRow].forEach(el => {
            if (el) el.classList.add("hidden");
        });
    }

    function updateSpecialCasePreview() {
        const sales = parseFloat(modalSalesPrice?.value) || 0;
        const baselineRate = parseFloat(modalBaselineRate?.value) || parseFloat(modalRatePct?.value) || 3.0;
        const type = modalCaseType ? modalCaseType.value : "adjusted_nfp";

        // A typed Adjusted Sales Price replaces the invoice sales for every
        // downstream calc, including New Net Floor Price, even when the
        // selected type is Adjusted NFP.
        let salesForCalc = sales;
        const adj = parseFloat(modalAdjustedSalesPrice?.value);
        if (String(modalAdjustedSalesPrice?.value || "").trim() !== "" && !isNaN(adj)) {
            salesForCalc = adj;
        }
        // Adjusted Cash Price After Discount is the NFP row's own price and
        // wins over any mirrored New Sales Price.
        const cashAdj = adjustedCashPriceFor(type);
        if (cashAdj != null) salesForCalc = cashAdj;

        let rate = baselineRate;
        if (type === "adjusted_rate") {
            rate = parseFloat(modalRatePct?.value) || baselineRate;
        }

        let profitSharingPct = 0;
        const pkgName = String(modalPackageType?.value || "").toLowerCase();
        const isSpecialPkg = pkgName.includes("factory") || pkgName.includes("ngo") || pkgName.includes("goverment") || pkgName.includes("government");
        if (type === "profit_sharing" || isSpecialPkg) {
            profitSharingPct = parseFloat(modalProfitSharingPct?.value) || 0;
        }

        // Net of the RM 300 advance on a Balance row, like the row itself.
        const basicComm = salesForCalc * ((rate + profitSharingPct) / 100) - (state.specialCaseAdvance || 0);
        const profitSharingComm = salesForCalc * (profitSharingPct / 100);

        let nfp = parseFloat(modalNetFloorPrice?.value) || 0;
        let nfpComm = nfpCommissionFor(salesForCalc, nfp, packagePriceFor(specialCaseCustomerName()),
                                       nfpRatesFor(type));
        // Fee waiver: the NFP commission becomes RM 0; the adjustment is
        // whatever it takes to get there from the original figure.
        let feeWaiver = 0;
        if (type === "fee_waiver") {
            feeWaiver = -nfpComm;
            nfpComm = 0;
        }

        if (previewRevisedSalesPrice) previewRevisedSalesPrice.textContent = formatRM(salesForCalc);
        if (previewBasicComm) previewBasicComm.textContent = formatRM(basicComm);
        if (previewNfpComm) previewNfpComm.textContent = (nfp === 0 && type !== "fee_waiver") ? "TBC with Finance" : formatRM(nfpComm);
        if (previewProfitSharingComm) previewProfitSharingComm.textContent = formatRM(profitSharingComm);
        if (previewWaiverSummary) previewWaiverSummary.textContent = feeWaiver < 0
            ? `-${formatRM(-feeWaiver)}` : `+${formatRM(feeWaiver)}`;

        // Shown for information only: this is Gan Lai Soon's money, so it stays
        // out of the agent's Total Net Commission below.
        // Not on the NFP form: his override rides on the Basic row only, so an
        // NFP case never changes it (_inject_special_case_rows in app.py).
        const ganApplies = ganOverrideApplies(currentSpecialCaseAgent())
            && state.specialCaseRowKind !== "nfp";
        if (rowGanOverride) rowGanOverride.classList.toggle("hidden", !ganApplies);
        if (previewGanOverrideRow) previewGanOverrideRow.classList.toggle("hidden", !ganApplies);
        // Opened by clicking his column: put the caret on the rate that cell
        // shows, so the field is not just visible but ready to type into. The
        // flag is consumed once, or every later preview would steal focus.
        if (ganApplies && state.focusGanOverride && modalGanOverridePct) {
            state.focusGanOverride = false;
            modalGanOverridePct.focus();
            modalGanOverridePct.select();
        }
        if (ganApplies) {
            const ganPct = ganOverridePctFor(modalGanOverridePct?.value);
            if (previewGanOverrideLabel) {
                previewGanOverrideLabel.textContent = `Gan Lai Soon Override (${ganPct}%):`;
            }
            if (previewGanOverrideComm) {
                previewGanOverrideComm.textContent = formatRM(salesForCalc * (ganPct / 100));
            }
        }

        // Each row's form previews its own commission only, so its total is
        // that alone; a whole-customer case shows and adds both.
        const nfpPart = nfp === 0 ? 0 : nfpComm;
        const totalNetComm = state.specialCaseRowKind === "nfp" ? nfpPart
            : state.specialCaseRowKind === "basic" ? basicComm
            : basicComm + nfpPart;
        if (previewTotalNetComm) previewTotalNetComm.textContent = formatRM(totalNetComm);

        // A new case shows no figures until a Type of Special Case is chosen --
        // before that there is nothing being changed to preview. Gan Lai Soon's
        // override form has no type selector, so it always previews.
        const showsFigures = !!type || !!state.specialCaseGanMode;
        if (!showsFigures) {
            [previewRevisedSalesPrice, previewBasicComm, previewNfpComm, previewProfitSharingComm,
             previewWaiverSummary, previewGanOverrideComm, previewTotalNetComm].forEach(el => {
                if (el) el.textContent = "";
            });
        }
        // Once there are figures, the "Revised ..." labels go blue to match them.
        [previewRevisedSalesPrice, previewBasicComm, previewNfpComm].forEach(el => {
            const label = el?.closest(".preview-row")?.querySelector("span");
            if (label) label.classList.toggle("preview-revised-label", showsFigures);
        });

        applyGanModeVisibility();
    }

    function selectCustomerForSpecialCase(customerName) {
        state.selectedSpecialCaseCustomer = customerName;
        const defaults = getCustomerSpecialCaseDefaults(customerName);
        if (modalCustomerSearch) modalCustomerSearch.value = customerName;
        if (customerSearchResults) {
            customerSearchResults.innerHTML = "";
            customerSearchResults.classList.add("hidden");
        }

        modalCustomerName.value = customerName;
        if (defaults) {
            modalAgentName.value = defaults.agent;
            state.selectedSpecialCaseAgent = defaults.agent;
            if (modalAgentSearch) modalAgentSearch.value = defaults.agent;
            modalCustomerName.value = defaults.customer;
            modalPackageType.value = defaults.pkg || "-";
            modalSystemPrice.value = defaults.system;
            modalNetFloorPrice.value = defaults.nfp;
            modalSalesPrice.value = defaults.sales;
            modalRatePct.value = defaults.rate;
        } else {
            modalAgentName.value = state.selectedSpecialCaseAgent || "";
            modalPackageType.value = "-";
            modalSystemPrice.value = 0;
            modalNetFloorPrice.value = 0;
            modalSalesPrice.value = 0;
            modalRatePct.value = getDefaultBasicRateForPackage("", state.selectedSpecialCaseAgent);
        }

        if (modalProfitSharingPct && !modalProfitSharingPct.value) {
            modalProfitSharingPct.value = "0";
        }
        updateSpecialCasePreview();
    }

    // A customer's invoices, for the Special Case Customer modal's invoice
    // picker. The picker only shows when there's more than one -- a
    // single-invoice customer (the common case) is inferred silently, and
    // `preselectInvoiceNumber` (re-opening a saved case) is restored either
    // way once the list is in.
    async function loadCustomerInvoicesForModal(customerName, preselectInvoiceNumber) {
        state.customerInvoices = [];
        state.selectedInvoiceNumber = "";
        if (modalInvoiceNumberSelect) {
            modalInvoiceNumberSelect.innerHTML = '<option value="">-- Choose Invoice --</option>';
        }
        if (modalInvoiceNumberRow) modalInvoiceNumberRow.classList.add("hidden");
        if (!customerName) {
            updateRestatementPreview();
            return;
        }
        try {
            const res = await fetch(`/api/customer-invoices?customer=${encodeURIComponent(customerName)}`);
            const data = res.ok ? await res.json() : { invoices: [] };
            const invoices = Array.isArray(data.invoices) ? data.invoices : [];
            state.customerInvoices = invoices;
            if (invoices.length > 1) {
                invoices.forEach(inv => {
                    const opt = document.createElement("option");
                    opt.value = inv.invoice_number;
                    const amt = Number(inv.total_amount || 0)
                        .toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
                    opt.textContent = `${inv.invoice_number} — RM ${amt} (${inv.invoice_date || "-"})`;
                    modalInvoiceNumberSelect.appendChild(opt);
                });
                if (modalInvoiceNumberRow) modalInvoiceNumberRow.classList.remove("hidden");
                if (preselectInvoiceNumber && modalInvoiceNumberSelect) {
                    modalInvoiceNumberSelect.value = preselectInvoiceNumber;
                }
            } else if (invoices.length === 1) {
                state.selectedInvoiceNumber = invoices[0].invoice_number;
            } else if (preselectInvoiceNumber) {
                // Lookup came back empty (e.g. a transient proxy error) but the
                // case's own stored invoice number is still known -- keep it
                // rather than silently dropping it.
                state.selectedInvoiceNumber = preselectInvoiceNumber;
            }
        } catch (err) {
            console.error("Error loading customer invoices:", err);
            if (preselectInvoiceNumber) state.selectedInvoiceNumber = preselectInvoiceNumber;
        }
        updateRestatementPreview();
    }

    // The invoice a restated total is being checked against: the picker's own
    // selection once a customer has more than one invoice, else whichever
    // single invoice loadCustomerInvoicesForModal inferred silently.
    function currentRestatementInvoiceNumber() {
        if (modalInvoiceNumberRow && !modalInvoiceNumberRow.classList.contains("hidden")) {
            return modalInvoiceNumberSelect ? modalInvoiceNumberSelect.value : "";
        }
        return state.selectedInvoiceNumber || "";
    }

    let restatementPreviewTimer = null;

    // Live preview of where a restated case would land and how much of it is
    // paid, mirroring the check special_cases_api() enforces server-side at
    // save time (_resolve_restated_case_placement in app.py) so whoever is
    // adding the case sees it before even trying to save.
    function updateRestatementPreview() {
        clearTimeout(restatementPreviewTimer);
        if (state.specialCaseMode !== "customer" || !modalRestatementPreview) return;
        const invoiceNumber = currentRestatementInvoiceNumber();
        const restatedTotal = parseFloat(modalRestatedTotal?.value) || 0;
        state.restatementPlacement = null;
        if (!invoiceNumber || !restatedTotal) {
            if (modalRestatementPreviewRow) modalRestatementPreviewRow.classList.add("hidden");
            return;
        }
        restatementPreviewTimer = setTimeout(async () => {
            try {
                const res = await fetch("/api/special-cases/resolve-restatement", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ invoice_number: invoiceNumber, restated_total: restatedTotal })
                });
                const data = res.ok ? await res.json() : { error: "Could not resolve placement" };
                if (modalRestatementPreviewRow) modalRestatementPreviewRow.classList.remove("hidden");
                const amtStr = restatedTotal.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
                if (data.placed) {
                    state.restatementPlacement = data;
                    const monthName = new Date(data.year, data.month - 1, 1)
                        .toLocaleString(undefined, { month: "long" });
                    modalRestatementPreview.textContent =
                        `As of ${data.crossing_date}: ${data.pct_paid}% of RM ${amtStr} paid — will appear in ${monthName} ${data.year}.`;
                    modalRestatementPreview.style.color = "#166534";
                } else {
                    modalRestatementPreview.textContent = data.error
                        ? data.error
                        : `${data.pct_paid ?? 0}% of RM ${amtStr} paid so far — not yet placeable on the report.`;
                    modalRestatementPreview.style.color = "#b91c1c";
                }
            } catch (err) {
                console.error("Error resolving restatement placement:", err);
                if (modalRestatementPreviewRow) modalRestatementPreviewRow.classList.remove("hidden");
                modalRestatementPreview.textContent = "Could not check payment status.";
                modalRestatementPreview.style.color = "#b91c1c";
            }
        }, 400);
    }

    // Restated Total drives System/Sales Price directly (both stay disabled
    // display fields) instead of being typed separately -- every real
    // restated case has system == sales, and typing them independently would
    // let the two silently drift.
    function onRestatedTotalChange() {
        if (state.specialCaseMode === "customer" && modalRestatedTotal) {
            const val = modalRestatedTotal.value;
            if (modalSystemPrice) modalSystemPrice.value = val;
            if (modalSalesPrice) modalSalesPrice.value = val;
            updateSpecialCasePreview();
        }
        updateRestatementPreview();
    }

    function selectAgentForSpecialCase(agentName) {
        state.selectedSpecialCaseAgent = agentName;
        if (modalAgentSearch) modalAgentSearch.value = agentName;
        if (modalAgentName) modalAgentName.value = agentName;
        // Whether Gan Lai Soon's override applies depends on who the agent is,
        // so the preview has to re-run when that changes.
        updateSpecialCasePreview();
        if (agentSearchResults) {
            agentSearchResults.innerHTML = "";
            agentSearchResults.classList.add("hidden");
        }

        if (state.selectedSpecialCaseCustomer) {
            const defaults = getCustomerSpecialCaseDefaults(state.selectedSpecialCaseCustomer);
            if (defaults) {
                modalCustomerName.value = defaults.customer;
modalPackageType.value = defaults.pkg || "-";
                modalSystemPrice.value = defaults.system;
                modalNetFloorPrice.value = defaults.nfp;
                modalSalesPrice.value = defaults.sales;
                modalRatePct.value = defaults.rate;
            } else {
                modalPackageType.value = "-";
                modalSystemPrice.value = 0;
                modalNetFloorPrice.value = 0;
                modalSalesPrice.value = 0;
            }
            updateSpecialCasePreview();
        }
    }

    async function saveFactoryRates() {
        // One POST per agent-type bucket, the same way saveSpecialCases() files
        // special cases: each rate goes to its own agent's bucket, never to the
        // view's name. Every loaded bucket is posted, even one left empty, so
        // removing its last rate is saved too.
        const buckets = new Map([...factoryBucketsLoaded].map(t => [t, []]));
        const unfiled = [];
        state.factoryRates.forEach(r => {
            const type = agentTypeBucketFor(r.agent) || r._bucket;
            if (!buckets.has(type)) { unfiled.push(r); return; }
            const { _bucket, ...clean } = r;
            buckets.get(type).push(clean);
        });
        if (unfiled.length) {
            console.error("Profit sharing rates skipped — agent type could not be resolved:",
                unfiled.map(r => r && r.agent));
        }
        if (buckets.size === 0) {
            console.error("Profit sharing rates not saved — the month's rates failed to load.");
            return;
        }
        try {
            const results = await Promise.all([...buckets.entries()].map(([agentType, rates]) =>
                fetch("/api/factory-rates", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        year: state.activeYear,
                        month: state.activeMonth,
                        agent_type: agentType,
                        factory_rates: rates
                    })
                })
            ));
            if (results.some(res => !res.ok)) console.error("Failed to save profit sharing rates to server");
        } catch (err) {
            console.error("Error saving profit sharing rates:", err);
        }
    }

    async function showPdfModal() {
        const modal = document.getElementById("pdfModal");
        const viewer = document.getElementById("pdfViewer");
        const overlay = document.getElementById("pdfLoadingOverlay");

        // Open the popup and show the spinner immediately, instead of making
        // the user stare at the dashboard while the PDF builds server-side.
        viewer.style.visibility = "hidden";
        overlay.classList.remove("hidden");
        modal.style.display = "flex";

        try {
            // The Basic & NFP page gets its own report; other pages keep the
            // company-wide pack until theirs are designed.
            const pdfUrl = `/api/download/pdf?year=${state.activeYear}&month=${state.activeMonth}`
                + (state.activeSection === "basic_nfp" ? "&section=basic_nfp" : "");
            const response = await fetch(pdfUrl);

            if (!response.ok) {
                alert("Failed to load PDF");
                closePdfModal();
                return;
            }

            const blob = await response.blob();
            const blobUrl = URL.createObjectURL(blob);
            viewer.src = blobUrl;
            viewer.style.visibility = "visible";
            overlay.classList.add("hidden");

            // Store the blob URL for cleanup later
            modal.dataset.blobUrl = blobUrl;
        } catch (error) {
            console.error("Error loading PDF:", error);
            alert("Error loading PDF: " + error.message);
            closePdfModal();
        }
    }

    // ------------------------------------------------------------------
    // Referral editor (Basic & NFP table)
    // ------------------------------------------------------------------
    // The ERP records a referrer on barely any invoice, so the name and the
    // rate are typed here. What is saved feeds the same builder the printed
    // packs use, so the fee on screen is the fee that gets paid.
    let referralModalRow = null;

    function referralFeePreview() {
        const calc = document.getElementById("referralModalCalc");
        if (!calc || !referralModalRow) return;
        const name = (document.getElementById("referralNameInput").value || "").trim();
        const rateText = (document.getElementById("referralRateInput").value || "").trim();
        const rate = parseFloat(rateText);
        if (!name) {
            calc.textContent = "No name, so no referral fee on this row.";
            return;
        }
        if (!rateText || isNaN(rate)) {
            calc.textContent = "Enter a rate to see the fee.";
            return;
        }
        const sales = Number(referralModalRow.sales) || 0;
        calc.textContent = `${rate}% of ${formatRM(sales)} sales = ${formatRM(sales * rate / 100)}`;
    }

    function openReferralModal(row) {
        referralModalRow = row;
        const modal = document.getElementById("referralModal");
        if (!modal) return;
        const nameInput = document.getElementById("referralNameInput");
        const rateInput = document.getElementById("referralRateInput");
        const existing = (row.name || "").trim();
        nameInput.value = existing === "-" ? "" : existing;
        // The rate is not on the row, so it comes from what was saved before,
        // falling back to the standard 2% for a referral being added now.
        const saved = state.referralOverrides
            && state.referralOverrides[referralKey(row.agent, row.customer)];
        rateInput.value = saved && saved.rate ? saved.rate : "2";
        document.getElementById("referralModalWho").textContent =
            `${row.agent} — ${row.customer}, sales ${formatRM(Number(row.sales) || 0)}`;
        referralFeePreview();
        modal.style.display = "flex";
        nameInput.focus();
    }

    function closeReferralModal() {
        const modal = document.getElementById("referralModal");
        if (modal) modal.style.display = "none";
        referralModalRow = null;
    }

    function referralKey(agent, customer) {
        return `${String(agent || "").trim().toLowerCase()}|${String(customer || "").trim().toLowerCase()}`;
    }

    /** What has been saved for this year, so the editor can show the rate back
     *  even though the table itself carries only the resulting fee. */
    async function loadReferralOverrides() {
        try {
            const res = await fetch(`/api/referral-overrides?year=${encodeURIComponent(state.activeYear)}`);
            if (!res.ok) return;
            const rows = await res.json();
            const map = {};
            (Array.isArray(rows) ? rows : []).forEach(r => {
                map[referralKey(r.agent, r.customer)] = r;
            });
            state.referralOverrides = map;
        } catch (err) {
            console.error("Failed to read referral overrides:", err);
        }
    }

    async function saveReferralModal() {
        if (!referralModalRow) return;
        const btn = document.getElementById("referralSaveBtn");
        const name = (document.getElementById("referralNameInput").value || "").trim();
        const rate = (document.getElementById("referralRateInput").value || "").trim();
        btn.disabled = true;
        const label = btn.textContent;
        btn.textContent = "Saving…";
        try {
            const res = await fetch("/api/referral-overrides", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    year: state.activeYear,
                    agent: referralModalRow.agent,
                    customer: referralModalRow.customer,
                    referral_name: name,
                    rate: rate,
                }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                alert(body.error || "Could not save the referral.");
                return;
            }
            closeReferralModal();
            // The fee is recomputed server-side, so the table has to come back
            // from the server rather than being patched here.
            await loadReferralOverrides();
            await fetchData();
        } catch (err) {
            console.error("Failed to save the referral:", err);
            alert("Could not save the referral: " + err.message);
        } finally {
            btn.disabled = false;
            btn.textContent = label;
        }
    }

    function closePdfModal() {
        const modal = document.getElementById("pdfModal");
        const viewer = document.getElementById("pdfViewer");
        const overlay = document.getElementById("pdfLoadingOverlay");

        // Clean up blob URL
        if (modal.dataset.blobUrl) {
            URL.revokeObjectURL(modal.dataset.blobUrl);
            modal.dataset.blobUrl = "";
        }

        modal.style.display = "none";
        viewer.src = "";
        overlay.classList.add("hidden");
    }

    function triggerDownload(format) {
        let url = `/api/download/${format}?year=${state.activeYear}&month=${state.activeMonth}`;
        // Excel holds only the Commission Section on screen, and so does its
        // PDF copy ("excel-pdf", the Download PDF button).
        if ((format === "excel" || format === "excel-pdf") && state.activeSection) {
            url += `&section=${encodeURIComponent(state.activeSection)}`;
        }
        window.location.href = url;
    }

    // ------------------------------------------------------------------
    // Filtering helpers
    // ------------------------------------------------------------------
    /** `invoiceDate` is passed by the Basic & Net Floor Price table only: its
     *  rows carry no invoice number, so one typed in the search box is matched
     *  against the customer's invoices in system_details -- the invoice dated
     *  that day when the row has a date, else any of theirs. */
    function matchesSearch(agentName, customerName, invoiceDate) {
        const query = state.filters.search;
        if (!query) return true;
        return String(agentName || "").toLowerCase().includes(query) ||
               String(customerName || "").toLowerCase().includes(query) ||
               agentAliasMatches(agentName, query) ||
               (invoiceDate !== undefined && invoiceNumberMatches(customerName, invoiceDate, query));
    }

    // "1009559", "INV-1009559" and "inv 1009559" all find INV-1009559. Only a
    // query with a digit in it is tried, so typing "inv" does not match every row.
    function invoiceNumberMatches(customerName, invoiceDate, query) {
        const q = String(query).toLowerCase().replace(/[\s-]/g, "");
        if (!/\d/.test(q)) return false;
        const map = state.rawData?.sections?.basic_nfp?.system_details;
        const entries = (map && customerName) ? (map[String(customerName).trim().toLowerCase()] || []) : [];
        const day = String(invoiceDate || "").slice(0, 10);
        const sameDay = /^\d{4}-\d{2}-\d{2}$/.test(day)
            ? entries.filter(e => String(e.invoice_date || "").slice(0, 10) === day) : [];
        return (sameDay.length ? sameDay : entries).some(e =>
            String(e.invoice || "").toLowerCase().replace(/[\s-]/g, "").includes(q));
    }

    function getMonthRateKey() {
        return MONTH_KEY_MAP[parseInt(state.activeMonth, 10)] || "mac";
    }

    function getBasicRateForTier(tier) {
        const agentType = state.activeAgentType;
        const monthKey = getMonthRateKey();
        const monthOrder = ["jan", "feb", "mac", "jun", "jul"];
        const tierRates = (TIER_RATE_TABLE[agentType] || {})[tier] || {};
        if (tierRates[monthKey] != null) return tierRates[monthKey];
        if (agentType === "internal" && tier === "Senior") {
            const execRate = getBasicRateForTier("Executive");
            return execRate != null ? execRate + 0.25 : 3.25;
        }
        const targetIdx = monthOrder.indexOf(monthKey);
        for (let idx = targetIdx; idx >= 0; idx--) {
            const rate = tierRates[monthOrder[idx]];
            if (rate != null) return rate;
        }
        if (agentType === "internal") return tier === "Senior" ? 3.25 : 3;
        return tier === "OGM" ? 5 : 4.5;
    }

    // ------------------------------------------------------------------
    // Rate Cards
    // ------------------------------------------------------------------
    function renderRateCards(visibleAgents) {
        if (!rateCardsContainer) return;
        if (state.activeAgentType === "all") {
            rateCardsContainer.innerHTML = "";
            rateCardsContainer.classList.add("hidden");
            return;
        }

        const isOutsource = state.activeAgentType === "outsource";
        const allTiers = isOutsource ? OUTSOURCE_TIER_ORDER : INTERNAL_TIER_ORDER;
        const searchActive = state.filters.search !== "";
        const tiersPresent = new Set();
        visibleAgents.forEach(ag => { const t = getAgentTier(ag); if (t) tiersPresent.add(t); });
        const tiersToShow = searchActive ? allTiers.filter(t => tiersPresent.has(t)) : allTiers;
        rateCardsContainer.innerHTML = "";
        rateCardsContainer.classList.toggle("hidden", tiersToShow.length === 0);

        // Helper: make a standard rate sub-box (Residential / Factory)
        function makeSubBox(label, value, isSpecial) {
            const color = isSpecial ? "var(--accent-green,#16a34a)" : "var(--accent-blue,#2563eb)";
            return `<div style="display:flex;align-items:baseline;gap:8px;padding:2px 0">
                <div style="font-size:18px;font-weight:700;color:${color};width:95px;flex-shrink:0;white-space:nowrap">${value}</div>
                <div style="font-size:14px;color:var(--text-secondary);font-weight:500">${label}</div>
            </div>`;
        }

        // Helper: make a small info/override card
        function makeInfoCard(title, lines) {
            const lineHtml = lines.map(l =>
                `<div style="font-size:13px;color:var(--text-secondary);margin-top:2px">${l}</div>`
            ).join("");
            return `<div class="card metric-card rate-card" style="flex-direction:column;align-items:flex-start;gap:6px;min-width:140px;max-width:220px;background:var(--bg-secondary,#f8fafc);border:1.5px solid var(--border-color,#e2e8f0)">
                <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text-muted,#94a3b8)">${title}</div>
                ${lineHtml}
            </div>`;
        }

        // No per-role rate cards: since 2026-10-20 every Basic rate and
        // override is the agent's own, from the Data page's Basic Commission
        // page, so one card per role (with its fixed +0.25% / +0.5% override)
        // would show numbers the calculation no longer uses.

        if (isOutsource) {
            const ganCard = document.createElement("div");
            ganCard.className = "card metric-card rate-card";
            ganCard.style.cssText = "flex-direction:column;align-items:flex-start;gap:8px";
            ganCard.innerHTML = `<div class="metric-details" style="width:100%"><span class="metric-label">Gan Lai Soon Rate %</span></div>
            <div style="display:flex;flex-direction:column;gap:4px;width:100%">
                ${makeSubBox("", "0.75%", false)}
            </div>`;
            rateCardsContainer.appendChild(ganCard);
        }

        // Referral Rate card (rendered once at the end)
        if (tiersToShow.length > 0) {
            const refCard = document.createElement("div");
            refCard.className = "card metric-card rate-card";
            refCard.style.cssText = "flex-direction:column;align-items:flex-start;gap:8px";
            refCard.innerHTML = `<div class="metric-details" style="width:100%"><span class="metric-label">Referral Rate %</span></div>
            <div style="display:flex;flex-direction:column;gap:4px;width:100%">
                ${makeSubBox("", "2.00%", false)}
            </div>`;
            rateCardsContainer.appendChild(refCard);
        }
    }

    // ------------------------------------------------------------------
    // Basic & NFP Commission page: Total Commission / Other Commission / Referral Fee cards
    // ------------------------------------------------------------------
    // Sums one money column of agent_summary, counting each agent's block once
    // (skips Total/Summary/Grand rows the same way basic_nfp rows are skipped).
    function sumAgentSummaryColumn(agSummarySection, columnLabel) {
        if (!agSummarySection || !agSummarySection.headers || !agSummarySection.rows) return 0;
        const headers = agSummarySection.headers;
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const colIdx = headers.findIndex(h => h.toLowerCase().trim() === columnLabel);
        if (colIdx === -1) return 0;
        let cur = "", total = 0;
        agSummarySection.rows.forEach(r => {
            const v = agentIdx !== -1 && r[agentIdx] ? String(r[agentIdx]).trim() : "";
            if (v) cur = v;
            const nameLower = cur.toLowerCase();
            if (!cur || nameLower.includes("total") || nameLower.includes("summary") || nameLower.includes("grand")) return;
            total += parseMoneyValue(r[colIdx]);
        });
        return total;
    }

    // A special case does not edit the invoice's original rows — it appends a
    // "New Basic Commission" / "New Net Floor Price Commission" pair alongside
    // them. Summing the column blind therefore counts that invoice twice, at the
    // old rate and the new one. The new figures supersede the old, so the
    // originals for that agent+customer are dropped from every total.
    function isSupersededOriginalRow(p, commIdx) {
        if (p.isSpecialCase || commIdx === -1) return false;
        const commType = String(p.rawRow[commIdx] || "").toLowerCase();
        if (commType.includes("new ")) return false;   // already a replacement
        // Only the two commission rows are replaced; anything else the invoice
        // carries (referral, other commission) still stands on its own.
        return commType.includes("basic") || commType.includes("net floor") || commType.includes("netfloor");
    }

    // Payout Stage classification, shared by the detail table and the total
    // cards so the two can never disagree about which rows are in a stage.
    function payoutStageIndexes(headers) {
        return {
            rm300: headers.findIndex(h => h.toLowerCase().includes("rm300") || h.toLowerCase().includes("basic commission (rm")),
            pct75: headers.findIndex(h => h.toLowerCase().includes("75%") || h.toLowerCase().includes("75 %")),
            referralFee: headers.findIndex(h => h.toLowerCase().trim() === "referral fee"),
            comm: headers.findIndex(h => {
                const n = String(h).toLowerCase().trim();
                return n === "commission" || n === "commission type";
            }),
            price: headers.findIndex(h => h.toLowerCase().trim() === "commission price"),
            customer: headers.findIndex(h => h.toLowerCase().trim() === "customer")
        };
    }

    // The real 75% milestone for a customer's invoice. The "75% Payment Date"
    // column cannot supply it: that column is filled from the invoice's
    // full_payment_date (the 100% date), so an invoice that reached 75% but not
    // 100% reads "pending" there and would drop out of the balance run
    // entirely. Served by app.py's system_details, matched on customer name.
    /** The payout rule a customer's invoice is paid under, as the Data page
     *  states it, with the date each stage was reached. Null for payloads
     *  built before the server sent it. */
    function payoutPolicyFor(customerName) {
        const map = state.rawData?.sections?.basic_nfp?.payout_policies;
        const key = String(customerName || "").trim().toLowerCase();
        if (!map || !key) return null;
        const entries = map[key];
        return entries && entries.length ? entries[0] : null;
    }

    function realPct75Date(customerName) {
        const details = state.rawData?.sections?.basic_nfp?.system_details;
        const key = String(customerName || "").trim().toLowerCase();
        if (!details || !key) return "";
        const entries = details[key];
        return entries && entries.length ? String(entries[0].pct75_date || "") : "";
    }

    // The 75% milestone must land in the month being reported. An invoice that
    // reached 5% this month but whose balance is due in a later month is still
    // only paying its advance today, so it is not a balance payout yet.
    function milestoneLandsInActiveMonth(dateText) {
        const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(dateText || "").trim());
        if (!m) return false;
        return parseInt(m[1], 10) === parseInt(state.activeYear, 10)
            && parseInt(m[2], 10) === parseInt(state.activeMonth, 10);
    }

    function rowPassesPayoutStage(rawRow, idx, stage) {
        // The Special Case stage swaps in its own rows (basicNfpSectionInView),
        // each already chosen server side, so every one of them passes.
        if (stage === "special_case") return true;
        if (stage === "referral") {
            return idx.referralFee !== -1 && parseMoneyValue(rawRow[idx.referralFee]) > 0;
        }
        if (idx.rm300 === -1) return true;
        const rm300v = String(rawRow[idx.rm300] || "").trim().toLowerCase();
        if (stage === "advance") {
            // Pre-July invoices predate the two-stage policy and never receive
            // an advance -- they pay in full at their milestone instead.
            return rm300v !== "" && rm300v !== "-" && rm300v !== "pending" && rm300v !== "invoice before july";
        }
        // Both commission kinds settle at the 75% milestone, so both belong in
        // the balance run: Basic pays whatever the advance did not cover, and
        // NFP (never advanced at all) pays in full -- possibly as a deduction.
        const kind = idx.comm !== -1 ? String(rawRow[idx.comm] || "").trim().toLowerCase() : "";
        const isCommissionRow = !kind || kind.includes("basic")
            || kind.includes("net floor") || kind.includes("netfloor");
        if (!isCommissionRow) return false;
        // "pending" means the 5% milestone has not triggered, so nothing is
        // payable yet. Pre-July invoices DO belong here: they never received an
        // advance, so their full commission is settled at the 75% milestone.
        if (rm300v === "pending") return false;
        if (idx.pct75 === -1) return false;
        // A Basic Commission row of a July 2026+ invoice settles at 75%, so it
        // is tested against the real milestone rather than the column (which
        // holds the 100% date and would hide an invoice sitting between the
        // two). Everything else is correctly served by the column: a pre-July
        // invoice settles at 100%, and so does NFP, which is never advanced.
        let milestoneDate = rawRow[idx.pct75];
        if (kind.includes("basic") && rm300v !== "invoice before july") {
            // The balance falls due at whatever payment % the Data page sets
            // for this invoice's role -- 75% by default, 100% for a role moved
            // to "pays at 100%". The server sends the date that milestone was
            // reached; the fixed 75% date is only a fallback for an old payload.
            const cust = idx.customer === -1 ? "" : rawRow[idx.customer];
            const policy = payoutPolicyFor(cust);
            if (policy) {
                milestoneDate = policy.balance_date;
            } else {
                const real = realPct75Date(cust);
                if (real) milestoneDate = real;
            }
        }
        if (!milestoneLandsInActiveMonth(milestoneDate)) return false;
        const price = idx.price !== -1 ? String(rawRow[idx.price] || "").trim().toLowerCase() : "";
        return price !== "" && price !== "-" && !price.includes("pending");
    }

    // Under "Advance RM 300" a Basic Commission row owes only its advance, not
    // the invoice's full commission -- the two differ when an invoice clears
    // both milestones in one month. The numeric twin of advanceOnlyPrice (which
    // works on cell text so the table keeps the payload's formatting).
    function advanceCappedValue(rawRow, idx, fullValue) {
        if (idx.comm !== -1 && !String(rawRow[idx.comm] || "").toLowerCase().includes("basic")) return fullValue;
        const advance = idx.rm300 === -1 ? 0 : parseMoneyValue(rawRow[idx.rm300]);
        if (!advance || !fullValue || advance >= fullValue) return fullValue;
        return advance;
    }

    // The mirror of advanceCappedValue: what the balance run still owes once the
    // advance is taken off. It only bites when an invoice clears BOTH milestones
    // in the same month -- that is the only case where the row carries a live
    // RM300 cell and also qualifies for the balance, and paying the full
    // commission there would hand over the RM 300 advance a second time. When
    // the advance went out in an earlier month the cell reads "-", and a
    // pre-July invoice reads "invoice before july"; both parse to 0, leaving
    // the full amount alone.
    function balanceRemainderValue(rawRow, idx, fullValue) {
        if (idx.comm !== -1 && !String(rawRow[idx.comm] || "").toLowerCase().includes("basic")) return fullValue;
        const advance = idx.rm300 === -1 ? 0 : parseMoneyValue(rawRow[idx.rm300]);
        if (!advance || !fullValue) return fullValue;
        // A commission no bigger than the advance was paid in full by it (the
        // RM300 cell holds the lesser of the two), so the balance owes nothing.
        // Returning the full figure here paid it twice: Ng Yih Chyn's RM 128
        // showed under both Advance and Balance in Sep 2026.
        if (advance >= fullValue) return 0;
        return fullValue - advance;
    }

    // A special case appends "New ..." rows next to the invoice's originals, so
    // summing a column blind counts that invoice at both the old rate and the
    // new one. Returns a predicate spotting the originals that were superseded.
    // Matched per commission: a case on the NFP row supersedes the original NFP
    // row only, never the customer's Basic row (and the other way round).
    // foldSpecialCaseRows() normally removes those originals already; this
    // covers any it could not pair.
    function makeIsReplacedPredicate(processed, commIdx) {
        const kindOf = (rawRow) => {
            const t = commIdx === -1 ? "" : String(rawRow[commIdx] || "").toLowerCase();
            return (t.includes("net floor") || t.includes("netfloor")) ? "nfp" : "basic";
        };
        const keyOf = (p) => `${String(p.fullAgentName).toLowerCase()}||${String(p.customerName).toLowerCase()}||${kindOf(p.rawRow)}`;
        const supersededKeys = new Set();
        (processed || []).forEach(p => {
            if (p.isSpecialCase && !p.isTotalRow) supersededKeys.add(keyOf(p));
        });
        if (supersededKeys.size === 0) return () => false;
        return (p) => supersededKeys.has(keyOf(p)) && isSupersededOriginalRow(p, commIdx);
    }

    // A saved special case changes the invoice's own commission row instead of
    // sitting under it as a second row (decided 12 Oct 2026). The server still
    // sends the case as its own "New ..." row, so each one is folded into the
    // original it restates: it takes the original's place and every cell the
    // case does not change (dates, override, referral, payout columns), and the
    // original drops out of the rows. `replacedOriginal` keeps it, so deleting
    // the case can put it back and the All-agents totals can take it off the
    // server rollup. Rows with no original (a hand-added customer) stay as
    // they are. Safe to run repeatedly.
    function foldSpecialCaseRows() {
        const sec = state.rawData?.sections?.basic_nfp;
        if (!sec || !Array.isArray(sec.rows) || !Array.isArray(sec.headers)) return;
        const headers = sec.headers, rows = sec.rows;
        const col = (...names) => headers.findIndex(h => names.includes(String(h).toLowerCase().trim()));
        const agentIdx = col("agent"), customerIdx = col("customer");
        const commIdx = col("commission", "commission type"), priceIdx = col("commission price");
        const salesIdx = col("sales price"), nfpIdx = col("net floor price", "netfloor price");
        const remarksIdx = col("remarks"), ganIdx = col("gan lai soon", "gan lai soon (rm)");
        const safwanIdx = col("safwan", "safwan (rm)");
        if (commIdx === -1 || priceIdx === -1) return;

        const kindOf = (r) => {
            const t = String(r[commIdx] || "").toLowerCase();
            if (t.includes("net floor") || t.includes("netfloor")) return "nfp";
            return t.includes("basic") ? "basic" : "";
        };
        // The Agent cell names the agent on the first row of their block only,
        // so the owner of every row is carried forward, as the table does.
        const ownerKeys = () => {
            let a = "", c = "";
            return rows.map(r => {
                const av = agentIdx !== -1 ? String(r[agentIdx] || "").trim() : "";
                if (av && av !== "-") a = av;
                const cv = customerIdx !== -1 ? String(r[customerIdx] || "").trim() : "";
                if (cv && cv !== "-") c = cv;
                return `${a.toLowerCase()}||${c.toLowerCase()}`;
            });
        };
        const isBlank = (v) => { const s = String(v ?? "").trim(); return !s || s === "-"; };

        let keys = ownerKeys();
        for (const r of [...state.specialCaseRowRefs]) {
            const sc = r.specialCaseData;
            if (!sc || String(sc.rowKind || "").toLowerCase() === "gan") continue;
            const ri = rows.indexOf(r);
            const kind = kindOf(r);
            if (ri === -1 || !kind) continue;
            // Already folded: re-apply the original's cells only, since editing
            // the case rewrites the whole row from the form (setRowValues).
            let o = r.replacedOriginal || null;
            if (!o) {
                const oi = rows.findIndex((x, i) => i !== ri && !state.specialCaseRowRefs.has(x)
                    && keys[i] === keys[ri] && kindOf(x) === kind
                    && !String(x[commIdx] || "").toLowerCase().includes("new"));
                if (oi === -1) continue;
                o = rows[oi];
            }

            // The cells this case decides; everything else stays the invoice's.
            const owned = new Set([commIdx, priceIdx]);
            if (kind === "nfp" && nfpIdx !== -1) owned.add(nfpIdx);
            const adj = sc.adjustedSalesPrice;
            if (salesIdx !== -1 && adj !== null && adj !== undefined && String(adj).trim() !== "") owned.add(salesIdx);
            // An Adjusted Cash Price After Discount is the NFP row's price, so
            // that row shows it in place of the invoice's Cash Price.
            const cash = sc.adjustedCashPrice;
            if (salesIdx !== -1 && kind === "nfp" && takesAdjustedCashPrice(sc.specialCaseType)
                && cash !== null && cash !== undefined && String(cash).trim() !== "") owned.add(salesIdx);
            if (remarksIdx !== -1 && !isBlank(r[remarksIdx])) owned.add(remarksIdx);
            if (kind === "basic") {
                [ganIdx, safwanIdx].forEach(i => { if (i !== -1 && !isBlank(r[i])) owned.add(i); });
            }
            for (let ci = 0; ci < headers.length; ci++) {
                if (!owned.has(ci)) r[ci] = o[ci];
            }
            const oi = rows.indexOf(o);
            if (oi !== -1) {
                r.replacedOriginal = o;
                rows.splice(ri, 1);
                rows.splice(rows.indexOf(o), 1, r);
                keys = ownerKeys();
            }
        }
    }

    // Override money always sits on the DOWNLINE agent's detail row while
    // belonging to their upline, and the detail table spells the recipient two
    // different ways. This one is the cell text: "RM 85.00 (Sunny Tan)" is
    // Sunny Tan's, which the rollup states as "RM 85.00 override from
    // Zulkarnain" on Sunny Tan's own row. Credits each amount to the agent
    // named in trailing parentheses, falling back to the row's agent.
    function creditOtherCommissionCell(cellText, rowAgentKey, credit) {
        const text = String(cellText || "").trim();
        if (!text || text === "-") return;
        text.split(/<br\s*\/?>/i).forEach(part => {
            const amount = parseMoneyValue(part);
            if (!amount) return;
            const named = /\(([^()]+)\)\s*$/.exec(part.trim());
            credit(named ? named[1].trim().toLowerCase() : rowAgentKey, amount);
        });
    }

    // The other spelling: an OGM's override is a whole column named after them
    // ("Gan Lai Soon") on every other agent's row, and the money is the OGM's
    // own Other Commission -- again how the rollup already reports it. Matching
    // against agents that actually have a summary row keeps a name deliberately
    // kept out of these reports (Safwan) from being resurrected by its column.
    function overrideColumnsByAgent(headers) {
        const summaryAgents = new Set();
        ((state.rawData?.sections?.agent_summary?.rows) || []).forEach(r => {
            const v = String((r || [])[0] || "").trim().toLowerCase();
            if (v) summaryAgents.add(v);
        });
        const found = [];
        (headers || []).forEach((h, i) => {
            const name = String(h || "").toLowerCase().replace(/\(\s*rm\s*\)/g, "").trim();
            if (name && summaryAgents.has(name)) found.push({ idx: i, agent: name });
        });
        return found;
    }

    // Per-agent figures for the detail rows a filter left visible. The Summary
    // Agent Commission rollup is a whole-month figure built server side, so
    // under the search box or a Payout Stage it has to be recomputed from the
    // surviving rows or it contradicts the table beneath it. Keyed by
    // lowercased agent name.
    function buildFilteredAgentStats(visibleProcessed, creditProcessed, headers) {
        const idx = payoutStageIndexes(headers);
        const otherIdx = headers.findIndex(h => h.toLowerCase().trim() === "override");
        const overrideCols = overrideColumnsByAgent(headers);
        const referralIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral fee");
        const isReplaced = makeIsReplacedPredicate(visibleProcessed, idx.comm);
        const stats = new Map();
        const entryFor = (key) => {
            if (!stats.has(key)) {
                stats.set(key, { commission: 0, basic: 0, nfp: 0, other: 0, otherBy: new Map(),
                                 customers: new Set(), ownRows: 0, referral: 0 });
            }
            return stats.get(key);
        };

        // Commission and customers come from what the filters left on screen.
        (visibleProcessed || []).forEach(p => {
            if (p.isTotalRow) return;
            const entry = entryFor(String(p.fullAgentName).toLowerCase().trim());
            entry.ownRows++;

            // Counted per distinct customer, not per row: an invoice carries a
            // Basic and an NFP row, and both stages can surface both.
            const cust = String(p.customerName || "").trim();
            const custLower = cust.toLowerCase();
            if (cust && cust !== "-" && !custLower.includes("total") && !custLower.includes("summary")) {
                entry.customers.add(custLower);
            }
            // The seller's referral fees on the rows in view, for the
            // summary's Referral Fee column (computeReferralFeeByAgent).
            if (referralIdx !== -1 && !isReplaced(p)) entry.referral += parseMoneyValue(p.rawRow[referralIdx]);

            // Referral stage reports referral earnings only, not Basic
            // Commission carried by the same invoice row.
            if (state.filters.payoutStage === "referral") return;

            if (isReplaced(p) || idx.price === -1) return;
            let val = parseMoneyValue(p.rawRow[idx.price]);
            if (state.filters.payoutStage === "advance") val = advanceCappedValue(p.rawRow, idx, val);
            else if (state.filters.payoutStage === "balance") val = balanceRemainderValue(p.rawRow, idx, val);
            entry.commission += val;
            // Split the same way the hover breakdown reports it.
            const kind = idx.comm === -1 ? "" : String(p.rawRow[idx.comm] || "").toLowerCase();
            if (kind.includes("basic")) entry.basic += val;
            else if (kind.includes("net floor") || kind.includes("netfloor")) entry.nfp += val;
        });

        // Override credits are read from a wider set of rows -- the recipient is
        // normally not the agent whose row carries the money, so the search must
        // not hide it -- and both spellings credit the RECIPIENT, never the row.
        if (state.filters.payoutStage !== "referral") (creditProcessed || []).forEach(p => {
            if (p.isTotalRow) return;
            // Both spellings credit the recipient, and in both the money was
            // earned on THIS row -- so the row's own agent is the source the
            // rollup names in "RM x override from <source>".
            const sourceName = resolveAgentName(p.fullAgentName);
            const credit = (agentKey, amount) => {
                const entry = entryFor(agentKey);
                entry.other += amount;
                // Keep who it came from, not just the running total: the cell
                // itemises each source when unfiltered, and collapsing it to
                // one figure under a filter drops the only place that
                // attribution is shown.
                if (sourceName) entry.otherBy.set(sourceName, (entry.otherBy.get(sourceName) || 0) + amount);
            };
            if (otherIdx !== -1) {
                creditOtherCommissionCell(p.rawRow[otherIdx], String(p.fullAgentName).toLowerCase().trim(), credit);
            }
            overrideCols.forEach(col => {
                const amount = parseMoneyValue(p.rawRow[col.idx]);
                if (amount) credit(col.agent, amount);
            });
        });
        return stats;
    }

    // Mirrors format_senior_override_cell() in build_commission_pack.py, so a
    // filtered Other Commission cell reads exactly like the server rollup it
    // stands in for -- one "RM x override from <agent>" line per source,
    // ordered by name.
    function formatOtherCommissionBreakdown(agentStats) {
        if (!agentStats || !agentStats.other) return "-";
        const parts = [...(agentStats.otherBy || new Map()).entries()]
            .filter(([, amount]) => amount > 0)
            .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
            .map(([name, amount]) => `${formatRM(amount)} override from ${escapeHtml(name)}`);
        // No named source survived (negative-only, or a spelling this build
        // doesn't attribute) -- the total is still true, so show that.
        return parts.length ? parts.join("<br/>") : formatRM(agentStats.other);
    }

    // Payout Stage "Special Case": customers who have paid a deposit but not
    // yet 100% as at the month's end. They are not in the month's own rows
    // (those hold only invoices whose milestone lands in the month), so the
    // server sends them as a separate list and this swaps it in.
    function specialCaseStageOn() {
        return state.activeSection === "basic_nfp"
            && state.filters.payoutStage === "special_case"
            && parseInt(state.activeMonth) >= 7;
    }

    function basicNfpSectionInView() {
        const sec = state.rawData?.sections?.basic_nfp;
        if (!sec || !specialCaseStageOn()) return sec;
        const sc = sec.special_case || {};
        return { ...sec, headers: sc.headers || sec.headers, rows: sc.rows || [], error: sc.error };
    }

    /** A Special Case customer's invoices and approval state, as the server
     *  lists them for the tick: {agent, customer, agent_type, invoices,
     *  approved, approved_later}. Null for anything not on the list. */
    function specialCaseCustomerEntry(agent, customer) {
        const map = state.rawData?.sections?.basic_nfp?.special_case?.customers;
        if (!map) return null;
        const key = `${String(agent || "").trim().toLowerCase()}||${String(customer || "").trim().toLowerCase()}`;
        return map[key] || null;
    }

    function monthName(m) {
        return new Date(2000, parseInt(m, 10) - 1, 1).toLocaleString("en", { month: "long" });
    }

    /** "September 2026" for "2026-09-01"; the text itself if it is not a date. */
    function monthYearOf(dateText) {
        const m = /^(\d{4})-(\d{2})/.exec(String(dateText || ""));
        return m ? `${monthName(m[2])} ${m[1]}` : String(dateText || "");
    }

    // Under Special Case, the Basic hover names the advance an invoice has
    // already earned -- "Advance RM 300.00 on September 2026" -- just above
    // the Original Price line, since the Basic Commission shown is net of it.
    // Nothing for a customer who has not reached the advance trigger.
    function specialCaseAdvanceNote(agentName, custName) {
        if (!specialCaseStageOn()) return "";
        const entry = specialCaseCustomerEntry(agentName, custName);
        return (entry?.items || [])
            .filter(it => Number(it.advance) > 0)
            .map(it => {
                // "RM300" as the advance is spoken of; cents only when it has them.
                const amt = Number(it.advance);
                const rm = Number.isInteger(amt) ? `RM${amt}` : `RM${amt.toFixed(2)}`;
                const early = it.advance_early ? " (approved early)" : "";
                return `<div style="margin-top:6px;"><strong style="font-weight:700;">Advance ${rm} on ${escapeHtml(monthYearOf(it.advance_on))}${early}</strong></div>`;
            })
            .join("");
    }

    // The approval popup. Clicking a Special Case customer's row (admins only)
    // opens it with what approving would pay this month. Approving -- and
    // withdrawing -- takes two steps by the same person: the action, then a
    // second confirmation where the word APPROVE / WITHDRAW has to be typed.
    // Nothing is saved, and nothing is left pending, until that second step.
    //
    // A customer whose deposit is still below the advance trigger is offered a
    // choice first: the RM 300 advance alone (paid in the Advance run; the rest
    // waits), or the full Basic Commission (paid in Balance Payout).
    let payoutApprovalEntry = null;
    // The clicked customer's rows copied from Summary Agent by Customer, so the
    // popup shows them exactly as the page does (user, 2026-11-18).
    let payoutApprovalTableHtml = "";

    /** The customer's rows of the page table, cloned with the page's header.
     *  Cells merged down from a row above (the agent cell) are carried into
     *  the copy, and every merge is cut to the customer's own rows. */
    function cloneCustomerRowsTable(clickedTr) {
        const table = clickedTr && clickedTr.closest("table");
        const tbody = clickedTr && clickedTr.parentElement;
        if (!table || !tbody) return "";
        const key = clickedTr.dataset.scKey;
        const rows = [...tbody.rows];
        // Expand rowspans into a grid: grid[r][c] = the td covering that slot.
        const grid = [];
        const carry = [];   // per column: { td, left }
        rows.forEach((tr, r) => {
            const line = [];
            let c = 0;
            const place = () => { while (carry[c] && carry[c].left > 0) { line[c] = carry[c].td; carry[c].left--; c++; } };
            place();
            [...tr.cells].forEach(td => {
                place();
                for (let k = 0; k < (td.colSpan || 1); k++) {
                    line[c] = td;
                    carry[c] = { td, left: (td.rowSpan || 1) - 1 };
                    c++;
                }
            });
            place();
            grid[r] = line;
        });
        const picked = rows.map((tr, r) => r).filter(r => rows[r].dataset.scKey === key);
        if (!picked.length) return "";
        const pickedSet = new Set(picked);
        const outRows = picked.map(r => {
            const out = document.createElement("tr");
            out.className = rows[r].className;
            const seen = new Set();
            (grid[r] || []).forEach(td => {
                if (!td || seen.has(td)) return;
                seen.add(td);
                if (r > 0 && pickedSet.has(r - 1) && (grid[r - 1] || []).includes(td)) return;
                let span = 1;
                while (pickedSet.has(r + span) && (grid[r + span] || []).includes(td)) span++;
                const copy = td.cloneNode(true);
                copy.rowSpan = span;
                copy.removeAttribute("title");
                copy.style.cursor = "default";
                out.appendChild(copy);
            });
            return out.outerHTML;
        }).join("");
        const thead = table.tHead ? table.tHead.cloneNode(true).outerHTML : "";
        return `<table class="${table.className}" style="width:100%;" data-popup-copy="1">${thead}<tbody>${outRows}</tbody></table>`;
    }
    let payoutApprovalStep = 1;
    let payoutApprovalKind = null;     // "full" | "advance" | null (not chosen yet)

    function payoutApprovalPeriod() {
        return `${monthName(state.activeMonth)} ${state.activeYear}`;
    }

    /** What the popup is for: "withdraw-full", "withdraw-advance", "view"
     *  (approved for a later month), or "approve". */
    function payoutApprovalMode(entry) {
        if (entry.approved) return "withdraw-full";
        if (entry.approved_later || entry.advance_approved_later) return "view";
        if (entry.advance_approved) return "withdraw-advance";
        return "approve";
    }

    function findCustomerRowForKind(agentName, customerName, kind) {
        const sec = (typeof basicNfpSectionInView === "function" ? basicNfpSectionInView() : null) || state.rawData?.sections?.basic_nfp;
        const allRows = (sec?.rows || []).concat(state.rawData?.sections?.basic_nfp?.rows || []);
        const headers = sec?.headers || state.rawData?.sections?.basic_nfp?.headers || [];
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const custIdx = headers.findIndex(h => h.toLowerCase().trim() === "customer");
        const commIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "commission" || n === "commission type";
        });
        const wantAgent = String(agentName || "").toLowerCase().trim();
        const wantCust = String(customerName || "").toLowerCase().trim();
        let currentAgent = "";
        for (let i = 0; i < allRows.length; i++) {
            const r = allRows[i];
            if (agentIdx !== -1 && r[agentIdx]) currentAgent = String(r[agentIdx]).toLowerCase().trim();
            const rCust = custIdx !== -1 ? String(r[custIdx] || "").toLowerCase().trim() : "";
            if (wantCust && rCust === wantCust && (!wantAgent || currentAgent === wantAgent)) {
                const commVal = commIdx !== -1 ? String(r[commIdx] || "").toLowerCase() : "";
                if (kind === "nfp" && (commVal.includes("net floor") || commVal.includes("netfloor"))) {
                    return r;
                }
                if (kind === "basic" && commVal.includes("basic")) {
                    return r;
                }
            }
        }
        return null;
    }

    function openAdjustSpecialCaseFromApproval(entry, kind) {
        if (!entry) return;
        const pair = findSpecialCasePairByKind(entry.agent, entry.customer, kind);
        if (pair && pair.length > 0) {
            const rowWithData = pair.find(r => r && r.specialCaseData) || pair[0];
            openEditSpecialCaseModal(rowWithData);
        } else {
            const row = findCustomerRowForKind(entry.agent, entry.customer, kind);
            openAddSpecialCaseModal(entry.agent, entry.customer, row || []);
            if (!row || state.specialCaseRowKind !== kind) {
                state.specialCaseRowKind = kind;
                setSpecialCaseTypeOptions(kind);
                const titleEl = document.querySelector("#specialCaseModal h3");
                if (titleEl) titleEl.textContent = specialCaseTitleForKind(kind);
            }
        }
    }

    function payoutApprovalOffersChoice(entry) {
        return payoutApprovalMode(entry) === "approve" && (entry.advance_invoices || []).length > 0;
    }

    // What approving pays, split three ways: the agent's own commission, the
    // overrides up the chain, and the referral fee. A full approval pays all
    // three with the balance; the advance alone pays only the advance.
    function payoutApprovalParts(entry, kind) {
        const sum = (fn) => (entry.items || []).reduce((s, it) => s + (Number(fn(it)) || 0), 0);
        if (kind === "advance") {
            const advance = sum(it => it.advance_option);
            return { agent: advance, override: 0, referral: 0, total: advance };
        }
        const agent = sum(it => it.payable);
        const override = sum(it => (it.overrides || []).reduce((s, o) => s + (Number(o.amount) || 0), 0));
        const referral = sum(it => it.referral_fee);
        return { agent, override, referral, total: agent + override + referral };
    }

    function payoutApprovalTotal(entry) {
        return payoutApprovalParts(entry, payoutApprovalKind).total;
    }

    function payoutApprovalWord(entry) {
        return payoutApprovalMode(entry).startsWith("withdraw") ? "WITHDRAW" : "APPROVE";
    }

    function formatApprovedAt(at) {
        const d = new Date(at);
        return isNaN(d) ? String(at || "") : d.toLocaleString("en-MY", {
            day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
    }

    /** The popup's copied table as it reads for the choice made: under
     *  "Advance RM300" each Basic Commission row's Commission Price shows the
     *  advance that would be paid (user, 2026-11-18). */
    function payoutApprovalTableForKind(html, entry, kind) {
        if (!html) return html;
        const box = document.createElement("div");
        box.innerHTML = html;
        const table = box.querySelector("table");
        if (!table) return html;
        const headRow = [...(table.tHead ? table.tHead.rows : [])]
            .find(tr => /commission price/i.test(tr.textContent));
        const heads = [...(headRow ? headRow.cells : [])]
            .map(th => th.textContent.replace(/\s+/g, " ").trim().toLowerCase());
        const priceCol = heads.findIndex(h => h.startsWith("commission price"));
        const commCol = heads.findIndex(h => h === "commission" || (h.startsWith("commission") && !h.startsWith("commission price")));
        if (priceCol === -1 || commCol === -1) return html;
        // Expand rowspans so a column index finds its cell on every row.
        const carry = [];
        const grid = [...table.tBodies[0].rows].map(tr => {
            const line = [];
            let c = 0;
            const place = () => { while (carry[c] && carry[c].left > 0) { line[c] = carry[c].td; carry[c].left--; c++; } };
            [...tr.cells].forEach(td => {
                place();
                for (let k = 0; k < (td.colSpan || 1); k++) { line[c] = td; carry[c] = { td, left: (td.rowSpan || 1) - 1 }; c++; }
            });
            place();
            return line;
        });
        const basicRows = grid.filter(line => line[commCol]
            && /basic/i.test(line[commCol].textContent) && line[priceCol]);
        const nfpRows = grid.filter(line => line[commCol]
            && /net\s*floor/i.test(line[commCol].textContent) && line[priceCol]);

        if (kind === "advance" || (!kind && payoutApprovalOffersChoice(entry))) {
            const items = (entry.items || []).filter(it => Number(it.advance_option) > 0);
            basicRows.forEach((line, i) => {
                const amount = basicRows.length === 1 ? payoutApprovalParts(entry, "advance").total
                    : Number((items[i] || {}).advance_option) || 0;
                line[priceCol].innerHTML = amount ? formatRM(amount) : "-";
            });
            // The Net Floor Price commission waits for the balance, so under the
            // advance it has no value yet -- as on the Advance RM 300 list.
            nfpRows.forEach(line => { line[priceCol].innerHTML = "-"; });
        } else if (kind === "full") {
            basicRows.forEach((line, i) => {
                const it = (entry.items || [])[i] || {};
                const basicAmt = (Number(it.basic) || 0) - (Number(it.advance) || 0);
                line[priceCol].innerHTML = basicAmt ? formatRM(basicAmt) : "-";
                line[priceCol].setAttribute("data-adjust-kind", "basic");
                line[priceCol].style.cursor = "pointer";
                line[priceCol].title = "Click to adjust Special Case Basic Commission";
                line[priceCol].classList.add("clickable-special-case");
                if (line[commCol]) {
                    line[commCol].setAttribute("data-adjust-kind", "basic");
                    line[commCol].style.cursor = "pointer";
                    line[commCol].title = "Click to adjust Special Case Basic Commission";
                    line[commCol].classList.add("clickable-special-case");
                }
            });
            nfpRows.forEach((line, i) => {
                const it = (entry.items || [])[i] || {};
                const nfpAmt = Number(it.nfp) || 0;
                line[priceCol].innerHTML = nfpAmt ? formatRM(nfpAmt) : "-";
                line[priceCol].setAttribute("data-adjust-kind", "nfp");
                line[priceCol].style.cursor = "pointer";
                line[priceCol].title = "Click to adjust Special Case Net Floor Price";
                line[priceCol].classList.add("clickable-special-case");
                if (line[commCol]) {
                    line[commCol].setAttribute("data-adjust-kind", "nfp");
                    line[commCol].style.cursor = "pointer";
                    line[commCol].title = "Click to adjust Special Case Net Floor Price";
                    line[commCol].classList.add("clickable-special-case");
                }
            });
        }
        return box.innerHTML;
    }

    /** Under the popup's table: every payment on the customer's invoices with
     *  its Paid on and Created at (user, 2026-11-18: Tor Sok Chin, paid on
     *  2026-11-01, created at 2026-11-03). */
    function payoutApprovalPaymentDetails(entry) {
        const items = (entry.items || []).filter(it => (it.payments || []).length);
        if (!items.length) return "";
        const many = items.length > 1;
        const lines = items.flatMap(it => it.payments.map(p =>
            `<div>${many ? `${escapeHtml(it.invoice)}: ` : ""}${formatRM(p.amount)} - paid on ${escapeHtml(p.paid_on || "-")}, created at ${escapeHtml(p.created_at || "-")}</div>`)).join("");
        return `<div class="status-text" style="margin:12px 0 0;font-size:12px;">${lines}</div>`;
    }

    function openPayoutApprovalModal(entry, clickedTr) {
        const modal = document.getElementById("payoutApprovalModal");
        if (!modal) return;
        payoutApprovalEntry = entry;
        payoutApprovalTableHtml = cloneCustomerRowsTable(clickedTr);
        payoutApprovalStep = 1;
        const mode = payoutApprovalMode(entry);
        payoutApprovalKind = mode === "withdraw-advance" ? "advance"
            : payoutApprovalOffersChoice(entry) ? null : "full";
        document.getElementById("payoutApprovalTitle").textContent =
            mode === "withdraw-full" ? "Special Case Payout - Approved"
            : mode === "withdraw-advance" ? "Special Case Payout - Advance Approved"
            : mode === "view" ? "Special Case Payout" : "Approve Special Case Payout";
        renderPayoutApprovalSummary();

        document.getElementById("payoutApprovalConfirmStep").style.display = "none";
        const action = document.getElementById("payoutApprovalActionBtn");
        action.style.display = mode === "view" ? "none" : "";
        action.textContent = mode === "withdraw-full" ? "Withdraw approval"
            : mode === "withdraw-advance" ? "Withdraw advance approval" : "Approve";
        action.className = mode.startsWith("withdraw") ? "btn btn-secondary" : "btn btn-primary";
        // With a choice on offer, nothing can be approved until one is picked.
        action.disabled = mode === "approve" && !payoutApprovalKind;
        document.getElementById("payoutApprovalCancelBtn").textContent = mode === "view" ? "Close" : "Cancel";
        modal.style.display = "flex";
    }

    function renderPayoutApprovalSummary() {
        const entry = payoutApprovalEntry;
        if (!entry) return;
        const mode = payoutApprovalMode(entry);
        const kind = payoutApprovalKind;
        const period = payoutApprovalPeriod();
        const parts = payoutApprovalParts(entry, kind || "full");

        // Current payment is the latest -- everything received up to today, as
        // on the Basic Commission hover -- falling back to what had been paid
        // by the month's end for a payload built before that figure existed.
        const latestPayments = state.rawData?.sections?.basic_nfp?.payout_policies
            ?.[String(entry.customer || "").toLowerCase().trim()] || [];
        const muted = (text) => `<br><span style="color:var(--text-muted);font-size:11px;">${text}</span>`;
        const itemRows = (entry.items || []).map(it => {
            const now = latestPayments.find(e => e.invoice === it.invoice && e.paid_pct) || it;
            // Basic is what a full approval pays: the whole commission less
            // the advance (paid earlier, or in this month's Advance run).
            const basicNow = (Number(it.basic) || 0) - (Number(it.advance) || 0);
            // How the figure is reached, as bullets under it:
            //   • Basic Commission RM 1,144.00
            //   • Less Advance RM 300.00 on September 2026
            const advanceNote = it.advance
                ? `<ul style="margin:4px 0 0; padding-left:16px; text-align:left; font-size:11px; color:var(--text-muted);">
                       <li>Basic Commission ${formatRM(it.basic)}</li>
                       <li>Less Advance ${formatRM(it.advance)} on ${escapeHtml(monthYearOf(it.advance_on))}${it.advance_early ? " (approved early)" : ""}</li>
                   </ul>`
                : "";
            return `
            <tr>
                <td>${escapeHtml(it.invoice)}</td>
                <td>${escapeHtml(entry.customer)}</td>
                <td>${escapeHtml(resolveAgentName(entry.agent))}</td>
                <td class="numeric"><strong>${formatRM(basicNow)}</strong>${advanceNote}</td>
                <td class="numeric"><strong>${formatRM(it.nfp)}</strong></td>
                <td class="numeric">${(it.overrides || []).length
                    ? it.overrides.map(o => `<strong>${formatRM(o.amount)}</strong>${muted(escapeHtml(resolveAgentName(o.name)))}`).join("<br>")
                    : "-"}</td>
                <td class="numeric">${Number(it.referral_fee)
                    ? `<strong>${formatRM(it.referral_fee)}</strong>${muted(escapeHtml(it.referral_name))}` : "-"}</td>
                <td class="numeric"><strong>${escapeHtml(now.paid_pct)}%</strong>${muted(`${formatRM(now.paid)} of ${formatRM(now.total)}`)}</td>
            </tr>`;
        }).join("");

        // The choice, for a deposit still below the advance trigger.
        let choice = "";
        if (payoutApprovalOffersChoice(entry)) {
            const fullParts = payoutApprovalParts(entry, "full");
            const advParts = payoutApprovalParts(entry, "advance");
            const option = (value, title, detail) => `
                <label style="display:flex;gap:8px;align-items:flex-start;padding:8px 10px;margin:0 0 6px;
                    border:1px solid ${kind === value ? "var(--accent-blue, #2563eb)" : "#cbd5e1"};border-radius:6px;cursor:pointer;">
                    <input type="radio" name="payoutApprovalKind" value="${value}" ${kind === value ? "checked" : ""} style="margin-top:2px;">
                    <span><strong>${title}</strong>${detail ? `<br><span style="font-size:11.5px;color:var(--text-muted);">${detail}</span>` : ""}</span>
                </label>`;
            // An earlier month's advance never marked Paid moves here either
            // way (user, 7 Dec 2026: "move all to november").
            const from = entry.advance_move_from || "an earlier month";
            choice = `
                <p class="status-text" style="margin:0 0 8px;font-weight:600;">
                    ${entry.advance_move
                        ? `This customer's ${escapeHtml(from)} advance is not marked Paid yet. Choose which to approve?`
                        : "This customer's deposit has not reached the advance yet. Choose which to approve?"}</p>
                ${option("advance", "Only Advance (RM 300)", entry.advance_move
                    ? `Move the ${escapeHtml(from)} advance ${formatRM(advParts.total)} to ${escapeHtml(period)}; balance will be paid when completed`
                    : `Pay out advance ${formatRM(advParts.total)} only; balance will be paid when completed`)}
                ${option("full", "Full Commission", entry.advance_move
                    ? `Pay out full commission ${formatRM(fullParts.total)} in ${escapeHtml(period)}, the ${escapeHtml(from)} advance included`
                    : `Pay out full commission ${formatRM(fullParts.total)}`)}
                <div style="height:8px;"></div>`;
        }

        let status;
        if (mode === "withdraw-full") {
            status = `<p class="status-text" style="margin:14px 0 0;color:var(--success, #15803d);font-weight:600;">
                Approved for ${escapeHtml(period)} by ${escapeHtml(entry.approved_by || "-")} on ${escapeHtml(formatApprovedAt(entry.approved_at))}.</p>
                <p class="status-text" style="margin:6px 0 0;font-size:11.5px;color:var(--text-muted);">
                Withdrawing takes it out of All Payouts and Balance Payout for ${escapeHtml(period)} and puts the customer back in Special Case.</p>`;
        } else if (mode === "withdraw-advance") {
            status = `<p class="status-text" style="margin:14px 0 0;color:var(--success, #15803d);font-weight:600;">
                Advance approved for ${escapeHtml(period)} by ${escapeHtml(entry.advance_approved_by || "-")} on ${escapeHtml(formatApprovedAt(entry.advance_approved_at))}.</p>
                <p class="status-text" style="margin:6px 0 0;font-size:11.5px;color:var(--text-muted);">
                Withdrawing takes the advance out of Advance RM 300 for ${escapeHtml(period)}. The balance can be approved from Special Case in a later month.</p>`;
        } else if (mode === "view") {
            const later = entry.approved_later
                ? `Already approved for ${escapeHtml(entry.approved_later)} by ${escapeHtml(entry.approved_by || "-")}.`
                : `Advance already approved for ${escapeHtml(entry.advance_approved_later)} by ${escapeHtml(entry.advance_approved_by || "-")}.`;
            status = `<p class="status-text" style="margin:14px 0 0;color:var(--text-muted);font-weight:600;">
                ${later} Open ${escapeHtml(entry.approved_later || entry.advance_approved_later)} to withdraw it.</p>`;
        } else {
            status = "";
        }
        // The full-approval note sits beside the Approve / Cancel buttons
        // (user, 2026-11-18); every other note stays above them.
        const footerNote = document.getElementById("payoutApprovalFooterNote");
        if (footerNote) {
            footerNote.textContent = status !== "" || mode !== "approve" ? ""
                : kind === "advance"
                ? `Approving moves the customer to Advance RM 300 for ${period}, and they are not paid again when they reach 4.4%.`
                : `Approving moves the customer to All Payouts and Balance Payout for ${period}, and they are not paid again when they reach 75% or 100%.`;
        }

        // The total follows the choice; with none made yet it waits for one.
        let totals = "";
        if (mode === "withdraw-advance" || kind === "advance") {
            const amt = payoutApprovalParts(entry, "advance").total
                || (entry.items || []).reduce((s, it) => s + (Number(it.advance) || 0), 0);
            totals = `<p class="status-text" style="margin:12px 0 0;font-size:14px;">
                Advance payable in ${escapeHtml(period)}: <strong>${formatRM(amt)}</strong></p>`;
        } else if (kind === "full" || mode !== "approve") {
            totals = `<p class="status-text" style="margin:12px 0 0;font-size:12px;color:var(--text-muted);">
                Agent commission ${formatRM(parts.agent)} &middot; Override ${formatRM(parts.override)}
                &middot; Referral fee ${formatRM(parts.referral)}</p>
                <p class="status-text" style="margin:4px 0 0;font-size:14px;">
                Total payable in ${escapeHtml(period)}: <strong>${formatRM(parts.total)}</strong></p>`;
        }

        const adjustToolbar = kind === "full" ? `
            <div class="special-case-adjust-toolbar" style="display:flex; gap:10px; margin:0 0 12px; align-items:center; flex-wrap:wrap; padding:8px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px;">
                <span style="font-size:12px; font-weight:600; color:var(--text-muted, #64748b);">Adjust Commission:</span>
                <button type="button" class="btn btn-secondary btn-sm" id="adjustSpecialCaseBasicBtn" style="font-size:12px; padding:5px 12px; cursor:pointer; font-weight:600; display:inline-flex; align-items:center; gap:5px;">
                    ✏️ Special Case Basic Commission
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="adjustSpecialCaseNfpBtn" style="font-size:12px; padding:5px 12px; cursor:pointer; font-weight:600; display:inline-flex; align-items:center; gap:5px;">
                    ✏️ Special Case Net Floor Price
                </button>
            </div>` : "";

        const summary = document.getElementById("payoutApprovalSummary");
        summary.innerHTML = `
            ${choice}
            ${adjustToolbar}
            <div style="overflow-x:auto;">
            ${payoutApprovalTableForKind(payoutApprovalTableHtml, entry, kind) || `<table class="data-table" style="width:100%;font-size:12px;">
                <thead><tr><th>Invoice</th><th>Customer</th><th>Agent</th><th>Basic Commission</th>
                    <th>Net Floor Price Commission</th><th>Override</th><th>Referral Fee</th>
                    <th>Current Payment</th></tr></thead>
                <tbody>${itemRows}</tbody>
            </table>`}</div>
            ${payoutApprovalPaymentDetails(entry)}
            ${totals}
            ${status}`;

        if (kind === "full") {
            const basicBtn = summary.querySelector("#adjustSpecialCaseBasicBtn");
            if (basicBtn) {
                basicBtn.addEventListener("click", () => {
                    openAdjustSpecialCaseFromApproval(entry, "basic");
                });
            }
            const nfpBtn = summary.querySelector("#adjustSpecialCaseNfpBtn");
            if (nfpBtn) {
                nfpBtn.addEventListener("click", () => {
                    openAdjustSpecialCaseFromApproval(entry, "nfp");
                });
            }
            summary.querySelectorAll('[data-adjust-kind]').forEach(el => {
                el.addEventListener("click", () => {
                    const k = el.getAttribute("data-adjust-kind");
                    openAdjustSpecialCaseFromApproval(entry, k);
                });
            });
        }
        summary.querySelectorAll('input[name="payoutApprovalKind"]').forEach(radio => {
            radio.addEventListener("change", () => {
                payoutApprovalKind = radio.value;
                // A new choice starts the confirmation again.
                payoutApprovalStep = 1;
                document.getElementById("payoutApprovalConfirmStep").style.display = "none";
                const action = document.getElementById("payoutApprovalActionBtn");
                action.textContent = "Approve";
                action.disabled = false;
                renderPayoutApprovalSummary();
            });
        });
    }

    function closePayoutApprovalModal() {
        const modal = document.getElementById("payoutApprovalModal");
        if (modal) modal.style.display = "none";
        payoutApprovalEntry = null;
        payoutApprovalStep = 1;
        payoutApprovalKind = null;
    }

    function payoutApprovalConfirmReady() {
        const input = document.getElementById("payoutApprovalConfirmInput");
        const action = document.getElementById("payoutApprovalActionBtn");
        if (!payoutApprovalEntry || !input || !action || payoutApprovalStep !== 2) return;
        action.disabled = input.value.trim().toUpperCase() !== payoutApprovalWord(payoutApprovalEntry);
    }

    async function payoutApprovalAction() {
        const entry = payoutApprovalEntry;
        if (!entry) return;
        const mode = payoutApprovalMode(entry);
        if (mode === "view" || !payoutApprovalKind) return;
        const kind = payoutApprovalKind;
        const action = document.getElementById("payoutApprovalActionBtn");
        const approving = mode === "approve";
        const word = payoutApprovalWord(entry);
        const period = payoutApprovalPeriod();
        const what = kind === "advance" ? "the advance" : "the payout";
        const doneLabel = approving ? "Confirm approval" : "Confirm withdrawal";

        if (payoutApprovalStep === 1) {
            // Second verification: same person, straight away, never pending.
            payoutApprovalStep = 2;
            document.getElementById("payoutApprovalConfirmText").innerHTML = approving
                ? `Second confirmation: approve ${kind === "advance" ? "<strong>Advance RM300</strong> of" : ""}
                   <strong>${formatRM(payoutApprovalTotal(entry))}</strong> for
                   <strong>${escapeHtml(entry.customer)}</strong> in <strong>${escapeHtml(period)}</strong>?
                   Type <strong>${word}</strong> to confirm.`
                : `Second confirmation: withdraw the ${escapeHtml(period)} approval of ${what} for
                   <strong>${escapeHtml(entry.customer)}</strong>? Type <strong>${word}</strong> to confirm.`;
            const input = document.getElementById("payoutApprovalConfirmInput");
            input.value = "";
            input.placeholder = word;
            document.getElementById("payoutApprovalConfirmStep").style.display = "";
            action.textContent = doneLabel;
            action.disabled = true;
            input.focus();
            return;
        }

        if (document.getElementById("payoutApprovalConfirmInput").value.trim().toUpperCase() !== word) return;
        action.disabled = true;
        action.textContent = "Saving…";
        try {
            const res = await fetch("/api/payout-approvals", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    agent_type: entry.agent_type,
                    year: state.activeYear,
                    month: state.activeMonth,
                    // The advance goes only on the invoices still short of it.
                    invoices: approving && kind === "advance" ? entry.advance_invoices : entry.invoices,
                    agent: entry.agent,
                    customer: entry.customer,
                    approved: approving,
                    kind,
                    // Full approval of a moved advance approves the advance too.
                    move_advance: approving && !!entry.advance_move,
                }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                alert(body.error || "Could not save the approval.");
                action.disabled = false;
                action.textContent = doneLabel;
                return;
            }
            closePayoutApprovalModal();
            // Every month's payout depends on the approval, so the figures
            // come back from the server rather than being patched here.
            await fetchData();
        } catch (err) {
            console.error("Failed to save the payout approval:", err);
            alert("Could not save the approval: " + err.message);
            action.disabled = false;
            action.textContent = doneLabel;
        }
    }

    // The three commission totals are a whole-month figure, not a property of
    // whichever table is on screen, so every section shows the same cards. They
    // are rebuilt from the basic_nfp payload rather than the active section's
    // rows, which carry no commission columns of their own. Headers are used
    // exactly as the payload gives them, so column indexes stay aligned.
    /** The invoice date a Basic & NFP row belongs to. A Net Floor Price row
     *  shows "-" under Invoice Date and sits under its Basic Commission row,
     *  so it inherits that row's date -- until a new customer starts. */
    function carryInvoiceDate(row, customerIdx, invDateIdx, current, currentCustomer) {
        const date = invDateIdx !== -1 ? String(row[invDateIdx] || "").trim().slice(0, 10) : "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
        // The NFP row repeats its customer's name, so only a different name
        // starts a new customer.
        const cust = customerIdx !== -1 ? String(row[customerIdx] || "").trim() : "";
        return cust && cust !== currentCustomer ? "" : current;
    }

    function buildBasicNfpProcessed() {
        const sec = basicNfpSectionInView();
        if (!sec || !sec.headers || !sec.rows) return null;
        const headers = sec.headers;
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const customerIdx = headers.findIndex(h => h.toLowerCase().trim() === "customer");
        const invDateIdx = headers.findIndex(h => h.toLowerCase().trim() === "invoice date");
        let curAgent = "", curCustomer = "", curInvDate = "";
        const processed = sec.rows.map(row => {
            if (agentIdx !== -1 && row[agentIdx] && String(row[agentIdx]).trim()) curAgent = String(row[agentIdx]).trim();
            curInvDate = carryInvoiceDate(row, customerIdx, invDateIdx, curInvDate, curCustomer);
            if (customerIdx !== -1 && row[customerIdx] && String(row[customerIdx]).trim()) curCustomer = String(row[customerIdx]).trim();
            const n = curAgent.toLowerCase();
            return {
                rawRow: [...row], originalRow: row,
                fullAgentName: curAgent, customerName: curCustomer, invoiceDate: curInvDate,
                isTotalRow: n.includes("total") || n.includes("summary") || n.includes("grand"),
                isSpecialCase: state.specialCaseRowRefs.has(row)
            };
        });
        return { processed, headers };
    }

    function renderSectionTotalCards() {
        const built = buildBasicNfpProcessed();
        // No payload yet (first paint, or a failed fetch): render empty cards
        // rather than nothing, so the row does not jump when data arrives.
        if (!built) { renderBasicNfpTotalCards([], []); return; }
        renderBasicNfpTotalCards(built.processed, built.headers);
    }

    function renderBasicNfpTotalCards(processed, headers, agentStats, agentsInView) {
        if (!rateCardsContainer) return;
        rateCardsContainer.innerHTML = "";
        rateCardsContainer.classList.remove("hidden");

        let totalCommission = 0, totalOtherCommission = 0, totalReferralFee = 0, totalSales = 0;

        const commPriceIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission price");
        const otherCommIdx = headers.findIndex(h => h.toLowerCase().trim() === "override");
        const referralFeeIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral fee");
        const salesIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "sales price" || n === "total amount";
        });
        const commIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "commission" || n === "commission type";
        });

        // Every invoice contributes TWO rows -- a "Basic Commission" row and a
        // paired "Net Floor Price Commission" row -- and both carry the same
        // Sales Price. Summing the column blind would double-count every
        // invoice, so Total Sales counts the Basic row only. A customer with
        // NFP-only source rows still gets a Basic row (its shared columns are
        // backfilled server-side), so nothing is missed. Matches "New Basic
        // Commission" too, which is how a special case restates the pair.
        const isBasicRow = (p) => commIdx !== -1
            && String(p.rawRow[commIdx] || "").toLowerCase().includes("basic");
        const stageIdx = payoutStageIndexes(headers);
        const rm300ColIdx = stageIdx.rm300;

        const isReplaced = makeIsReplacedPredicate(processed, commIdx);

        // On the Basic & NFP tab, the search box and Payout Stage filter should
        // narrow these cards to match the detail table below them (so picking
        // "Advance RM 300" shows the advance total, not the whole month's). Every
        // other tab keeps showing the whole month's figure, same as before.
        const payoutStageOn = state.activeSection === "basic_nfp"
            && state.filters.payoutStage !== "all"
            && (state.filters.payoutStage === "referral"
                || (parseInt(state.activeMonth) >= 7 && rm300ColIdx !== -1));
        const searchOn = state.activeSection === "basic_nfp" && !!state.filters.search;
        const filtersActive = payoutStageOn || searchOn;

        const passesPayoutStage = (rawRow) =>
            rowPassesPayoutStage(rawRow, stageIdx, state.filters.payoutStage);

        const isVisible = (p) => {
            if (!filtersActive) return true;
            if (searchOn && !matchesSearch(p.fullAgentName, p.customerName, p.invoiceDate || "")) return false;
            if (payoutStageOn && !passesPayoutStage(p.rawRow)) return false;
            return true;
        };

        if (state.activeAgentType === "all" && !filtersActive) {
            // "All" sources the cards from the Summary Agent Commission rollup
            // (agent_summary) rather than the raw basic_nfp detail rows. That
            // rollup is built server-side from the ORIGINAL invoices, so it is
            // corrected by the same delta: add the new figures, remove the ones
            // they replace.
            const agSummary = state.rawData?.sections?.agent_summary;
            totalCommission = sumAgentSummaryColumn(agSummary, "commission price");
            totalOtherCommission = sumAgentSummaryColumn(agSummary, "other commission");
            totalReferralFee = sumAgentSummaryColumn(agSummary, "referral fee");
            // One row per agent in the rollup, so this can't double-count.
            totalSales = sumAgentSummaryColumn(agSummary, "sales price");

            (processed || []).forEach(p => {
                if (p.isTotalRow) return;
                // A case folded into its original row (foldSpecialCaseRows)
                // carries that original, which the rollup still counts.
                const folded = p.originalRow && p.originalRow.replacedOriginal;
                // A Gan-only case is stored on the invoice's own Basic row and
                // restates nothing, so the rollup already holds that figure.
                if (String(p.originalRow?.specialCaseData?.rowKind || "").toLowerCase() === "gan") return;
                if (commPriceIdx !== -1) {
                    if (p.isSpecialCase) totalCommission += parseMoneyValue(p.rawRow[commPriceIdx]);
                    else if (isReplaced(p)) totalCommission -= parseMoneyValue(p.rawRow[commPriceIdx]);
                    if (p.isSpecialCase && folded) totalCommission -= parseMoneyValue(folded[commPriceIdx]);
                }
                // A special case can restate the sales price (Adjusted Sales
                // Price), so apply the same add-new / remove-replaced delta.
                if (salesIdx !== -1 && isBasicRow(p)) {
                    if (p.isSpecialCase) totalSales += parseMoneyValue(p.rawRow[salesIdx]);
                    else if (isReplaced(p)) totalSales -= parseMoneyValue(p.rawRow[salesIdx]);
                    if (p.isSpecialCase && folded) totalSales -= parseMoneyValue(folded[salesIdx]);
                }
            });
        } else {
            // With a filter active (or a single agent type), the rollup above
            // can't be sliced by row, so sum the visible detail rows directly.
            (processed || []).forEach(p => {
                if (p.isTotalRow) return;
                if (isReplaced(p)) return;
                if (!isVisible(p)) return;
                // An approved Special Case customer is paid this month, so it
                // is no longer part of the "not yet payable" figure.
                if (specialCaseStageOn() && specialCaseCustomerEntry(p.fullAgentName, p.customerName)?.approved) return;
                if (commPriceIdx !== -1) {
                    let val = parseMoneyValue(p.rawRow[commPriceIdx]);
                    if (payoutStageOn && state.filters.payoutStage === "advance") val = advanceCappedValue(p.rawRow, stageIdx, val);
                    else if (payoutStageOn && state.filters.payoutStage === "balance") val = balanceRemainderValue(p.rawRow, stageIdx, val);
                    totalCommission += val;
                }
                if (otherCommIdx !== -1 && !agentStats) totalOtherCommission += parseMoneyValue(p.rawRow[otherCommIdx]);
                if (referralFeeIdx !== -1) totalReferralFee += parseMoneyValue(p.rawRow[referralFeeIdx]);
                // Not stage-capped: an invoice's sales value is the same
                // figure whether the advance or the balance is being paid.
                if (salesIdx !== -1 && isBasicRow(p)) totalSales += parseMoneyValue(p.rawRow[salesIdx]);
            });

            // Other Commission follows the RECIPIENT, not the row it sits on:
            // the RM 85.00 written on Zulkarnain's row is Sunny Tan's money, so
            // filtering to Zulkarnain owes RM 0 and filtering to Sunny Tan owes
            // RM 85.00. Summing the visible rows' cells would report the exact
            // opposite, so the per-agent credits are used instead.
            if (agentStats) {
                totalOtherCommission = 0;
                agentStats.forEach((s, name) => {
                    if (!agentsInView || agentsInView.has(name)) totalOtherCommission += s.other;
                });
            }
        }

        function makeTotalCard(label, value) {
            const card = document.createElement("div");
            card.className = "card metric-card rate-card";
            card.innerHTML = `<div class="metric-details">
                <span class="metric-label">${label}</span>
                <span class="metric-value">${formatRM(value)}</span>
            </div>`;
            return card;
        }

        if (state.activeSection === "basic_nfp" && state.filters.payoutStage === "referral") {
            rateCardsContainer.appendChild(makeTotalCard("Total Referral Fee (RM)", totalReferralFee));
            return;
        }
        rateCardsContainer.appendChild(makeTotalCard("Total Sales (RM)", totalSales));
        // Special Case customers have not paid in full, so nothing listed
        // there is owed yet -- the card must not read as this month's payout.
        rateCardsContainer.appendChild(makeTotalCard(specialCaseStageOn()
            ? "Potential Commission (RM) - not yet payable" : "Total Commission (RM)", totalCommission));
        rateCardsContainer.appendChild(makeTotalCard("Total Other Commission (RM)", totalOtherCommission));
        rateCardsContainer.appendChild(makeTotalCard("Total Referral Fee (RM)", totalReferralFee));
    }

    function getAgentTier(agentName) {
        if (!agentName) return "";
        if (state.activeAgentType === "outsource") return getOutsourceAgentTier(agentName);
        return getInternalAgentTier(agentName);
    }

    // Internal roles grouped into the bands the rate cards price on -- seven
    // roles share three basic rates, so the band is what a rate lookup needs.
    // "Senior" / "Executive" are the retired labels rows saved before July 2026
    // still hold -- same rename _HIERARCHY_ALIASES absorbs on the rate side, so
    // they have to land in the same band as their new names.
    const INTERNAL_ROLE_BANDS = {
        seniorbranchdirector: "Management",
        regionalsalesdirector: "Management",
        branchsalesmanager: "Management",
        salesdevelopmentmanager: "Management",
        salesteammanager: "Management",
        seniorsalesconsultant: "Senior",
        salessenior: "Senior",
        senior: "Senior",
        salesconsultant: "Consultant",
        salesexecutive: "Consultant",
        executive: "Consultant",
    };

    function normRoleKey(role) {
        return String(role || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    }

    /** The rate band an internal agent is priced on, from the role on the
     *  Agent Roles & Hierarchy page as at the selected month.
     *
     *  Falls back to the old hardcoded first-name split only when no role data
     *  reached the browser at all (an older cached payload, or the lookup
     *  failed server side) -- otherwise the rate cards would lose their figures
     *  entirely on a stale response. */
    function getInternalAgentTier(agentName) {
        if (!agentName) return "";
        const n = agentName.toLowerCase().trim();
        if (n.includes("total") || n.includes("summary") || n.includes("grand")) return "";

        const roles = state.rawData?.agent_roles;
        if (roles) {
            const entry = roles[normalizeAgentKey(agentName)];
            const role = entry ? String(entry.role || "").trim() : "";
            // No row for this agent, a blank role, or a role this build does
            // not recognise all mean the same thing for pricing: nothing on the
            // Data page governs them, so they read as unset rather than being
            // quietly shaded as though they were priced.
            return role ? (INTERNAL_ROLE_BANDS[normRoleKey(role)] || "Unset") : "Unset";
        }

        const seniors = ["sunny", "martin", "kent", "zhe hang", "ching zhe hang", "teng kah kent", "sunny tan", "martin hing"];
        if (seniors.some(s => n.includes(s))) return "Senior";
        return "Consultant";
    }

    function getOutsourceAgentTier(agentName) {
        if (!agentName) return "";
        const n = agentName.toLowerCase().trim();
        if (n.includes("total") || n.includes("summary") || n.includes("grand")) return "";
        if (n === "gan lai soon") return "OGM";
        const oums = ["carol siow","oliver koh","dean wai","chan wing on","chan jia wei","caryn dong","ling liang kang","loo chew yin","gan lai hock","phil moo","kok shao hong","wilson tan"];
        if (oums.some(oum => n.includes(oum))) return "OUM";
        return "OSA";
    }

    /** Shading for one table row. Total / summary rows keep theirs; every other
     *  row is flat.
     *
     *  Rows used to be tinted by the agent's role band, decoded by an "Agent
     *  Tiers Legend" bar above each table. Both are gone: a colour can only
     *  carry the band, and it carried the band as at the *report* month, which
     *  is the wrong role for any invoice raised before a promotion. The exact
     *  role now lives on the agent-name hover, resolved per row against that
     *  row's own invoice date -- see agentRoleTooltip(). */
    function getRowClass(agentName) {
        if (!agentName) return "";
        const nameLower = agentName.toLowerCase();
        if (nameLower.includes("total") || nameLower.includes("summary") || nameLower.includes("grand")) return "total-bg";
        return "";
    }

    // -------------------------------------------------------------
    // Agent role hover (Agent Roles & Hierarchy, by invoice date)
    // -------------------------------------------------------------
    const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    /** "2026-08" -> "Aug 2026". Anything else is passed through untouched, so a
     *  malformed effective_from shows as stored rather than as "NaN". */
    function fmtRoleMonth(ym) {
        const m = /^(\d{4})-(\d{2})$/.exec(String(ym || "").trim());
        if (!m) return String(ym || "");
        const idx = parseInt(m[2], 10) - 1;
        return idx >= 0 && idx < 12 ? `${MONTH_ABBR[idx]} ${m[1]}` : String(ym);
    }

    /** How long a role ran, for the tooltip. "9999-12" is the open-ended end
     *  split_effective_range() uses, and reads as "current" rather than as a
     *  date no one will ever see. */
    function fmtRolePeriod(start, end) {
        const from = fmtRoleMonth(start);
        if (!end || String(end).startsWith("9999")) return `${from} — current`;
        return start === end ? from : `${from} — ${fmtRoleMonth(end)}`;
    }

    /** The Agent Roles & Hierarchy row(s) governing this agent in "YYYY-MM".
     *
     *  Same rule the server prices on -- of the rows whose effective range
     *  covers the month, the latest start wins -- but applied per agent type,
     *  because an agent can hold an Internal and an Outsource role at the same
     *  time (Chan Jia Wei is a Branch Sales Manager and an OUM concurrently).
     *  The report is read one agent type at a time, so the role belonging to
     *  the active view is the one that answers the question; the combined
     *  "All Agents" view keeps both. A Solar and an EV role held over the same
     *  months are likewise both kept: EV invoices are priced on the EV one. */
    function roleEntriesAt(agentName, ym) {
        const history = state.rawData?.agent_role_history;
        if (!history || !ym) return [];
        // The server keys this map on each agent's canonical full name, but a
        // source row carries whatever the invoice system holds -- often a
        // nickname ("Carol Siow" for Siow Sio Chui, "ZUL" for Ahmad
        // Zulkarnain). Resolve before keying, then fall back to the raw name
        // for anything the name map does not cover. Keying on the raw name
        // alone missed 13 of the 47 agents actually present in the 2026 data.
        const entries = history[normalizeAgentKey(resolveAgentName(agentName) || agentName)]
                     || history[normalizeAgentKey(agentName)];
        if (!entries || !entries.length) return [];

        const covering = entries.filter(e => e.start <= ym && ym <= (e.end || "9999-12"));
        if (!covering.length) return [];

        const active = String(state.activeAgentType || "").toLowerCase();
        const scoped = (active === "internal" || active === "outsource")
            ? covering.filter(e => String(e.agent_type || "").toLowerCase() === active)
            : covering;
        // Falling back to every covering row rather than showing nothing: a
        // role recorded under the other type still beats a blank tooltip.
        let pool = scoped.length ? scoped : covering;
        // A Solar role of "All" only holds role-independent rates (Factory
        // 2%), not a role to show: any other covering row goes first, as on
        // the server (_covering_role_rows).
        const isRateHolder = e => (e.package || "Solar") === "Solar"
            && String(e.role || "").trim().toLowerCase() === "all";
        if (pool.some(e => !isRateHolder(e))) pool = pool.filter(e => !isRateHolder(e));

        const winners = new Map();
        pool.forEach(e => {
            const t = `${String(e.agent_type || "").toLowerCase()}|${e.package || "Solar"}`;
            const cur = winners.get(t);
            // Same start, different ends: the one ending first wins, as on the server.
            if (!cur || e.start > cur.start
                || (e.start === cur.start && (e.end || "9999-12") < (cur.end || "9999-12"))) winners.set(t, e);
        });
        return [...winners.values()];
    }

    /** Every "YYYY-MM" in a rendered date cell. One cell can stack several
     *  invoice dates joined by <br/> (get_dates_for_invoices does exactly that
     *  for a customer with more than one invoice), and they can straddle a role
     *  change, so each has to be resolved on its own. */
    function invoiceMonthsIn(cellText) {
        const found = String(cellText || "").match(/\d{4}-\d{2}(?=-\d{2}|\b)/g);
        return found ? [...new Set(found)] : [];
    }

    /** This row's Invoice Date cell, or "" when the table has no such column.
     *  Passing "" is what makes agentRoleTooltip() fall back to the report
     *  month, so the caller never has to test for the column itself. */
    function invoiceDateCellOf(row, headers) {
        if (!row || !headers) return "";
        const idx = headers.findIndex(h => String(h || "").toLowerCase().includes("invoice date"));
        return idx === -1 ? "" : String(row[idx] || "");
    }

    /** Tooltip payload for an agent-name cell, or null when there is nothing
     *  useful to say.
     *
     *  `invoiceCellText` is the row's own Invoice Date cell where the table has
     *  one — the role is then whatever the agent held when the invoice was
     *  raised, not when it happened to pay out. Tables that carry no invoice
     *  date (Summary Agent Commission, Production Bonus, EGA/ESA, Monthly
     *  Contest) aggregate a whole month, so they fall back to the report month
     *  and list every role that month's invoices span. */
    function agentRoleTooltip(agentName, invoiceCellText) {
        // Monthly Contest marks captains with a trailing "*" that is stripped
        // before display -- it is not part of the name the roles table keys on.
        const name = String(agentName || "").replace(/\*/g, "").trim();
        if (!name) return null;
        const low = name.toLowerCase();
        if (low.includes("total") || low.includes("summary") || low.includes("grand")) return null;

        const months = invoiceMonthsIn(invoiceCellText);
        const reportMonth = `${state.activeYear}-${String(state.activeMonth).padStart(2, "0")}`;
        const basis = months.length ? months : [reportMonth];

        // Dedupe on the role row itself: two invoice dates inside one effective
        // range are one role, and repeating it would imply a change that never
        // happened.
        const seen = new Map();
        basis.forEach(ym => {
            roleEntriesAt(name, ym).forEach(entry => {
                seen.set(`${entry.agent_type}|${entry.package || "Solar"}|${entry.start}|${entry.end}|${entry.role}`, entry);
            });
        });

        // Same key rule as roleEntriesAt(): resolved name first, raw as fallback.
        const roleMap = state.rawData?.agent_roles;
        const resolved = roleMap?.[normalizeAgentKey(resolveAgentName(name) || name)]
                      || roleMap?.[normalizeAgentKey(name)];
        const displayName = resolved?.agent || resolveAgentName(name) || name;

        if (!seen.size) {
            // No row covers it. Say so plainly — the agent is priced by a
            // built-in fallback, and a silent tooltip would hide that.
            return {
                title: displayName,
                formula: "",
                subtext: `<div style="color:#fcd34d;">No role on the Data page for `
                       + `${escapeHtml(fmtRoleMonth(basis[0]))}.</div>`
                       + `<div style="margin-top:6px;color:#cbd5e1;">Set one under `
                       + `Data → Basic Commission.</div>`,
            };
        }

        // A summary of the role, not every Data page row behind it (user,
        // 2026-10-30): "All" rows only carry rates (Factory, EV packages), so
        // they go whenever a real role is listed; and one role split over
        // several rows or packages reads as one line spanning all of them.
        let raw = [...seen.values()];
        const isAllRow = e => String(e.role || "").trim().toLowerCase() === "all";
        if (raw.some(e => !isAllRow(e))) raw = raw.filter(e => !isAllRow(e));
        const merged = new Map();
        raw.forEach(e => {
            const k = `${String(e.agent_type || "").toLowerCase()}|${String(e.role || "").trim().toLowerCase()}`;
            const end = e.end || "9999-12";
            const cur = merged.get(k);
            if (!cur) { merged.set(k, { ...e, end }); return; }
            if (e.start < cur.start) cur.start = e.start;
            if (end > cur.end) cur.end = end;
        });
        const entries = [...merged.values()].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
        const basisNote = months.length
            ? "Role as at the invoice date"
            : `Role as at ${fmtRoleMonth(reportMonth)}`;

        // Two roles can appear for two different reasons, and they mean
        // opposite things: sequentially (the agent was promoted part-way
        // through the invoices this row covers) or concurrently (they hold an
        // Internal and an Outsource role at once). Only the first is a change.
        const types = new Set(entries.map(e => String(e.agent_type || "").toLowerCase()));
        const showType = types.size > 1;

        const lines = entries.map(e => `
            <div style="display:flex; justify-content:space-between; gap:20px; margin-bottom:4px;">
                <strong>${escapeHtml(e.role || "(no role)")}${showType && e.agent_type
                    ? ` <span style="font-weight:400;color:#94a3b8;">(${escapeHtml(e.agent_type)})</span>`
                    : ""}</strong>
                <span style="color:#cbd5e1; white-space:nowrap;">${escapeHtml(fmtRolePeriod(e.start, e.end))}</span>
            </div>`).join("");

        let multiNote = "";
        if (entries.length > 1) {
            const starts = new Set(entries.map(e => e.start));
            multiNote = showType && starts.size === 1
                ? `<div style="margin-top:6px; color:#fcd34d;">Holds both roles concurrently.</div>`
                : `<div style="margin-top:6px; color:#fcd34d;">This row spans a role change.</div>`;
        }

        return {
            title: displayName,
            formula: "",
            subtext: `<div style="margin-bottom:6px; color:#cbd5e1;">${escapeHtml(basisNote)}</div>`
                   + lines + multiNote,
        };
    }

    /** Basic & NFP table: the role each of these customers' invoices was
     *  actually priced under, as the engine recorded it (payout_policies
     *  "role"), so the hover always matches the Basic Commission -- fallback
     *  role, EV role and all (user, 2026-10-30). One line per role with the
     *  invoice months it covers. Null when the payload carries no roles (an
     *  older cache), and the Data page summary is shown instead. */
    function pricedRoleTooltip(agentName, customers) {
        const map = state.rawData?.sections?.basic_nfp?.payout_policies;
        if (!map || !customers || !customers.length) return null;
        const byRole = new Map();
        const seenInv = new Set();
        customers.forEach(c => {
            (map[String(c || "").trim().toLowerCase()] || []).forEach(e => {
                const role = String(e.role || "").trim();
                if (!role || seenInv.has(e.invoice)) return;
                seenInv.add(e.invoice);
                const ym = String(e.invoice_date || "").slice(0, 7);
                const cur = byRole.get(role) || { first: ym, last: ym };
                if (ym && (!cur.first || ym < cur.first)) cur.first = ym;
                if (ym && ym > cur.last) cur.last = ym;
                byRole.set(role, cur);
            });
        });
        if (!byRole.size) return null;
        const name = String(agentName || "").replace(/\*/g, "").trim();
        const lines = [...byRole.entries()]
            .sort((a, b) => (a[1].first < b[1].first ? -1 : a[1].first > b[1].first ? 1 : 0))
            .map(([role, r]) => `
            <div style="display:flex; justify-content:space-between; gap:20px; margin-bottom:4px;">
                <strong>${escapeHtml(role)}</strong>
                <span style="color:#cbd5e1; white-space:nowrap;">${escapeHtml(r.first === r.last
                    ? fmtRoleMonth(r.first) : `${fmtRoleMonth(r.first)} — ${fmtRoleMonth(r.last)}`)}</span>
            </div>`).join("");
        return {
            title: resolveAgentName(name) || name,
            formula: "",
            subtext: `<div style="margin-bottom:6px; color:#cbd5e1;">Role used for Basic Commission (by invoice date)</div>` + lines,
        };
    }

    /** The Data page override behind one credit, as payout_policies
     *  "overrides" carries it: {rate, team}. On a customer row `customer`
     *  names the invoice; on a summary row `seller` names whose sales it came
     *  from. Null when the payload has none (an older cache). */
    function overrideDetailFor(recipient, { customer = "", seller = "" } = {}) {
        const map = state.rawData?.sections?.basic_nfp?.payout_policies;
        if (!map) return null;
        const key = s => String(resolveAgentName(s) || s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const want = key(recipient);
        const sellerKey = key(seller);
        const pools = customer ? [map[String(customer).trim().toLowerCase()] || []] : Object.values(map);
        for (const entries of pools) {
            for (const e of entries) {
                if (sellerKey && key(e.agent) !== sellerKey) continue;
                const o = (e.overrides || []).find(x => key(x.name) === want);
                if (o) return o;
            }
        }
        return null;
    }

    /** Wires the role hover onto an agent-name cell. No-op when the agent has
     *  nothing to show, so ordinary cells keep their plain cursor. */
    function attachAgentRoleHover(td, agentName, invoiceCellText, customers) {
        // No role hover on agent names in the Monthly Contest (user, 7 Dec 2026).
        // The empty title also keeps the row's "Click to show…" tip off the name.
        if (state.activeSection === "monthly_contest") { td.title = ""; return; }
        const info = pricedRoleTooltip(agentName, customers) || agentRoleTooltip(agentName, invoiceCellText);
        if (!info) return;
        td.classList.add("agent-role-hover");
        td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, info));
        td.addEventListener("mousemove", moveCommCalcTooltip);
        td.addEventListener("mouseleave", hideCommCalcTooltip);
    }

    function escapeHtml(str) {
        if (!str) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    let commCalcTooltipEl = null;
    let commCalcTooltipClosedAt = 0;
    function getOrCreateCommCalcTooltip() {
        if (!commCalcTooltipEl) {
            commCalcTooltipEl = document.getElementById("commCalcTooltip");
            if (!commCalcTooltipEl) {
                commCalcTooltipEl = document.createElement("div");
                commCalcTooltipEl.id = "commCalcTooltip";
                commCalcTooltipEl.className = "comm-calc-tooltip";
                document.body.appendChild(commCalcTooltipEl);
                // The phone panel's ×; a tap inside the panel stays there.
                commCalcTooltipEl.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    if (ev.target.closest(".tooltip-close")) {
                        ev.preventDefault();
                        commCalcTooltipEl.classList.remove("visible");
                        // The cell under the × can be "entered" by the same tap
                        // once the panel is gone; that must not reopen it.
                        commCalcTooltipClosedAt = Date.now();
                    }
                });
            }
        }
        return commCalcTooltipEl;
    }

    // Hover breakdown for the Gan Lai Soon column, in the same shape the Basic
    // and Net Floor Price cells use. When a case has changed his rate, both
    // lines are shown — the standard one it would have been, and the one the
    // case applies — so the two figures stacked in the cell are accounted for.
    function getGanOverrideBreakdown(row, headers, custName) {
        if (!row || !headers) return null;
        const salesIdx = headers.findIndex(h => {
            const n = h.toLowerCase().trim();
            return n === "sales price" || n === "total amount";
        });
        if (salesIdx === -1) return null;

        const parseNum = (str) => {
            if (!str || str === "-") return 0;
            const val = parseFloat(String(str).replace(/RM/gi, "").replace(/,/g, "").trim());
            return isNaN(val) ? 0 : val;
        };
        const sales = parseNum(row[salesIdx]);
        if (!sales) return null;

        const fmt = (v) => `RM ${v.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
        const casePct = row.specialCaseData ? row.specialCaseData.ganOverridePct : "";
        const hasOverride = String(casePct ?? "").trim() !== ""
            && Number(casePct) !== DEFAULT_GAN_OVERRIDE_PCT;
        const pct = hasOverride ? Number(casePct) : DEFAULT_GAN_OVERRIDE_PCT;

        const standardLine =
            `Standard: ${fmt(sales)} × ${DEFAULT_GAN_OVERRIDE_PCT}% = ${fmt(sales * DEFAULT_GAN_OVERRIDE_PCT / 100)}`;
        const subtext = hasOverride
            ? `${standardLine}<br><span style="color:#dc2626;font-weight:600">`
              + `Special case: ${fmt(sales)} × ${pct}% = ${fmt(sales * pct / 100)}</span>`
              + `<br><br>Click to edit Gan Lai Soon's override rate`
            : `${standardLine}<br><br>Click to set Gan Lai Soon's override rate`;

        return {
            title: `Gan Lai Soon Override — ${custName || "Agent"}`,
            formula: `OGM Override = Sales Price × Override Rate %`,
            subtext,
        };
    }

    // Hover breakdown for the Override ("Other Commission") column. The cell
    // packs every credit into one <br/>-joined string; this lays them out one
    // per line, names each party, and totals them when there is more than one.
    //
    // The percentage is DERIVED from the figures rather than assumed. The
    // override behind this column is 0.5% of sales for an outsource OUM,
    // 0.25% for an internal senior, and 20% of the whole commission on a
    // Factory profit-sharing split -- quoting any one of those as "the" rate
    // would be wrong on the other two.
    function getOverrideBreakdownTooltip(row, headers, custName, cellValue, exactTotal) {
        const raw = String(cellValue == null ? "" : cellValue).trim();
        if (!raw || raw === "-") return null;

        const salesIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "sales price" || n === "total amount";
        });
        const sales = salesIdx !== -1 ? parseMoneyValue(row[salesIdx]) : 0;

        const entries = raw.split(/<br\s*\/?>/i)
            .map(s => s.replace(/<[^>]*>/g, "").trim())
            .filter(s => s && s !== "-");
        if (!entries.length) return null;

        const num = (s) => {
            const v = parseFloat(String(s).replace(/,/g, ""));
            return isNaN(v) ? 0 : v;
        };

        let total = 0, parsedCount = 0;
        const lines = entries.map(text => {
            // "RM 85.00 (Recipient)" on a detail row -- money leaving this
            // row. "RM 85.00 override from Source" on a summary row -- money
            // arriving from someone else's row.
            const toRecipient = text.match(/^RM\s*([-\d,.]+)\s*\((.+)\)\s*$/i);
            const fromSource = text.match(/^RM\s*([-\d,.]+)\s*override from\s+(.+?)\s*$/i);
            const m = toRecipient || fromSource;
            if (!m) return `<div style="margin-bottom:4px;">${escapeHtml(text)}</div>`;

            const amount = num(m[1]);
            const who = m[2].trim();
            total += amount;
            parsedCount += 1;

            // The Data page line behind it: its rate, and whose team it came
            // through ("Martin Hing's team (STM)") or "Direct" (user,
            // 2026-10-30). A summary row's `custName` is the recipient.
            const detail = toRecipient
                ? overrideDetailFor(who, { customer: custName })
                : overrideDetailFor(custName, { seller: who });
            const how = detail
                ? `<div style="opacity:0.7; font-size:11px;">${escapeHtml(
                    [detail.rate ? `${+(detail.rate * 100).toFixed(4)}%` : "", detail.team || "Direct"]
                        .filter(Boolean).join(" · "))}</div>`
                : "";
            // Only the "(recipient)" form is generated from THIS row's sales,
            // so only that form can honestly be shown as a share of them.
            const share = (!detail && toRecipient && sales)
                ? `<div style="opacity:0.7; font-size:11px;">${(amount / sales * 100).toFixed(2)}% of ${formatRM(sales)} sales price</div>`
                : "";
            const direction = toRecipient ? "credited to" : "from";

            return `<div style="margin-bottom:6px;">
                <div style="display:flex; justify-content:space-between; gap:20px;">
                    <span><span style="opacity:0.7;">${direction}</span> <strong>${escapeHtml(who)}</strong></span>
                    <strong>${formatRM(amount)}</strong>
                </div>
                ${how}${share}
            </div>`;
        });

        if (parsedCount > 1) {
            lines.push(`<div style="display:flex; justify-content:space-between; gap:20px;
                border-top:1px dashed rgba(255,255,255,0.25); margin-top:6px; padding-top:6px;">
                <span>Total</span><strong>${formatRM(exactTotal !== undefined ? exactTotal : total)}</strong>
            </div>`);
        }

        return {
            title: `Other Commission${custName && custName !== "-" ? ` — ${custName}` : ""}`,
            subtext: lines.join(""),
        };
    }

    function showCommCalcTooltip(e, info) {
        const el = getOrCreateCommCalcTooltip();
        if (!el || !info) return;
        if (Date.now() - commCalcTooltipClosedAt < 600) return;
        const safeTitle = escapeHtml(info.title);
        const safeFormula = escapeHtml(info.formula);
        // `preformula` is raw HTML placed above the formula line -- the payment
        // milestone dates sit there so they read before the calculation they
        // gate, rather than being buried under it.
        // Phones (user, 2026-12-07): no hover there, so a tap opens the box
        // as a panel across the bottom of the screen with an × to close it.
        const touch = isTouchTooltip();
        el.classList.toggle("touch", touch);
        el.innerHTML = `
            ${touch ? '<button type="button" class="tooltip-close" aria-label="Close">&times;</button>' : ""}
            <div class="tooltip-header">${safeTitle}</div>
            ${info.preformula ? `<div class="tooltip-subtext">${info.preformula}</div>` : ""}
            ${info.formula ? `<div class="tooltip-formula">${safeFormula}</div>` : ""}
            ${info.subtext ? `<div class="tooltip-subtext">${info.subtext}</div>` : ""}
        `;
        el.classList.add("visible");
        moveCommCalcTooltip(e);
    }

    function isTouchTooltip() {
        return !!(window.matchMedia && window.matchMedia("(hover: none)").matches);
    }

    function moveCommCalcTooltip(e) {
        const el = getOrCreateCommCalcTooltip();
        if (!el) return;
        if (el.classList.contains("touch")) return;   // placed by CSS
        const mouseX = e.clientX || e.pageX || 0;
        const mouseY = e.clientY || e.pageY || 0;
        const x = Math.min(mouseX + 15, window.innerWidth - 450);
        const y = Math.min(mouseY + 15, window.innerHeight - 200);
        el.style.left = `${Math.max(10, x)}px`;
        el.style.top = `${Math.max(10, y)}px`;
    }

    function hideCommCalcTooltip(ev) {
        const el = getOrCreateCommCalcTooltip();
        // On a phone the panel stays until its × is tapped: the tap's own
        // mouseleave would close it and let the cell under the × reopen it.
        if (el && ev && ev.type === "mouseleave" && el.classList.contains("touch")) return;
        if (el) el.classList.remove("visible");
    }

    // Hover breakdown for a Commission Price cell the filters have restated.
    // Same shape as the unfiltered one in getCommissionCalcBreakdown (Basic +
    // Net Floor Price, then the total) -- only the figures differ, because the
    // rollup's whole-month numbers would contradict the restated cell.
    function getStageCommissionBreakdown(agentName, stats) {
        if (!stats || stats.ownRows === 0) return null;
        return {
            title: `Commission Price Breakdown — ${agentName || "Agent"}`,
            formula: `Total Commission Price = Basic Commission + Net Floor Price Commission`,
            subtext: `
                <div style="display:flex; justify-content:space-between; gap:20px; margin-bottom:4px;">
                    <span>Basic Commission:</span> <strong>${formatRM(stats.basic)}</strong>
                </div>
                <div style="display:flex; justify-content:space-between; gap:20px; margin-bottom:6px;">
                    <span>Net Floor Price Commission:</span> <strong>${formatRM(stats.nfp)}</strong>
                </div>
                <div style="display:flex; justify-content:space-between; gap:20px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.2); font-weight:700; color:#4ade80;">
                    <span>Total Commission Price:</span> <span>${formatRM(stats.commission)}</span>
                </div>
            `
        };
    }

    // Customer-column hover on the Basic & NFP table: the panels, inverter type
    // and supply phase for that customer's invoice(s), served by app.py's system_details.
    // A customer with more than one invoice gets a line each rather than a
    // merged figure, since the panel counts belong to separate systems.
    function getCustomerSystemTooltip(customerName) {
        const map = state.rawData?.sections?.basic_nfp?.system_details;
        const name = String(customerName || "").trim();
        if (!map || !name) return null;
        let entries = map[name.toLowerCase()];
        if ((!entries || !entries.length) && state.activeSection === "anp") {
            // The ANP table names the customer record; System Details is keyed
            // by the invoice's own name, which can differ ("Lim Kok Peng" vs
            // "Elson Lim"). Find the customer's invoices by number instead.
            const invs = state.rawData?.sections?.anp?.customer_invoices?.[name.toLowerCase()] || [];
            if (invs.length) {
                entries = [];
                Object.values(map).forEach(list => (list || []).forEach(e => {
                    if (e && invs.includes(e.invoice) && !entries.some(x => x.invoice === e.invoice)) entries.push(e);
                }));
            }
        }
        if (!entries || !entries.length) return null;
        const lines = entries.map(e => {
            // An EV charger job is named, not counted in panels.
            if (e.package) {
                return `<div style="margin-bottom:8px;">
                    <div><strong>Package</strong> ${escapeHtml(e.package)}</div>
                </div>`;
            }
            const panel = e.panel_qty && e.panel_rating
                ? `${e.panel_qty}x ${e.panel_rating}W${e.brand ? ` ${e.brand}` : ""}`
                : "-";
            return `<div style="margin-bottom:8px;">
                    <div><strong>Panels</strong> ${escapeHtml(panel)}</div>
                    <div><strong>Inverter</strong> ${escapeHtml(e.inverter || "-")}</div>
                    <div><strong>Phase</strong> ${escapeHtml(e.phase || "-")}</div>
                </div>`;
        }).join("");
        return {
            title: `System Details — ${name}`,
            subtext: lines
        };
    }

    // "Original Price/Cash Price after discount" cell hover (user, 2026-10-23):
    // the formula with this invoice's own figures -- Original Price on a Basic
    // row, Cash Price on a Net Floor Price row -- from system_details'
    // price_basis (invoice_price_basis.price_breakdown, the same rules the
    // commission uses). A customer with several invoices is matched on the
    // row's price, then its invoice date.
    function getPriceBasisTooltip(row, headers, custName) {
        const map = state.rawData?.sections?.basic_nfp?.system_details;
        const name = String(custName || "").trim();
        const entries = (map && name ? map[name.toLowerCase()] : null) || [];
        const withBasis = entries.filter(e => e.price_basis);
        if (!withBasis.length) return null;

        const find = (pred) => headers.findIndex(h => pred(String(h).toLowerCase().trim()));
        const commIdx = find(n => n === "commission" || n === "commission type");
        const priceIdx = find(n => n === "sales price");
        const dateIdx = find(n => n.includes("invoice date"));
        const isNfp = commIdx !== -1 && /net floor/i.test(String(row[commIdx] || ""));
        const cellPrice = priceIdx === -1 ? NaN
            : parseFloat(String(row[priceIdx] || "").replace(/RM/gi, "").replace(/,/g, ""));
        const key = isNfp ? "cash" : "original";
        const rowDate = dateIdx === -1 ? "" : String(row[dateIdx] || "").trim();
        const entry = withBasis.find(e => Math.abs(e.price_basis[key] - cellPrice) < 0.01)
            || withBasis.find(e => rowDate && String(e.invoice_date || "").startsWith(rowDate.slice(0, 10)))
            || withBasis[0];
        const pb = entry.price_basis;

        const line = (label, amount, sign = "", strong = false) => `
            <div style="display:flex; gap:12px; margin-bottom:3px;${strong ? " font-weight:700;" : ""}">
                <span style="flex:1;">${label}</span>
                <span style="white-space:nowrap; text-align:right;">${sign}${formatRM(amount)}</span>
            </div>`;
        const item = (desc, amount) => `
            <div style="display:flex; gap:12px; margin:0 0 2px 14px; font-size:11px; opacity:0.85;">
                <span style="flex:1;">${escapeHtml(desc)}</span>
                <span style="white-space:nowrap; text-align:right;">${formatRM(amount)}</span>
            </div>`;
        const rule = `<div style="border-top:1px solid rgba(127,127,127,0.35); margin:6px 0;"></div>`;

        const out = [];
        if (withBasis.length > 1) out.push(`<div style="margin-bottom:6px; opacity:0.75;">Invoice ${escapeHtml(entry.invoice)}</div>`);
        out.push(line("Total Amount", pb.total));
        let formula, result;
        if (isNfp) {
            const addonSum = pb.addons.reduce((s, a) => s + a.amount, 0);
            if (pb.new_basis) {
                out.push(line("− Add-ons", addonSum, "− "));
                pb.addons.forEach(a => out.push(item(a.description, a.amount)));
            }
            out.push(line("− EPP interest", pb.epp, "− "));
            formula = pb.new_basis ? "Total Amount − add-ons − EPP interest" : "Total Amount − EPP interest";
            result = line("= Cash Price", pb.cash, "", true);
        } else {
            out.push(line("− EPP interest", pb.epp, "− "));
            if (pb.new_basis) {
                const luckySum = pb.lucky.reduce((s, a) => s + a.amount, 0);
                out.push(line("+ Lucky draw", luckySum, "+ "));
                pb.lucky.forEach(a => out.push(item(a.description, a.amount)));
            }
            formula = pb.new_basis ? "Total Amount − EPP interest + lucky draw" : "Total Amount − EPP interest";
            result = line("= Original Price", pb.original, "", true);
        }
        out.push(rule, result);
        // A special case can set its own price; say so rather than let the
        // formula's figure contradict the cell.
        if (!isNaN(cellPrice) && Math.abs(pb[key] - cellPrice) >= 0.01) {
            out.push(`<div style="margin-top:6px; font-size:11px; opacity:0.85;">Price on this row: ${formatRM(cellPrice)} (special case)</div>`);
        }
        return {
            title: isNfp ? "Cash Price after discount" : "Original Price",
            formula,
            subtext: out.join("")
        };
    }

    // Payment milestones for a Basic Commission row, rendered above the formula.
    //
    // The advance triggers on the 1st Payment Date. The balance triggers at 75%
    // for invoices under the multi-stage policy (July 2026+); a pre-July invoice
    // was never advanced at all and settles in full at 100% instead, so it gets
    // the single 100% line.
    //
    // The 75% date is read from system_details, NOT from the row: the column
    // headed "75% Payment Date" is filled from the invoice's full_payment_date,
    // so an invoice that reached 75% but not 100% shows "pending" there. That
    // same column IS the right source for the pre-July 100% line.
    function getBasicMilestoneLines(row, headers, custName) {
        const findIdx = (pred) => headers.findIndex(h => pred(String(h).toLowerCase().trim()));
        const firstPayIdx = findIdx(n => n === "1st payment date");
        const rm300Idx = findIdx(n => n.includes("rm300") || n.includes("basic commission (rm"));
        const payDateIdx = findIdx(n => n === "75% payment date" || n === "full payment date");
        if (firstPayIdx === -1 && payDateIdx === -1) return "";

        const cell = (i) => (i === -1 ? "" : String(row[i] || "").trim());
        const isPreJuly = cell(rm300Idx).toLowerCase() === "invoice before july";

        // The stages and their percentages come from the Data page rule this
        // invoice was paid under, so a role set to "pays at 100%" reads
        // "Balance Payout (100% Payment)" rather than a fixed 75%.
        const policy = isPreJuly ? null : payoutPolicyFor(custName);
        let payoutDate;
        if (isPreJuly) {
            payoutDate = cell(payDateIdx);
        } else if (policy) {
            payoutDate = policy.balance_date;
        } else {
            const details = state.rawData?.sections?.basic_nfp?.system_details;
            const entries = details ? details[String(custName || "").toLowerCase().trim()] : null;
            payoutDate = entries && entries.length ? entries[0].pct75_date : "";
        }

        const shown = (v) => {
            const s = String(v || "").trim();
            return !s || s === "-" ? "pending" : s;
        };
        // The advance is earned by reaching 5% payment, so it is dated by that
        // milestone. It used to show the invoice's 1st Payment Date, which is a
        // different thing: a first payment can fall short of the trigger, and
        // the row then credited it with earning an advance it had not earned.
        // Falls back to the old cell for payloads cached before this column.
        const advDateIdx = findIdx(n => n === "advance payment date");
        const advanceDate = advDateIdx === -1 ? cell(firstPayIdx) : cell(advDateIdx);

        // Each stage shows two dates side by side: Payment at (the date typed
        // on the payment that reached the stage) and Created at (when Finance
        // entered it). A payload built before Created at existed shows "-" there.
        const created = (value) => (value === undefined ? "-" : value);
        const dateCell = (v) => `<strong style="width:78px; text-align:right;">${escapeHtml(shown(v))}</strong>`;
        const heading = `
            <div style="display:flex; justify-content:flex-end; gap:12px; margin-bottom:2px; font-size:11px; opacity:0.75;">
                <span style="width:78px; text-align:right;">Payment at</span>
                <span style="width:78px; text-align:right;">Created at</span>
            </div>`;
        const stage = (label, paymentAt, createdAt) => `
            <div style="display:flex; align-items:baseline; gap:12px; margin-bottom:4px;">
                <span style="flex:1;">${label}:</span>
                ${dateCell(paymentAt)}
                ${dateCell(createdAt)}
            </div>`;

        // The customer's latest payment -- everything received up to today,
        // whichever month is on screen -- one line per invoice, above the
        // stages. Rabihah Binti Ismail: 80% (RM 22,880.00 of RM 28,600.00).
        const payments = (state.rawData?.sections?.basic_nfp?.payout_policies
            ?.[String(custName || "").toLowerCase().trim()] || []).filter(e => e.paid_pct);
        const current = payments.map(e => `
            <div style="display:flex; align-items:baseline; gap:12px; margin-bottom:6px;">
                <span style="flex:1;">Current payment${payments.length > 1 ? ` (${escapeHtml(e.invoice)})` : ""}:</span>
                <strong>${escapeHtml(e.paid_pct)}% (${formatRM(e.paid)} of ${formatRM(e.total)})</strong>
            </div>`).join("");

        const out = [current, heading];
        if (policy) {
            if (policy.multi_stage) {
                out.push(stage(`Advance RM ${policy.advance_rm || "300"} (${policy.advance_pct}% Payment)`,
                               advanceDate, created(policy.advance_created)));
                out.push(stage(`Balance Payout (${policy.balance_pct}% Payment)`,
                               payoutDate, created(policy.balance_created)));
            } else {
                out.push(stage(`Payout (${policy.balance_pct}% Payment)`,
                               payoutDate, created(policy.balance_created)));
            }
            return out.join("");
        }
        const entry = payoutPolicyFor(custName) || {};
        if (!isPreJuly) out.push(stage("Advance RM 300 (5% Payment)", advanceDate, created(entry.advance_created)));
        out.push(stage(isPreJuly ? "Payout (100% Payment)" : "Balance Payout (75% Payment)",
                       payoutDate, created(entry.balance_created)));
        return out.join("");
    }

    function getCommissionCalcBreakdown(row, headers, agentName, custName, ri, rowsList) {
        if (!row || !headers) return null;

        const commIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission" || h.toLowerCase().trim() === "commission type");
        const priceIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission price" || h.toLowerCase().trim() === "commission (rm)");
        const salesIdx = headers.findIndex(h => h.toLowerCase().trim() === "sales price" || h.toLowerCase().trim() === "total amount");
        const nfpIdx = headers.findIndex(h => h.toLowerCase().trim() === "net floor price" || h.toLowerCase().trim() === "netfloor price");
        const dateIdx = headers.findIndex(h => h.toLowerCase().includes("invoice date"));
        const pkgIdx = headers.findIndex(h => h.toLowerCase().includes("package"));

        const parseNum = (str) => {
            if (!str || str === "-") return 0;
            const cleaned = String(str).replace(/RM/gi, "").replace(/,/g, "").trim();
            const val = parseFloat(cleaned);
            return isNaN(val) ? 0 : val;
        };

        // If current row is missing Sales Price or NFP, look up customer block partner row
        let basicPartnerRow = row;
        let nfpPartnerRow = row;
        if (rowsList && Array.isArray(rowsList) && ri !== undefined && ri !== null) {
            if (ri > 0 && rowsList[ri - 1]) {
                const prevComm = commIdx !== -1 ? String(rowsList[ri - 1][commIdx] || "").toLowerCase() : "";
                if (prevComm.includes("basic commission")) basicPartnerRow = rowsList[ri - 1];
            }
            if (ri < rowsList.length - 1 && rowsList[ri + 1]) {
                const nextComm = commIdx !== -1 ? String(rowsList[ri + 1][commIdx] || "").toLowerCase() : "";
                if (nextComm.includes("net floor price")) nfpPartnerRow = rowsList[ri + 1];
            }
        }

        const commType = commIdx !== -1 ? String(row[commIdx] || "").trim() : "";
        const commValStr = priceIdx !== -1 ? String(row[priceIdx] || "").trim() : "";
        
        const rawSales = salesIdx !== -1 ? (row[salesIdx] && row[salesIdx] !== "-" ? row[salesIdx] : basicPartnerRow[salesIdx]) : "";
        const rawNfp = nfpIdx !== -1 ? (row[nfpIdx] && row[nfpIdx] !== "-" ? row[nfpIdx] : (basicPartnerRow[nfpIdx] && basicPartnerRow[nfpIdx] !== "-" ? basicPartnerRow[nfpIdx] : nfpPartnerRow[nfpIdx])) : "";
        const rawDate = dateIdx !== -1 ? (row[dateIdx] && row[dateIdx] !== "-" ? row[dateIdx] : basicPartnerRow[dateIdx]) : "";
        const rawPkg = pkgIdx !== -1 ? (row[pkgIdx] && row[pkgIdx] !== "-" ? row[pkgIdx] : basicPartnerRow[pkgIdx]) : "";

        const salesStr = String(rawSales || "").trim();
        const nfpStr = String(rawNfp || "").trim();
        const invDate = String(rawDate || "").trim();
        const pkgStr = String(rawPkg || "").trim();

        const sales = parseNum(salesStr);
        const nfp = parseNum(nfpStr);
        const commPrice = parseNum(commValStr);
        const commTypeLower = commType.toLowerCase();

        const clickTip = "<div class='tooltip-click-note'>💡 Click cell to open Special Case editor</div>";
        const fmtNum = (n) => n.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});

        // 0. Summary Agent Commission table (no "Commission Type" column, or contains "Count of Customer"/"Total Invoice")
        const isAgentSummaryRow = commIdx === -1 || headers.some(h => h.toLowerCase().includes("count of customer") || h.toLowerCase().includes("total invoice"));
        if (isAgentSummaryRow) {
            let basicSum = 0;
            let nfpSum = 0;
            if (state.rawData && state.rawData.sections && state.rawData.sections.basic_nfp) {
                const custRows = state.rawData.sections.basic_nfp.rows || [];
                const custHeaders = state.rawData.sections.basic_nfp.headers || [];
                const cAgentIdx = custHeaders.findIndex(h => h.toLowerCase().trim() === "agent");
                const cCommTypeIdx = custHeaders.findIndex(h => h.toLowerCase().trim() === "commission");
                const cPriceIdx = custHeaders.findIndex(h => h.toLowerCase().trim() === "commission price");

                let curAgent = "";
                custRows.forEach(cr => {
                    const aVal = cAgentIdx !== -1 && cr[cAgentIdx] ? String(cr[cAgentIdx]).trim() : "";
                    if (aVal) curAgent = aVal;
                    const normCur = resolveAgentName(curAgent).toLowerCase().trim();
                    const normTarget = resolveAgentName(agentName).toLowerCase().trim();
                    if (normCur === normTarget || curAgent.toLowerCase().trim() === (agentName || "").toLowerCase().trim()) {
                        const cType = cCommTypeIdx !== -1 ? String(cr[cCommTypeIdx] || "").toLowerCase() : "";
                        const cVal = cPriceIdx !== -1 ? parseNum(cr[cPriceIdx]) : 0;
                        if (cType.includes("basic commission")) basicSum += cVal;
                        else if (cType.includes("net floor price")) nfpSum += cVal;
                    }
                });
            }

            const totalSum = basicSum + nfpSum;
            const formatRm = (val) => `RM ${fmtNum(val)}`;

            return {
                title: `Commission Price Breakdown — ${agentName || "Agent"}`,
                formula: `Total Commission Price = Basic Commission + Net Floor Price Commission`,
                subtext: `
                    <div style="display:flex; justify-content:space-between; gap:20px; margin-bottom:4px;">
                        <span>Basic Commission:</span> <strong>${formatRm(basicSum)}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; gap:20px; margin-bottom:6px;">
                        <span>Net Floor Price Commission:</span> <strong>${formatRm(nfpSum)}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; gap:20px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.2); font-weight:700; color:#4ade80;">
                        <span>Total Commission Price:</span> <span>${commValStr || formatRm(totalSum)}</span>
                    </div>
                `
            };
        }

        // 1. Basic Commission
        if (commTypeLower.includes("basic commission")) {
            const milestones = getBasicMilestoneLines(row, headers, custName)
                + specialCaseAdvanceNote(agentName, custName);
            // A Gan-only case leaves the Basic commission as it was, so it takes
            // the ordinary hover below.
            if (row.specialCaseData && String(row.specialCaseData.rowKind || "").toLowerCase() !== "gan") {
                // The rate the case pays at: an "Adjusted Basic Commission Rate %"
                // case's own rate overrides the row's assigned one, plus any
                // profit sharing -- the same sum app.py's basic_comm uses.
                const sc = row.specialCaseData;
                const scRate = parseFloat(sc.rate);
                const scSharing = parseFloat(sc.profitSharingPct) || 0;
                const rateText = Number.isFinite(scRate)
                    ? `${Math.round((scRate + scSharing) * 10000) / 10000}%` : "Rate";
                const scSales = specialCaseRevisedSalesAmount(sc);
                const usedSales = scSales != null ? scSales : sales;
                return {
                    title: `Basic Commission — ${custName || "Special Case"}`,
                    preformula: milestones,
                    formula: `Original Price = Total Amount - EPP + Lucky Draw`,
                    subtext: `Basic Commission = Original Price × Rate % = ${fmtNum(usedSales)} × ${rateText}`
                        + (parseFloat(sc.advanceDeducted) > 0 ? ` - ${fmtNum(parseFloat(sc.advanceDeducted))}` : "")
                        + ` = ${commValStr}` + clickTip
                };
            }
            // The RM 300 advance is a flat amount earned at a payment level,
            // not Original Price x Rate, so its hover states that level
            // instead of a price formula (user, 2026-10-20). It is the advance
            // when the amount shown is the Basic Commission (RM300) cell, or
            // when the Advance payout stage caps the cell to it.
            const rm300Idx = headers.findIndex(h => {
                const n = h.toLowerCase().trim();
                return n.includes("rm300") || n.includes("basic commission (rm");
            });
            const advanceAmt = rm300Idx !== -1 ? parseNum(row[rm300Idx]) : 0;
            const shownComm = parseNum(commValStr);
            const isAdvanceLine = advanceAmt > 0 && shownComm > 0
                && (Math.abs(advanceAmt - shownComm) < 0.005 || state.filters.payoutStage === "advance");
            if (isAdvanceLine) {
                const policy = payoutPolicyFor(custName);
                const advancePct = (policy && policy.multi_stage && policy.advance_pct) || "5";
                // The share the customer had actually paid when the advance was
                // reached (app.py _add_advance_reached_pct), e.g. 5% where the
                // trigger is 4.5%; the trigger stands in when it is unknown.
                const reached = (policy && policy.advance_reached_pct) || "";
                return {
                    title: `Basic Commission — ${custName}`,
                    preformula: milestones,
                    formula: reached
                        ? `Advance Commission = RM ${fmtNum(advanceAmt)} as achieved ${reached}%`
                        : `Advance Commission = RM ${fmtNum(advanceAmt)} as achieved ${advancePct}% payment`,
                    subtext: clickTip
                };
            }
            // The rate the agent was actually assigned, carried on the row.
            // It is NOT commission / sales: on a Balance Payout row the
            // commission is already net of the RM300 advance, so dividing it
            // back out invented a rate nobody assigned (4.38% for an agent on
            // 5%). Show the assigned rate and subtract the advance in the open.
            const rateIdx = headers.findIndex(h => h.toLowerCase().trim() === "basic rate %");
            const advIdx = headers.findIndex(h => h.toLowerCase().trim() === "advance deducted");
            const assignedRate = rateIdx !== -1 ? String(row[rateIdx] || "").trim() : "";
            const advance = advIdx !== -1 ? parseNum(row[advIdx]) : 0;
            if (sales > 0 && assignedRate && assignedRate !== "-") {
                const advanceStr = advance > 0 ? ` - ${fmtNum(advance)}` : "";
                const hasEvAddon = /\+/.test(assignedRate) && /EV/i.test(assignedRate);
                const formulaLine = hasEvAddon
                    ? `Basic Commission = solar Basic + EV items × EV rate (${assignedRate})${advanceStr} = ${commValStr}`
                    : `Basic Commission = Original Price × Rate % = ${fmtNum(sales)} × ${assignedRate}${advanceStr} = ${commValStr}`;
                return {
                    title: `Basic Commission — ${custName}`,
                    preformula: milestones,
                    formula: `Original Price = Total Amount - EPP + Lucky Draw`,
                    subtext: formulaLine + clickTip
                };
            }
            // Cached payloads built before the rate column existed: fall back to
            // the old derived figure rather than showing no rate at all.
            if (sales > 0 && commPrice > 0) {
                const ratePct = ((commPrice / sales) * 100).toFixed(2);
                return {
                    title: `Basic Commission — ${custName}`,
                    preformula: milestones,
                    formula: `Original Price = Total Amount - EPP + Lucky Draw`,
                    subtext: `Basic Commission = Original Price × Rate % = ${fmtNum(sales)} × ${ratePct}% = ${commValStr}` + clickTip
                };
            }
            return {
                title: `Basic Commission — ${custName}`,
                preformula: milestones,
                formula: `Original Price = Total Amount - EPP + Lucky Draw`,
                subtext: `Basic Commission = Original Price × Rate % = ${commValStr || "Standard Rate"}` + clickTip
            };
        }

        // 2. Net Floor Price Commission = (Cash Price - Net Floor Price) x Rate
        // (corrected 13 Oct 2026): 100% above the package price, 25% above the
        // floor, 20% below it, where the gap is negative and so deducts.
        if (commTypeLower.includes("net floor price")) {
            const nfpFormula = `Net Floor Price Commission = (Cash Price − Net Floor Price) × Rate`;
            const rateLine = (cash, floor) => {
                const pkg = packagePriceFor(custName);
                if (pkg > 0 && cash > pkg && cash > floor) return { pct: 100, why: `Cash Price above package price (${fmtNum(pkg)})` };
                if (cash > floor) return { pct: 25, why: `Cash Price above Net Floor Price (${fmtNum(floor)})` };
                if (cash < floor) return { pct: 20, why: `Cash Price below Net Floor Price (${fmtNum(floor)}): deduction` };
                return { pct: 0, why: `Cash Price equals the Net Floor Price` };
            };
            if (row.specialCaseData) {
                const sc = row.specialCaseData;
                const scCash = takesAdjustedCashPrice(sc.specialCaseType) ? Number(sc.adjustedCashPrice) : NaN;
                const scSales = Number.isFinite(scCash) && scCash !== 0
                    ? scCash : specialCaseRevisedSalesAmount(sc);
                const scNfp = Number(sc.nfp);
                const usedSales = scSales != null ? scSales : sales;
                const usedNfp = Number.isFinite(scNfp) ? scNfp : nfp;
                const typedPct = parseFloat(sc.nfpRatePct);
                // The Cash Price rate types skip the floor altogether.
                if (isCashRateType(sc.specialCaseType) && Number.isFinite(typedPct)) {
                    return {
                        title: `Net Floor Price Commission — ${custName || "Special Case"}`,
                        formula: `Net Floor Price Commission = Cash Price × Rate`,
                        subtext: `Special Case = ${fmtNum(usedSales)} × ${typedPct}% = ${commValStr}` + clickTip
                    };
                }
                const r = sc.specialCaseType === "adjusted_nfp_rate" && Number.isFinite(typedPct)
                    ? { why: `Adjusted rate ${typedPct}%` }
                    : rateLine(usedSales, usedNfp);
                return {
                    title: `Net Floor Price Commission — ${custName || "Special Case"}`,
                    formula: nfpFormula,
                    subtext: `Special Case = (${fmtNum(usedSales)} − ${fmtNum(usedNfp)}) × Rate = ${commValStr}<br/>${r.why}` + clickTip
                };
            }

            if (nfpStr.toLowerCase().includes("invoice before oct") || commValStr.toLowerCase().includes("invoice before oct")) {
                return {
                    title: `Net Floor Price Commission — ${custName}`,
                    formula: nfpFormula,
                    subtext: `Invoice Date (${invDate || "pre-Oct 2025"}) < October 2025 → invoice before Oct 25` + clickTip
                };
            }

            if (nfpStr.toLowerCase().includes("jinkosolar package not included") || commValStr.toLowerCase().includes("jinkosolar package not included")) {
                return {
                    title: `Net Floor Price Commission — ${custName}`,
                    formula: nfpFormula,
                    subtext: `Package (${pkgStr || "Standard"}) without 590W / 620W / 650W → JinkoSolar package not included` + clickTip
                };
            }

            if (sales > 0 && nfp > 0) {
                const r = rateLine(sales, nfp);
                const result = commValStr && /RM/i.test(commValStr) ? commValStr : formatRM((sales - nfp) * r.pct / 100);
                return {
                    title: `Net Floor Price Commission — ${custName}`,
                    formula: nfpFormula,
                    subtext: `= (${fmtNum(sales)} − ${fmtNum(nfp)}) × ${r.pct}% = ${result}<br/>${r.why}` + clickTip
                };
            }

            return {
                title: `Net Floor Price Commission — ${custName}`,
                formula: nfpFormula,
                subtext: `= (${fmtNum(sales)} − Net Floor Price) × Rate = ${commValStr || "-"}` + clickTip
            };
        }

        return null;
    }

    // ------------------------------------------------------------------
    // Agent Summary Inline Renderer
    // ------------------------------------------------------------------
    function renderAgentSummaryInline(agSummarySection, isOutsource, visibleAgents, filteredAgentStats) {
        const headers = agSummarySection.headers;
        const agentColIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const totalInvColIdx = getCountColumnIdx(headers);
        const overrideColIdx = headers.findIndex(h => h.toLowerCase().includes("override"));
        const referralFeeColIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral fee");
        // Dropped from this table only -- the columns stay in the payload (and
        // in the detail table below), they are just not rendered here. Skipping
        // them at render time keeps every index-based merge/rowspan pass below
        // working against the payload's own column positions.
        // "Sales Price" is the column shown as "Original Price/Cash Price after
        // discount" (basicNfpHeaderLabel); removed here 2026-10-20.
        const HIDDEN_SUMMARY_HEADERS = ["package type", "property type", "system price", "net floor price", "sales price"];
        const hiddenSummaryCols = new Set(
            headers.reduce((acc, h, i) => {
                if (HIDDEN_SUMMARY_HEADERS.includes(String(h).toLowerCase().trim())) acc.push(i);
                return acc;
            }, [])
        );

        const userObj = USER_ROLES[state.currentUser];
        const originalRows = agSummarySection.rows;
        // The summary rolls up the detail table, so whenever a filter narrows
        // those rows only agents that still have one stay. `visibleAgents` is
        // built from the detail rows AFTER every filter, so membership is
        // exactly that test -- and unlike an agent-name match it keeps the
        // right agent when the search term is a CUSTOMER name. An OGM earns
        // only via the override column and owns no detail rows at all, so the
        // stats map (which credits them) is what keeps their row alive.
        const visibleAgentsLower = filteredAgentStats
            ? new Set([
                ...[...visibleAgents].map(a => String(a).toLowerCase().trim()),
                ...[...filteredAgentStats.entries()]
                    .filter(([name, s]) => s.ownRows === 0 && s.other !== 0 && matchesSearch(name, ""))
                    .map(([name]) => name)
            ])
            : null;
        const rows = [];
        const fullAgentNames = [];
        let tempCur = "";
        originalRows.forEach(r => {
            const v = agentColIdx !== -1 && r[agentColIdx] ? String(r[agentColIdx]).trim() : "";
            if (v) tempCur = v;
            // Filter by role-based agent restriction
            if (userObj && userObj.filterAgentName !== null) {
                if (tempCur.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) return;
            }
            if (visibleAgentsLower) {
                if (!visibleAgentsLower.has(tempCur.toLowerCase().trim())) return;
            } else if (!matchesSearch(tempCur, "")) {
                // Callers without per-agent stats (other sections) keep the
                // original agent-name-only search behaviour.
                return;
            }
            rows.push(r);
            fullAgentNames.push(tempCur);
        });

        const wrapper = document.createElement("div");
        wrapper.className = "agent-summary-inline-wrapper";
        const headerDiv = document.createElement("div");
        headerDiv.className = "agent-summary-inline-header";
        const h4 = document.createElement("h4");
        // Names the Payout Stage on show (user, 2026-10-30).
        const stageTitle = state.activeSection === "basic_nfp" ? {
            advance: "Advance RM300", balance: "Balance Payout", referral: "Referral Payout",
        }[state.filters.payoutStage] : "";
        h4.textContent = stageTitle ? `Summary Agent Commission - ${stageTitle}` : "Summary Agent Commission";
        // The advance month rule, as build_commission_pack.advance_recognized_date
        // applies it (user, 2026-10-30).
        if (stageTitle === "Advance RM300") {
            h4.title = "Which month the RM 300 advance falls in:\n"
                + "• The Paid on month of the payment that reached the advance, whenever it was keyed in.";
            h4.style.cursor = "help";
        }
        headerDiv.appendChild(h4);
        const badge = document.createElement("span");
        badge.className = "agent-summary-inline-badge";
        badge.textContent = rows.length + " rows";
        headerDiv.appendChild(badge);
        wrapper.appendChild(headerDiv);

        const table = document.createElement("table");
        table.className = "agent-summary-inline-table";
        const thead = document.createElement("thead");
        const trHead = document.createElement("tr");
        const tableHeaders = [...headers, "Action"];
        headers.forEach((h, ci) => {
            if (hiddenSummaryCols.has(ci)) return;
            const th = document.createElement("th");
            th.textContent = basicNfpHeaderLabel(h);
            if (isNumericHeader(h)) th.classList.add("numeric");
            else if (isDateHeader(h)) th.classList.add("date");
            // Same colours as the customer table below (styles.css).
            const hl = String(h).toLowerCase().trim();
            if (hl === "commission price") th.classList.add("commission-header");
            else if (hl === "other commission") th.classList.add("other-commission-header");
            else if (hl === "referral fee") th.classList.add("referral-header");
            trHead.appendChild(th);
        });
        // Paid / Unpaid button per agent, before Action, on the Advance RM300
        // (user, 2026-12-01) and Balance Payout (user, 2026-12-07) stages. An
        // agent left unmarked shows up in later months' Special Case.
        const paidStageKey = stageTitle === "Advance RM300" ? "advance"
            : stageTitle === "Balance Payout" ? "balance" : "";
        const showPaid = !!paidStageKey;
        if (showPaid) {
            const thPaid = document.createElement("th");
            thPaid.textContent = "Paid";
            thPaid.style.textAlign = "center";
            thPaid.style.width = "145px";
            thPaid.title = "Select payout status (Unpaid, Paid, Clawback, Clawback Collected).";
            trHead.appendChild(thPaid);
            loadPayoutPaid(paidStageKey);
        }
        const thAction = document.createElement("th");
        // Basic & NFP calls it Slip: all it holds is the Commission Slip
        // button (user, 2026-12-01).
        thAction.textContent = state.activeSection === "basic_nfp" ? "Slip" : "Action";
        thAction.style.textAlign = "center";
        thAction.style.width = "75px";
        trHead.appendChild(thAction);

        thead.appendChild(trHead);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");
        const N = rows.length;
        const agentSpans = new Array(N).fill(1);
        const agentVisible = new Array(N).fill(true);
        if (agentColIdx !== -1) {
            let i = 0;
            while (i < N) {
                let j = i + 1;
                while (j < N && fullAgentNames[j] === fullAgentNames[i]) j++;
                agentSpans[i] = j - i;
                for (let k = i + 1; k < j; k++) agentVisible[k] = false;
                i = j;
            }
        }
        const totalInvSpans = new Array(N).fill(1);
        const totalInvVisible = new Array(N).fill(true);
        if (totalInvColIdx !== -1) {
            let si = 0;
            while (si < N) {
                let sj = si + 1;
                while (sj < N && fullAgentNames[sj] === fullAgentNames[si]) sj++;
                totalInvSpans[si] = sj - si;
                for (let k = si + 1; k < sj; k++) totalInvVisible[k] = false;
                si = sj;
            }
        }
        const referralFeeSpans = new Array(N).fill(1);
        const referralFeeVisible = new Array(N).fill(true);
        if (referralFeeColIdx !== -1) {
            let fi = 0;
            while (fi < N) {
                let fj = fi + 1;
                while (fj < N && fullAgentNames[fj] === fullAgentNames[fi]) fj++;
                referralFeeSpans[fi] = fj - fi;
                for (let k = fi + 1; k < fj; k++) referralFeeVisible[k] = false;
                fi = fj;
            }
        }
        // While a filter is narrowing the detail rows, the rollup's whole-month
        // Commission Price, Count of Customer and Other Commission are replaced
        // by the figures for what survived -- before the merge pass runs, so
        // rowspans and the hover breakdown both read the value on screen. The
        // restated Other Commission is a bare total: the rollup's per-source
        // wording ("override from Ng Zhan Yi") describes the whole month and
        // would no longer match the amount beside it.
        const commPriceColIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission price");
        const otherCommColIdx = headers.findIndex(h => h.toLowerCase().trim() === "other commission");
        const cellGrid = [];
        for (let ri = 0; ri < N; ri++) {
            const agentStats = filteredAgentStats
                ? filteredAgentStats.get(String(fullAgentNames[ri]).toLowerCase().trim())
                : null;
            cellGrid.push(rows[ri].map((val, ci) => {
                if (agentStats && ci === commPriceColIdx) {
                    if (state.filters.payoutStage === "referral") {
                        return { value: "-", rowspan: 1, visible: true };
                    }
                    // An override-only agent (an OGM) has no invoices of their
                    // own; the rollup writes "-" rather than RM 0.00 there.
                    const commission = agentStats.ownRows === 0 ? "-" : formatRM(agentStats.commission);
                    return { value: commission, rowspan: 1, visible: true };
                }
                if (agentStats && ci === totalInvColIdx) {
                    return { value: String(agentStats.customers.size), rowspan: 1, visible: true };
                }
                if (agentStats && ci === otherCommColIdx) {
                    if (state.filters.payoutStage === "referral") {
                        return { value: "-", total: 0, rowspan: 1, visible: true };
                    }
                    // `total` is the exact sum; adding the rounded lines can be a sen out.
                    return { value: formatOtherCommissionBreakdown(agentStats), total: agentStats.other || 0,
                             rowspan: 1, visible: true };
                }
                if (agentStats && ci === referralFeeColIdx) {
                    return { value: agentStats.referral ? formatRM(agentStats.referral) : "-", rowspan: 1, visible: true };
                }
                return {
                    value: val === null || val === undefined || String(val).trim() === "" ? "-" : String(val),
                    rowspan: 1, visible: true
                };
            }));
        }
        const _pkgCol = headers.findIndex(h => h.toLowerCase().includes("package"));
        const colsToMerge = [];
        for (let ci = 0; ci < headers.length; ci++) {
            if (ci !== agentColIdx && ci !== totalInvColIdx && ci !== referralFeeColIdx) colsToMerge.push(ci);
        }

        let i = 0;
        while (i < N) {
            let j = i + 1;
            while (j < N && fullAgentNames[j] === fullAgentNames[i]) j++;
            colsToMerge.forEach(col => {
                if (col < headers.length) {
                    let r = i;
                    while (r < j) {
                        let next_r = r + 1;
                        if (col === _pkgCol) {
                            while (next_r < j) {
                                const cv = cellGrid[r][col].value, nv = cellGrid[next_r][col].value;
                                const isCvEmpty = (cv === "-" || !cv || cv.trim() === "");
                                const isNvEmpty = (nv === "-" || !nv || nv.trim() === "");
                                const cvNorm = String(cv || "").trim().toLowerCase();
                                const nvNorm = String(nv || "").trim().toLowerCase();
                                if ((!isCvEmpty && cvNorm === nvNorm) || (isNvEmpty && !isCvEmpty)) next_r++;
                                else break;
                            }
                        } else {
                            while (next_r < j && cellGrid[next_r][col].value === cellGrid[r][col].value && cellGrid[r][col].value !== "-") next_r++;
                        }
                        if (next_r - r > 1) {
                            cellGrid[r][col].rowspan = next_r - r;
                            for (let k = r + 1; k < next_r; k++) cellGrid[k][col].visible = false;
                        }
                        r = next_r;
                    }
                }
            });
            i = j;
        }

        for (let ri = 0; ri < N; ri++) {
            const row = rows[ri];
            const tr = document.createElement("tr");
            const rc = getRowClass(fullAgentNames[ri], isOutsource);
            if (rc) tr.className = rc;
            // Clicking an agent shows their customers in Summary Agent by
            // Customer below; clicking the shown agent again hides them.
            const rowAgentKey = String(fullAgentNames[ri] || "").toLowerCase().trim();
            const rowIsTotal = !rowAgentKey || /total|summary|grand/.test(rowAgentKey);
            if (!rowIsTotal && state.activeSection === "basic_nfp") {
                tr.classList.add("summary-agent-clickable");
                if (rowAgentKey === state.detailAgentKey) tr.classList.add("summary-agent-selected");
                tr.title = rowAgentKey === state.detailAgentKey
                    ? "Click to hide this agent's customers"
                    : "Click to show this agent's customers below";
                tr.addEventListener("click", () => {
                    hideCommCalcTooltip();
                    const opening = rowAgentKey !== state.detailAgentKey;
                    state.selectedSummaryAgent = opening ? rowAgentKey : "";
                    renderActiveSection();
                    if (opening) {
                        const title = tableContainer.querySelector(".customer-detail-title");
                        if (title && title.scrollIntoView) title.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                });
            }
            for (let ci = 0; ci < headers.length; ci++) {
                const cellVal = row[ci];
                if (hiddenSummaryCols.has(ci)) continue;
                if (ci === agentColIdx && !agentVisible[ri]) continue;
                if (ci === totalInvColIdx && !totalInvVisible[ri]) continue;
                if (ci === referralFeeColIdx && !referralFeeVisible[ri]) continue;
                if (colsToMerge.includes(ci) && !cellGrid[ri][ci].visible) continue;
                const td = document.createElement("td");
                td.innerHTML = cellGrid[ri][ci].value;
                if (ci === agentColIdx && cellGrid[ri][ci].value !== "-") {
                    td.textContent = resolveAgentName(cellGrid[ri][ci].value);
                    // No Invoice Date column on this rollup, so the hover falls
                    // back to the report month and names every role the month's
                    // invoices span.
                    attachAgentRoleHover(td, fullAgentNames[ri], "");
                }
                if (ci === agentColIdx && agentSpans[ri] > 1) td.rowSpan = agentSpans[ri];
                if (ci === totalInvColIdx && totalInvVisible[ri] && totalInvSpans[ri] > 1) td.rowSpan = totalInvSpans[ri];
                if (ci === referralFeeColIdx && referralFeeVisible[ri] && referralFeeSpans[ri] > 1) td.rowSpan = referralFeeSpans[ri];
                if (colsToMerge.includes(ci) && cellGrid[ri][ci].rowspan > 1) td.rowSpan = cellGrid[ri][ci].rowspan;
                const colHeader = headers[ci];
                if (isNumericHeader(colHeader)) td.classList.add("numeric");
                else if (isDateHeader(colHeader)) td.classList.add("date");
                if (ci === overrideColIdx && cellGrid[ri][ci].value !== "-") { td.style.fontWeight = "normal"; td.style.color = "#000"; }

                // A restated cell itemises the rows it was summed from; an
                // untouched one keeps the stock whole-month breakdown. Using
                // the rollup's explanation on a restated figure would describe
                // a number that is not the one on screen.
                if (colHeader.toLowerCase().trim() === "commission price") {
                    const rowStats = filteredAgentStats
                        ? filteredAgentStats.get(String(fullAgentNames[ri]).toLowerCase().trim())
                        : null;
                    const calcInfo = filteredAgentStats
                        ? getStageCommissionBreakdown(fullAgentNames[ri], rowStats)
                        : getCommissionCalcBreakdown(row, headers, fullAgentNames[ri], "", ri, rows);
                    if (calcInfo) {
                        td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, calcInfo));
                        td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                        td.addEventListener("mouseleave", hideCommCalcTooltip);
                    }
                }

                // Same breakdown on the summary's Override cell, which holds
                // the "override from <source agent>" spelling. Other
                // Commission shows only its total; the per-source lines are
                // on hover (user, 2026-10-23).
                if ((ci === overrideColIdx || ci === otherCommColIdx) && cellGrid[ri][ci].value !== "-") {
                    const raw = cellGrid[ri][ci].value;
                    const ovrInfo = getOverrideBreakdownTooltip(
                        row, headers, resolveAgentName(fullAgentNames[ri]), raw, cellGrid[ri][ci].total);
                    if (ci === otherCommColIdx) {
                        const amounts = String(raw).replace(/<[^>]*>/g, " ")
                            .match(/-?\s*RM\s*-?\s*[\d,]+(?:\.\d+)?/gi) || [];
                        if (amounts.length) {
                            const total = cellGrid[ri][ci].total !== undefined ? cellGrid[ri][ci].total : amounts.reduce((sum, a) => sum + (parseFloat(a.replace(/[^0-9.-]/g, "")) || 0), 0);
                            td.textContent = total < 0 ? `-${formatRM(-total)}` : formatRM(total);
                        }
                    }
                    if (ovrInfo) {
                        td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, ovrInfo));
                        td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                        td.addEventListener("mouseleave", hideCommCalcTooltip);
                    }
                }

                tr.appendChild(td);
            }

            if (showPaid && agentVisible[ri]) {
                const tdPaid = document.createElement("td");
                tdPaid.style.textAlign = "center";
                tdPaid.style.verticalAlign = "middle";
                if (agentSpans[ri] > 1) tdPaid.rowSpan = agentSpans[ri];
                const paidName = String(fullAgentNames[ri] || "");
                const paidKey = paidName.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
                if (paidKey && !/total|summary|grand/.test(paidKey)) {
                    tdPaid.appendChild(createPayoutPaidSelect(paidName, paidStageKey));
                } else {
                    tdPaid.textContent = "-";
                }
                tr.appendChild(tdPaid);
            }

            // Action column cell for Monthly Commission Slip
            if (agentVisible[ri]) {
                const tdAction = document.createElement("td");
                tdAction.style.textAlign = "center";
                tdAction.style.verticalAlign = "middle";
                if (agentSpans[ri] > 1) tdAction.rowSpan = agentSpans[ri];

                const agName = fullAgentNames[ri];
                const isTotalRow = !agName || agName.toLowerCase().includes("total") || agName.toLowerCase().includes("summary") || agName.toLowerCase().includes("grand");

                if (!isTotalRow) {
                    const btnSlip = document.createElement("button");
                    btnSlip.className = "btn-commission-slip";
                    btnSlip.setAttribute("data-agent", agName);
                    btnSlip.innerHTML = "📄 Slip";
                    btnSlip.addEventListener("click", (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openCommissionSlipModal(agName);
                    });
                    tdAction.appendChild(btnSlip);
                } else {
                    tdAction.textContent = "-";
                }
                tr.appendChild(tdAction);
            }

            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        wrapper.appendChild(table);
        const hr = document.createElement("hr");
        hr.className = "agent-summary-inline-divider";
        wrapper.appendChild(hr);
        tableContainer.insertBefore(wrapper, dataTable);
    }

    // ------------------------------------------------------------------
    // Paid status dropdown (Summary Agent Commission / Award / Bonus)
    // ------------------------------------------------------------------
    const PAYOUT_PAID_OPTIONS = [
        { value: "unpaid", label: "Unpaid" },
        { value: "paid", label: "Paid" },
        { value: "clawback", label: "Clawback" },
        { value: "clawback_collected", label: "Clawback Collected" },
    ];
    const PAYOUT_PAID_LABELS = Object.fromEntries([
        ...PAYOUT_PAID_OPTIONS,
        { value: "paid_in_advance", label: "Paid in Advance" },
    ].map(o => [o.value, o.label]));
    // One month and stage at a time: { id: "2026-11-advance", marks, loading }.
    let payoutPaid = { id: "", marks: {}, loading: false };

    function payoutPaidId(stage) {
        return `${state.activeYear}-${parseInt(state.activeMonth)}-${stage}`;
    }

    /** Loads the month's marks once, then repaints the controls already on
     *  screen -- no redraw, so nothing the user is looking at moves. */
    function loadPayoutPaid(stage) {
        const id = payoutPaidId(stage);
        if (payoutPaid.id === id) return;
        payoutPaid = { id, marks: {}, loading: true };
        const q = `year=${encodeURIComponent(state.activeYear)}&month=${encodeURIComponent(parseInt(state.activeMonth))}`
            + `&stage=${encodeURIComponent(stage)}`;
        fetch(`/api/payout-paid?${q}`, { cache: "no-store" })
            .then(r => r.json())
            .then(d => { if (payoutPaid.id === id) payoutPaid.marks = (d && d.paid) || {}; })
            .catch(() => {})
            .finally(() => {
                if (payoutPaid.id !== id) return;
                payoutPaid.loading = false;
                document.querySelectorAll(".select-payout-paid").forEach(paintPaidControl);
            });
    }

    function paintPaidControl(sel) {
        const mark = payoutPaid.marks[sel.dataset.paidKey];
        const status = mark ? (mark.status || "paid") : "unpaid";
        sel.disabled = payoutPaid.loading;
        sel.value = status;
        sel.classList.remove("status-unpaid", "status-paid", "status-paid_in_advance",
                             "status-clawback", "status-clawback_collected");
        sel.classList.add(`status-${status}`);
        // paid_at is stored in UTC; shown in the viewer's local time.
        const when = mark && mark.paid_at && !isNaN(new Date(mark.paid_at))
            ? new Date(mark.paid_at).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric",
                                                              hour: "2-digit", minute: "2-digit" }) : "";
        const label = PAYOUT_PAID_LABELS[status] || status;
        const paidNote = status === "paid_in_advance"
            ? " — 50% of the prize paid; 50% remains"
            : "";
        sel.title = mark
            ? `${label}${paidNote} — marked by ${mark.paid_by || "?"}${when ? " on " + when : ""}.`
            : "Unpaid — select status.";
    }

    function savePayoutPaidStatus(sel, stage, newStatus) {
        if (payoutPaid.loading) return;
        const id = payoutPaid.id;
        const key = sel.dataset.paidKey;
        sel.disabled = true;
        fetch("/api/payout-paid", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                year: state.activeYear, month: parseInt(state.activeMonth), stage,
                agent: sel.dataset.paidAgent, status: newStatus,
            }),
        })
            .then(r => r.json().then(d => ({ ok: r.ok, d })))
            .then(({ ok, d }) => {
                if (!ok || !d || d.error) throw new Error((d && d.error) || "Save failed");
                if (payoutPaid.id !== id) return;
                if (d.mark) payoutPaid.marks[key] = d.mark;
                else delete payoutPaid.marks[key];
            })
            .catch(err => alert("Could not save Paid status: " + err.message))
            .finally(() => {
                document.querySelectorAll(".select-payout-paid").forEach(el => {
                    if (el.dataset.paidKey === key) paintPaidControl(el);
                });
            });
    }

    function createPayoutPaidSelect(agentName, stage) {
        const cleanName = String(agentName || "").trim();
        const paidKey = cleanName.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
        const sel = document.createElement("select");
        sel.className = "select-payout-paid";
        sel.dataset.paidKey = paidKey;
        sel.dataset.paidAgent = cleanName;
        // Box Office and the Monthly Contest summary also offer Paid in Advance.
        const paidOptions = stage === "box_office_agent" || stage === "monthly_contest_total"
            ? [...PAYOUT_PAID_OPTIONS.slice(0, 2),
               { value: "paid_in_advance", label: "Paid in Advance" },
               ...PAYOUT_PAID_OPTIONS.slice(2)]
            : PAYOUT_PAID_OPTIONS;
        paidOptions.forEach(({ value, label }) => {
            const opt = document.createElement("option");
            opt.value = value;
            opt.textContent = label;
            sel.appendChild(opt);
        });
        paintPaidControl(sel);
        // Stop propagation so interacting with the dropdown does not toggle
        // the parent agent row's customer table below.
        sel.addEventListener("click", (e) => e.stopPropagation());
        sel.addEventListener("mousedown", (e) => e.stopPropagation());
        sel.addEventListener("change", (e) => {
            e.stopPropagation();
            savePayoutPaidStatus(sel, stage, sel.value);
        });
        return sel;
    }

    // ------------------------------------------------------------------
    // Main Section Renderer
    // ------------------------------------------------------------------
    /** Summary Agent by Customer order: customers A-Z by the first letter of
     *  their name, and within one letter the latest 1st Payment Date first.
     *  A customer's rows (Basic, Net Floor Price, any special case) stay
     *  together and sort on the earliest date among them -- the NFP row often
     *  has none. Within a letter, customers with no date go after the dated
     *  ones, then full name A-Z; each agent's block keeps its place, and Total
     *  rows stay at the end. */
    function sortCustomersByFirstPayment(processed, headers) {
        const lower = headers.map(h => String(h).toLowerCase().trim());
        const custIdx = lower.indexOf("customer");
        const dateIdx = lower.indexOf("1st payment date");
        if (custIdx === -1 || dateIdx === -1) return processed;
        const groups = [];
        const totals = [];
        const agentOrder = new Map();
        processed.forEach((p, i) => {
            if (p.isTotalRow) { totals.push(p); return; }
            const agent = String(p.fullAgentName || "").toLowerCase().trim();
            const cust = String((p.originalRow || [])[custIdx] || "").trim().toLowerCase();
            if (!agentOrder.has(agent)) agentOrder.set(agent, agentOrder.size);
            const last = groups[groups.length - 1];
            const g = last && last.agent === agent && last.cust === cust
                ? last : (groups.push({ agent, cust, first: i, date: "", rows: [] }), groups[groups.length - 1]);
            g.rows.push(p);
            const d = String((p.originalRow || [])[dateIdx] || "").trim().slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!g.date || d < g.date)) g.date = d;
        });
        const letter = (c) => (c.match(/[a-z0-9]/) || [""])[0];
        groups.sort((x, y) => (agentOrder.get(x.agent) - agentOrder.get(y.agent))
            || letter(x.cust).localeCompare(letter(y.cust))
            || ((x.date ? 0 : 1) - (y.date ? 0 : 1))
            || (x.date > y.date ? -1 : x.date < y.date ? 1 : 0)
            || x.cust.localeCompare(y.cust)
            || (x.first - y.first));
        return groups.flatMap(g => g.rows).concat(totals);
    }

    function renderActiveSection() {
        showLoader(false);
        rowCount.style.display = "";
        // Special cases restate their own row rather than adding one under it.
        foldSpecialCaseRows();
        // Lets the stylesheet draw the Basic & NFP tables' grid lines without
        // touching the other sections' tables (styles.css).
        document.body.classList.toggle("section-basic-nfp", state.activeSection === "basic_nfp");
        // Invoice numbers are only searchable on the Basic & NFP table.
        if (searchFilter) {
            searchFilter.placeholder = state.activeSection === "basic_nfp"
                ? "Type agent, customer or invoice no..." : "Type agent or customer name...";
        }
        updateHeaders();
        updateNoteBox();
        // No Download Report on Production Bonus (user, 2026-12-07); the PDF
        // and Excel downloads stay.
        const reportBtn = document.getElementById("downloadPdfBtn");
        if (reportBtn) reportBtn.classList.toggle("section-hidden", state.activeSection === "production_bonus");


        if (rm300FilterGroup) {
            // Advance/balance begin in July 2026. Referral can be filtered in
            // any Basic & NFP reporting month.
            const showPayoutStage = state.activeSection === "basic_nfp"
                && (parseInt(state.activeMonth) >= 7 || state.filters.payoutStage === "referral");
            rm300FilterGroup.style.display = showPayoutStage ? "" : "none";
            if (!showPayoutStage && state.filters.payoutStage !== "all") {
                state.filters.payoutStage = "all";
                if (payoutStageFilter) payoutStageFilter.value = "all";
            }
        }

        if (egaAwardFilterGroup) {
            // Only the award tables carry an Eligibility / Award column to filter on.
            const showAwardFilter = state.activeSection === "ega_esa";
            egaAwardFilterGroup.style.display = showAwardFilter ? "" : "none";
            if (showAwardFilter) {
                // Auto-default Award = ESA from July onwards unless the user
                // explicitly picked another option for the current month.
                if (!state.egaAwardUserPicked) {
                    const defaultAward = parseInt(state.activeMonth, 10) >= 7 ? "esa" : "all";
                    state.filters.egaAward = defaultAward;
                    if (egaAwardFilter) egaAwardFilter.value = defaultAward;
                }
            } else {
                // Leaving the section drops the filter, so returning to it later
                // re-applies the clean default for the active reporting month.
                state.egaAwardUserPicked = false;
                if (state.filters.egaAward !== "all") {
                    state.filters.egaAward = "all";
                    if (egaAwardFilter) egaAwardFilter.value = "all";
                }
            }
        }

        if (boxOfficeAwardFilterGroup) {
            const isBoxOfficeMonth = state.activeSection === "monthly_contest"
                && (state.rawData?.sections?.monthly_contest || {}).kind === "box_office";
            boxOfficeAwardFilterGroup.style.display = isBoxOfficeMonth ? "" : "none";
            if (isBoxOfficeMonth) {
                if (!state.filters.boxOfficeAwardUserPicked) {
                    // The summary table is the default view (user, 4 Dec 2026).
                    state.filters.boxOfficeAwardType = "all";
                }
                if (boxOfficeAwardFilter) boxOfficeAwardFilter.value = state.filters.boxOfficeAwardType || "all";
            } else {
                state.filters.boxOfficeAwardType = "all";
                state.filters.boxOfficeAwardUserPicked = false;
                if (boxOfficeAwardFilter) boxOfficeAwardFilter.value = "all";
            }
        }

        // ANP Commission is internal agents only — lock the Agent Type
        // dropdown to Internal while this tab is active so it can't be
        // switched away from underneath the (already-forced) data fetch.
        if (agentTypeSelect) {
            const onAnp = state.activeSection === "anp";
            agentTypeSelect.disabled = onAnp;
            agentTypeSelect.title = onAnp ? "ANP Commission is available to internal agents only." : "";
        }

        tableContainer.querySelectorAll(".dynamic-bonus-table-wrapper,.agent-summary-inline-wrapper,.customer-detail-title,.agent-summary-inline-actions").forEach(el => el.remove());
        // Basic & NFP hides the detail table until an agent is picked; every
        // other section (and that one, once picked) shows it.
        dataTable.style.display = "";
        const tableHeaderHint = document.getElementById("tableHeaderHint");
        if (tableHeaderHint) tableHeaderHint.style.display = "none";

        resetNoDataView();

        if (!state.rawData || !state.rawData.sections) {
            dataTable.classList.add("hidden");
            noDataView.classList.remove("hidden");
            rowCount.textContent = "0 rows";
            totalAgents.textContent = "0";
            totalCustomers.textContent = "0";
            renderSectionTotalCards();
            return;
        }

        const sectionData = state.activeSection === "basic_nfp"
            ? basicNfpSectionInView()
            : state.rawData.sections[state.activeSection];

        if (sectionData && sectionData.error) {
            dataTable.classList.add("hidden");
            noDataView.classList.remove("hidden");
            const heading = noDataView.querySelector("h4");
            const detail = noDataView.querySelector("p");
            if (heading) heading.textContent = "Could Not Load This Section";
            if (detail) detail.textContent = sectionData.error;
            rowCount.textContent = "0 rows";
            totalAgents.textContent = "0";
            totalCustomers.textContent = "0";
            renderSectionTotalCards();
            return;
        }

        if (state.activeSection === "production_bonus") {
            dataTable.classList.add("hidden");
            renderProductionBonus(sectionData);
            return;
        }

        if (state.activeSection === "ega_esa") {
            dataTable.classList.add("hidden");
            renderEgaEsa(sectionData);
            return;
        }

        if (state.activeSection === "monthly_contest") {
            dataTable.classList.add("hidden");
            renderMonthlyContest(sectionData);
            return;
        }

        dataTable.classList.remove("hidden");

        if (!sectionData || !sectionData.headers || !sectionData.rows || sectionData.rows.length === 0) {
            tableHeaders.innerHTML = ""; tableBody.innerHTML = "";
            tableGroupHeaders.innerHTML = ""; tableGroupHeaders.style.display = "none";
            noDataView.classList.remove("hidden");
            rowCount.textContent = "0 rows"; totalAgents.textContent = "0"; totalCustomers.textContent = "0";
            renderSectionTotalCards();
            return;
        }

        let headers = [...sectionData.headers];
        // The Special Case payout stage has no remarks of its own to show.
        if (state.activeSection === "basic_nfp" && (state.specialCaseRowRefs.size === 0 || specialCaseStageOn())) {
            headers = headers.filter(h => h !== "Remarks");
        }

        // Hidden from the Basic & NFP table, but deliberately NOT dropped from
        // `headers`: the Payout Stage filter reads the RM300 and 75% columns to
        // decide which rows a stage pays, the Basic Commission hover reads the
        // 1st Payment Date, and every merge/rowspan pass below is index-based.
        // Removing them from the array would shift all of that; skipping them
        // when the cells are emitted changes only what is drawn.
        const HIDDEN_DETAIL_HEADERS = ["1st payment date", "basic commission (rm300)", "75% payment date",
                                       "basic rate %", "advance deducted",
                                       "advance payment date"];
        const hiddenDetailCols = new Set(
            state.activeSection !== "basic_nfp" ? [] : headers.reduce((acc, h, i) => {
                if (HIDDEN_DETAIL_HEADERS.includes(String(h).toLowerCase().trim())) acc.push(i);
                return acc;
            }, [])
        );
        // ANP lists only agents who earn a Commission Price this month (user,
        // 2026-11-18): an agent below the first tier drops out of both tables
        // and the customer count, with all of their customer rows.
        const rows = state.activeSection === "anp"
            ? anpRowsWithCommission(sectionData.rows, headers)
            : sectionData.rows;
        const isOutsource = state.activeAgentType === "outsource";
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const customerIdx = headers.findIndex(h => h.toLowerCase().trim() === "customer");
        const commissionIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission");
        const commissionPriceIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission price");
        const ganColIdx = headers.findIndex(h => {
            const n = h.toLowerCase().trim();
            return n === "gan lai soon" || n === "gan lai soon (rm)";
        });
        const safwanColIdx = headers.findIndex(h => {
            const n = h.toLowerCase().trim();
            return n === "safwan" || n === "safwan (rm)";
        });
        const overrideColIdx = headers.findIndex(h => h.toLowerCase().includes("override"));
        // The two referral cells open the same editor, so a row with no
        // referral yet can be reached from either of them.
        const referralNameIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral name");
        const referralFeeIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral fee");
        const salesPriceIdx = headers.findIndex(h => h.toLowerCase().trim() === "sales price");
        const totalInvColIdx = getCountColumnIdx(headers);
        const stageIdx = payoutStageIndexes(headers);
        const rm300ColIdx = stageIdx.rm300;
        const payoutStageActive = state.activeSection === "basic_nfp"
            && state.filters.payoutStage !== "all"
            && (state.filters.payoutStage === "referral"
                || (parseInt(state.activeMonth) >= 7 && rm300ColIdx !== -1));
        const passesPayoutStage = (rawRow) =>
            rowPassesPayoutStage(rawRow, stageIdx, state.filters.payoutStage);

        // Under "Advance RM 300" the table is the advance payout run, so a Basic
        // Commission row states the advance payable rather than the invoice's
        // full commission. The two only differ when an invoice clears both the
        // 5% and the 75% milestone inside the same month: the full figure is
        // what the month owes, but it is not what the advance run pays. The
        // amount is read off the row's own RM300 cell instead of recomputed --
        // that cell already carries the Data page's advance, which is not always
        // RM 300 (a commission smaller than the advance is capped to itself).
        const advanceOnlyPrice = (rawRow, fullPriceText) => {
            if (commissionIdx !== -1
                && !String(rawRow[commissionIdx] || "").toLowerCase().includes("basic")) return fullPriceText;
            const advanceText = String(rawRow[rm300ColIdx] || "").trim();
            const advance = parseMoneyValue(advanceText);
            const fullPrice = parseMoneyValue(fullPriceText);
            if (!advance || !fullPrice || advance >= fullPrice) return fullPriceText;
            return advanceText;
        };

        const invDateIdx = headers.findIndex(h => h.toLowerCase().trim() === "invoice date");
        let currentAgentName = "", currentCustomerName = "", currentInvoiceDate = "";
        const processedRows = rows.map(row => {
            const rowCopy = [...row];
            if (agentIdx !== -1 && rowCopy[agentIdx] && String(rowCopy[agentIdx]).trim()) currentAgentName = String(rowCopy[agentIdx]).trim();
            currentInvoiceDate = carryInvoiceDate(rowCopy, customerIdx, invDateIdx, currentInvoiceDate, currentCustomerName);
            if (customerIdx !== -1 && rowCopy[customerIdx] && String(rowCopy[customerIdx]).trim()) currentCustomerName = String(rowCopy[customerIdx]).trim();
            return { rawRow: rowCopy, originalRow: row, fullAgentName: currentAgentName, customerName: currentCustomerName,
                invoiceDate: currentInvoiceDate,
                isTotalRow: currentAgentName.toLowerCase().includes("total") || currentAgentName.toLowerCase().includes("summary") || currentAgentName.toLowerCase().includes("grand"),
                isSpecialCase: state.specialCaseRowRefs.has(row) };
        });

        let activeAgents = null;
        // An agent owed nothing this month is still listed under Special Case.
        if (state.activeSection === "basic_nfp" && state.rawData.sections.agent_summary && !specialCaseStageOn()) {
            activeAgents = new Set();
            const agRows = state.rawData.sections.agent_summary.rows || [];
            let cag = "";
            agRows.forEach(r => { const ag = String(r[0] || "").trim(); if (ag) cag = ag; if (cag) activeAgents.add(cag.toLowerCase()); });
        }

        const userObj = USER_ROLES[state.currentUser];

        // `applySearch` is what separates the two views of the data. The search
        // box narrows the table and the Total Agents / Total Customers counts,
        // but NOT the money cards — those stay on the month's full figures, so
        // searching for one customer can never look like the month's commission
        // total dropped. Permission scoping (filterAgentName) applies to both.
        const passesFilters = (p, applySearch) => {
            if (p.isTotalRow) {
                return userObj && userObj.filterAgentName === null;
            }
            if (applySearch && !matchesSearch(p.fullAgentName, p.customerName,
                state.activeSection === "basic_nfp" ? (p.invoiceDate || "") : undefined)) return false;
            if (applySearch && payoutStageActive && !passesPayoutStage(p.rawRow)) return false;

            // Single agent filtering
            if (userObj && userObj.filterAgentName !== null) {
                if (p.fullAgentName.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) {
                    return false;
                }
            }

            if (p.isSpecialCase) return true;
            if (activeAgents !== null && !activeAgents.has(p.fullAgentName.toLowerCase())) return false;
            return true;
        };

        const filteredProcessed = processedRows.filter(p => passesFilters(p, true));
        const unsearchedProcessed = processedRows.filter(p => passesFilters(p, false));

        const visibleAgents = new Set(filteredProcessed.filter(p => !p.isTotalRow && p.fullAgentName).map(p => p.fullAgentName));
        totalAgents.textContent = visibleAgents.size;

        // While a Payout Stage or the search box is narrowing the detail rows,
        // the summary's Commission Price and Count of Customer are restated
        // from what survived; unfiltered, the server rollup stands as-is.
        const summaryFiltersActive = state.activeSection === "basic_nfp"
            && (payoutStageActive || !!state.filters.search);
        // Override money is credited to its RECIPIENT, who is normally not the
        // agent whose row carries it -- searching "Sunny" must still find the
        // RM 85.00 sitting on Zulkarnain's row. So credits are collected from
        // the stage-filtered rows BEFORE the search narrows them, then shown
        // only for the agents actually in view.
        const stageOnlyProcessed = processedRows.filter(p =>
            passesFilters(p, false) && (!payoutStageActive || passesPayoutStage(p.rawRow)));
        const filteredAgentStats = summaryFiltersActive
            ? buildFilteredAgentStats(filteredProcessed, stageOnlyProcessed, headers)
            : null;
        // An agent is in view if they still have detail rows, or if they earn
        // an override and their own name matches the search (an OGM owns no
        // detail rows at all, so only the credit keeps their row alive).
        const agentsInView = new Set([...visibleAgents].map(a => String(a).toLowerCase().trim()));
        if (filteredAgentStats) {
            filteredAgentStats.forEach((s, name) => {
                if (s.ownRows === 0 && s.other !== 0 && matchesSearch(name, "")) agentsInView.add(name);
            });
        }

        const visibleCustomers = new Set();
        if (customerIdx !== -1) {
            filteredProcessed.forEach(p => {
                if (p.isTotalRow) return;
                const custName = p.customerName;
                if (custName && custName !== "-" && !custName.toLowerCase().includes("total") && !custName.toLowerCase().includes("summary")) {
                    visibleCustomers.add(`${p.fullAgentName.toLowerCase()}||${custName.toLowerCase()}`);
                }
            });
        }
        totalCustomers.textContent = visibleCustomers.size;

        if (state.activeSection === "basic_nfp") {
            // Unsearched on purpose — see passesFilters above.
            renderBasicNfpTotalCards(unsearchedProcessed, headers, filteredAgentStats, agentsInView);
        } else if (state.activeSection === "anp") {
            renderAnpTotalCards(rows, headers, agentIdx, customerIdx);
            // Only agents whose sales reached a paying tier count here.
            let paid = 0;
            anpAgentTotals(rows, headers, agentIdx, customerIdx, true).forEach(a => { if (a.comm > 0) paid += 1; });
            totalAgents.textContent = paid;
        } else {
            renderSectionTotalCards();
        }

        tableHeaders.innerHTML = "";
        tableGroupHeaders.innerHTML = "";

        // "Other Commission" groups OVERRIDE / Safwan / Gan Lai Soon under one
        // merged header, Basic & NFP detail table only. They are adjacent by
        // construction (see basic_nfp_headers in app.py), including after a
        // no-factory-deal month pops Safwan out from between them, so a single
        // left-to-right scan always finds the whole run, whatever survives.
        const OTHER_COMMISSION_GROUP_HEADERS = new Set(["override", "safwan (rm)", "gan lai soon"]);
        const isOtherCommissionHeader = (h) => OTHER_COMMISSION_GROUP_HEADERS.has(String(h).toLowerCase().trim());
        // Referral Name and Referral Fee headers sit on a light orange fill (see
        // .referral-header in styles.css) so the two hand-entered columns stand out.
        const isReferralHeader = (h) => ["referral name", "referral fee"].includes(String(h).toLowerCase().trim());
        // Commission (the type) and Commission Price headers sit on a light green fill
        // (.commission-header). Exact names only: "Other Commission" is its own group.
        const isCommissionHeader = (h) => ["commission", "commission type", "commission price"]
            .includes(String(h).toLowerCase().trim());
        const useGroupedHeader = state.activeSection === "basic_nfp"
            && headers.some((h, ci) => !hiddenDetailCols.has(ci) && isOtherCommissionHeader(h));

        if (useGroupedHeader) {
            tableGroupHeaders.style.display = "";
            let ci = 0;
            while (ci < headers.length) {
                if (hiddenDetailCols.has(ci)) { ci++; continue; }
                const h = headers[ci];
                if (isOtherCommissionHeader(h)) {
                    const runCols = [];
                    while (ci < headers.length) {
                        if (hiddenDetailCols.has(ci)) { ci++; continue; }
                        if (!isOtherCommissionHeader(headers[ci])) break;
                        runCols.push(ci);
                        ci++;
                    }
                    const groupTh = document.createElement("th");
                    groupTh.textContent = basicNfpHeaderLabel("Other Commission");
                    groupTh.colSpan = runCols.length;
                    // The whole Other Commission block -- the merged heading and its
                    // Override / Safwan / Gan Lai Soon sub-headers -- is light pink.
                    groupTh.classList.add("group-header", "other-commission-header");
                    tableGroupHeaders.appendChild(groupTh);
                    runCols.forEach(rc => {
                        const subH = headers[rc];
                        const th = document.createElement("th");
                        th.textContent = basicNfpHeaderLabel(subH);
                        if (isNumericHeader(subH)) th.classList.add("numeric");
                        else if (isDateHeader(subH)) th.classList.add("date");
                        th.classList.add("other-commission-header");
                        tableHeaders.appendChild(th);
                    });
                } else {
                    const th = document.createElement("th");
                    th.textContent = basicNfpHeaderLabel(h);
                    th.rowSpan = 2;
                    if (isNumericHeader(h)) th.classList.add("numeric");
                    else if (isDateHeader(h)) th.classList.add("date");
                    if (isReferralHeader(h)) th.classList.add("referral-header");
                    if (isCommissionHeader(h)) th.classList.add("commission-header");
                    tableGroupHeaders.appendChild(th);
                    ci++;
                }
            }
        } else {
            tableGroupHeaders.style.display = "none";
            headers.forEach((h, ci) => {
                if (hiddenDetailCols.has(ci)) return;
                const th = document.createElement("th");
                th.textContent = basicNfpHeaderLabel(h);
                if (isNumericHeader(h)) th.classList.add("numeric");
                else if (isDateHeader(h)) th.classList.add("date");
                if (isReferralHeader(h)) th.classList.add("referral-header");
                if (isCommissionHeader(h)) th.classList.add("commission-header");
                if (isAnpHighlightHeader(h)) th.classList.add("anp-highlight-header");
                tableHeaders.appendChild(th);
            });
        }
        tableBody.innerHTML = "";
        noDataView.classList.add("hidden");

        if (state.activeSection === "basic_nfp") {
            const agSummarySection = state.rawData.sections.agent_summary;
            // Under Special Case the agents need not be in the month's
            // Summary Agent Commission at all, so their customers are listed
            // directly instead of behind a click on that table.
            const hasAgentSummary = !specialCaseStageOn() && agSummarySection && agSummarySection.headers
                && agSummarySection.rows && agSummarySection.rows.length > 0;

            // Summary Agent by Customer shows one agent at a time: the one
            // clicked in Summary Agent Commission, or the only agent left
            // when the filters narrow it to one. With nobody picked it stays
            // hidden. Without the summary table there is nothing to click,
            // so every row shows as before.
            const visibleAgentKeys = new Set([...visibleAgents].map(a => String(a).toLowerCase().trim()));
            const pickedKey = String(state.selectedSummaryAgent || "").toLowerCase().trim();
            let detailAgentKey = pickedKey && visibleAgentKeys.has(pickedKey) ? pickedKey : "";
            if (!detailAgentKey && visibleAgentKeys.size === 1) detailAgentKey = [...visibleAgentKeys][0];
            state.detailAgentKey = hasAgentSummary ? detailAgentKey : "";
            const detailProcessed = sortCustomersByFirstPayment(!hasAgentSummary ? filteredProcessed
                : filteredProcessed.filter(p => String(p.fullAgentName || "").toLowerCase().trim() === detailAgentKey), headers);
            const detailAgentName = (detailProcessed.find(p => p.fullAgentName) || {}).fullAgentName || "";
            // How to open an agent's customers, in the card header above the
            // Summary Agent Commission table.
            const headerHint = document.getElementById("tableHeaderHint");
            if (headerHint && hasAgentSummary) {
                headerHint.textContent = "Click an agent in Summary Agent Commission below to see their customers.";
                headerHint.style.display = "";
            }
            // What the Special Case stage lists (user, 2026-10-23).
            if (headerHint && specialCaseStageOn()) {
                headerHint.innerHTML = "<strong>Special Case:</strong> invoices not yet 4.5% paid (Advance RM 300)"
                    + " or not yet 100% paid (full Basic Commission). Each can be approved early for the"
                    + " Advance RM 300 or the full Basic Commission."
                    + (hasAgentSummary ? "<br/>Click an agent in Summary Agent Commission below to see their customers." : "");
                headerHint.style.display = "";
            }
            const actionsGroup = document.createElement("div");
            actionsGroup.className = "legend-actions-group";

            const nfpListBtn = document.createElement("button");
            nfpListBtn.className = "btn btn-secondary btn-sm-inline";
            nfpListBtn.innerHTML = '<span class="icon">📋</span> View Net Floor Price List';
            nfpListBtn.addEventListener("click", goToNfpListPage);
            actionsGroup.appendChild(nfpListBtn);
            // The "Add Special Case Customer" button was removed (user,
            // 2026-10-23); its modal stays for the other special-case entry points.

            if (state.activeAgentType === "all") {
                // Give these their own toolbar directly above the Summary Agent
                // Commission table, instead of tucking them into the legend bar.
                const actionsTarget = document.createElement("div");
                actionsTarget.className = "agent-summary-inline-actions";
                tableContainer.insertBefore(actionsTarget, dataTable);
                actionsTarget.appendChild(actionsGroup);

                if (hasAgentSummary) renderAgentSummaryInline(agSummarySection, isOutsource, visibleAgents, filteredAgentStats);
            } else {
                if (hasAgentSummary) renderAgentSummaryInline(agSummarySection, isOutsource, visibleAgents, filteredAgentStats);

                // These used to be tucked into the legend bar when it was on
                // screen; with the legend gone they always get their own
                // toolbar row, the same as the "All Agents" branch above.
                const actionsTarget = document.createElement("div");
                actionsTarget.className = "agent-summary-inline-actions";
                tableContainer.insertBefore(actionsTarget, dataTable);
                actionsTarget.appendChild(actionsGroup);
            }

            // Create and append the title for Table 2 (the details table)
            const detailTitle = document.createElement("div");
            detailTitle.className = "customer-detail-title";
            detailTitle.style.cssText = "margin-top:20px;margin-bottom:12px";
            const detailH4 = document.createElement("h4");
            detailH4.style.cssText = "font-family:'Outfit',sans-serif;font-size:20px;font-weight:700;color:var(--text-main);margin-bottom:4px";
            detailH4.textContent = hasAgentSummary && detailAgentName
                ? `Summary Agent by Customer — ${resolveAgentName(detailAgentName)}`
                : "Summary Agent by Customer";
            detailTitle.appendChild(detailH4);
            // Until an agent is clicked, the heading and the table are both
            // left off the page.
            if (hasAgentSummary && !detailAgentKey) dataTable.style.display = "none";
            else tableContainer.insertBefore(detailTitle, dataTable);

            // One source for the rendered rows, whether or not any special case
            // exists. These used to be two different code paths — a second,
            // looser filter kicked in the moment the first special case was
            // added — so the same customer search produced a different table
            // (and a different insert position for the new rows) before and
            // after. Always the originalRow, never the copy, so .specialCaseData
            // survives and the special-case rendering below still sees it.
            const rowsToRender = detailProcessed.map(p => p.originalRow);

            const N = rowsToRender.length;
            const agentSpans = new Array(N).fill(1), agentVisible = new Array(N).fill(true);
            // Each row's agent as the FULL table has it. The Agent cell is
            // filled only on the first row of an agent's block, so carrying it
            // forward over the visible rows alone loses the name whenever a
            // filter hides that first row -- Balance Payout dropping Sunny
            // Tan's first customer left his whole block reading "-" and his
            // customers out of the Total Customers count. filteredProcessed
            // already carries the name worked out before filtering.
            const fullAgentNames = detailProcessed.map(p => String(p.fullAgentName || "").trim());

            if (customerIdx !== -1) {
                // Until an agent is clicked the table is hidden, and the card
                // counts every customer in view instead of that empty table.
                const countAll = hasAgentSummary && !detailAgentKey;
                const countRows = countAll ? filteredProcessed.map(p => p.originalRow) : rowsToRender;
                const countAgents = countAll
                    ? filteredProcessed.map(p => String(p.fullAgentName || "").trim())
                    : fullAgentNames;
                const visibleCustomerGroups = new Set();
                countRows.forEach((r, ri) => {
                    const agentName = countAgents[ri] ? String(countAgents[ri]).trim() : "";
                    const rawCustomer = String(r[customerIdx] || "").trim();
                    const specialCustomer = r.specialCaseData && r.specialCaseData.customer ? String(r.specialCaseData.customer).trim() : "";
                    const customerName = rawCustomer && rawCustomer !== "-" ? rawCustomer : specialCustomer;
                    if (!agentName || !customerName) return;
                    if (agentName.toLowerCase().includes("total") || agentName.toLowerCase().includes("summary")) return;
                    if (customerName.toLowerCase().includes("total") || customerName.toLowerCase().includes("summary")) return;
                    visibleCustomerGroups.add(`${agentName.toLowerCase()}||${customerName.toLowerCase()}`);
                });
                totalCustomers.textContent = String(visibleCustomerGroups.size);
            }

            if (agentIdx !== -1) {
                let i = 0;
                while (i < N) { let j = i+1; while (j < N && fullAgentNames[j] === fullAgentNames[i]) j++; agentSpans[i] = j-i; for (let k=i+1;k<j;k++) agentVisible[k]=false; i=j; }
            }
            const totalInvSpans = new Array(N).fill(1), totalInvVisible = new Array(N).fill(true);
            if (totalInvColIdx !== -1) {
                let si = 0;
                while (si < N) { let sj=si+1; while (sj<N && fullAgentNames[sj]===fullAgentNames[si]) sj++; totalInvSpans[si]=sj-si; for (let k=si+1;k<sj;k++) totalInvVisible[k]=false; si=sj; }
            }
            const cellGrid = [];
            for (let ri = 0; ri < N; ri++) {
                cellGrid.push(rowsToRender[ri].map(val => ({
                    value: val === null || val === undefined || String(val).trim() === "" ? "-" : String(val),
                    rowspan: 1, visible: true
                })));
            }
            // The row that opens an agent's block names them, even when it is
            // not the row that carried the name in the unfiltered table.
            if (agentIdx !== -1) {
                for (let ri = 0; ri < N; ri++) {
                    if (!agentVisible[ri] || !fullAgentNames[ri]) continue;
                    const cell = cellGrid[ri][agentIdx];
                    if (cell && cell.value === "-") cell.value = fullAgentNames[ri];
                }
            }

            const effectiveCustomerNames = [];
            let currentCustomerName = "";
            rowsToRender.forEach((r) => {
                const rawCustomer = customerIdx !== -1 ? String(r[customerIdx] || "").trim() : "";
                const specialCustomer = r.specialCaseData && r.specialCaseData.customer ? String(r.specialCaseData.customer).trim() : "";
                const effectiveCustomer = rawCustomer && rawCustomer !== "-" ? rawCustomer : (specialCustomer || currentCustomerName);
                if (effectiveCustomer) currentCustomerName = effectiveCustomer;
                effectiveCustomerNames.push(currentCustomerName);
            });

            const _pkgCol = headers.findIndex(h => h.toLowerCase().includes("package"));
            const _nfpCol = headers.findIndex(h => h.toLowerCase().trim() === "net floor price" || h.toLowerCase().trim() === "netfloor price");
            const colsToMerge = [...new Set([
                headers.findIndex(h => h.toLowerCase().includes("rm300") || h.toLowerCase().includes("basic commission (rm")),
                headers.findIndex(h => h.toLowerCase().includes("75%") || h.toLowerCase().includes("75 %")),
                headers.findIndex(h => h.toLowerCase().includes("full payment")),
                _pkgCol,
                _nfpCol
            ].filter(c => c !== -1))];

            // Columns that show "-" on the 2nd (NFP) row of each Basic+NFP pair.
            // Not the Sales Price column: the Basic row shows the Original Price
            // and the NFP row its own Cash Price (invoice_price_basis.py).
            const nfpDashCols = [...new Set([
                customerIdx,
                headers.findIndex(h => h.toLowerCase().includes("invoice date")),
                headers.findIndex(h => h.toLowerCase().includes("1st payment")),
                headers.findIndex(h => h.toLowerCase().includes("full payment")),
                headers.findIndex(h => h.toLowerCase().trim() === "system price")
            ].filter(c => c !== -1))];

            let i = 0;
            while (i < N) {
                let j = i + 1;
                while (j < N && fullAgentNames[j] === fullAgentNames[i] && effectiveCustomerNames[j] === effectiveCustomerNames[i]) j++;
                colsToMerge.forEach(col => {
                    if (col < headers.length) {
                        let r = i;
                        while (r < j) {
                            let next_r = r + 1;
                            if (col === _pkgCol) {
                                while (next_r < j) {
                                    const cv = cellGrid[r][col].value, nv = cellGrid[next_r][col].value;
                                    const isCvEmpty = (cv === "-" || !cv || cv.trim() === "");
                                    const isNvEmpty = (nv === "-" || !nv || nv.trim() === "");
                                    const cvNorm = String(cv || "").trim().toLowerCase();
                                    const nvNorm = String(nv || "").trim().toLowerCase();
                                    if ((!isCvEmpty && cvNorm === nvNorm) || (isNvEmpty && !isCvEmpty)) next_r++;
                                    else break;
                                }
                            } else {
                                while (next_r < j && cellGrid[next_r][col].value === cellGrid[r][col].value && cellGrid[r][col].value !== "-") next_r++;
                            }
                            if (next_r - r > 1) { cellGrid[r][col].rowspan = next_r-r; for (let k=r+1;k<next_r;k++) cellGrid[k][col].visible=false; }
                            r = next_r;
                        }
                    }
                });
                i = j;
            }

            // Pass: blank out repeated fields on NFP rows with "-"
            if (commissionIdx !== -1) {
                for (let ri = 0; ri < N; ri++) {
                    const commVal = String(rowsToRender[ri][commissionIdx] || "").toLowerCase().trim();
                    const isNfpRow = commVal.includes("net floor price") && !commVal.includes("new");
                    if (isNfpRow) {
                        nfpDashCols.forEach(col => {
                            if (col < (cellGrid[ri] || []).length) {
                                cellGrid[ri][col].value = "-";
                                cellGrid[ri][col].rowspan = 1;
                                if (cellGrid[ri][col].visible !== false) {
                                    cellGrid[ri][col].visible = true;
                                }
                            }
                        });
                    }
                }
            }

            // Build a lookup: for each original NFP row, find its special case NFP price
            const nfpSpecialPriceMap = new Map();
            state.specialCasePairs.forEach(pair => {
                // A case raised from the Basic row only has no NFP row, so there
                // is no revised NFP price to stack under the original.
                const nfpRow = pair.find(r => r && r.specialCaseData
                    && commissionIdx !== -1
                    && String(r[commissionIdx] || "").toLowerCase().includes("net floor"));
                if (!nfpRow) return;
                const scData = nfpRow.specialCaseData;
                if (!scData) return;
                const scNfpPrice = nfpRow[commissionPriceIdx];
                // Find the original NFP row for this agent+customer
                const agent = scData.agent;
                const customer = scData.customer;
                for (let ri = 0; ri < N; ri++) {
                    const r = rowsToRender[ri];
                    const an = fullAgentNames[ri];
                    const cust = customerIdx !== -1 ? String(r[customerIdx] || "").trim() : "";
                    const commVal = commissionIdx !== -1 ? String(r[commissionIdx] || "").toLowerCase().trim() : "";
                    if (an.toLowerCase() === agent.toLowerCase() && cust.toLowerCase() === customer.toLowerCase() && commVal.includes("net floor price") && !commVal.includes("new")) {
                        nfpSpecialPriceMap.set(r, scNfpPrice);
                    }
                }
            });

            const remarksIdx = headers.findIndex(h => h.toLowerCase().trim() === "remarks");
            const invoiceDateIdx = headers.findIndex(h => h.toLowerCase().includes("invoice date"));
            const firstPaymentIdx = headers.findIndex(h => h.toLowerCase().includes("1st payment"));
            const fullPaymentIdx = headers.findIndex(h => h.toLowerCase().includes("full payment"));
            const systemPriceIdx = headers.findIndex(h => h.toLowerCase().trim() === "system price");
            const nfpIdx = headers.findIndex(h => h.toLowerCase().trim() === "net floor price" || h.toLowerCase().trim() === "netfloor price");
            const salesPriceIdx = headers.findIndex(h => h.toLowerCase().trim() === "sales price" || h.toLowerCase().trim() === "total amount");
            const referralFeeIdx = headers.findIndex(h => h.toLowerCase().trim() === "referral fee");
            const specialCaseMergeCols = [...new Set([
                customerIdx,
                invoiceDateIdx,
                firstPaymentIdx,
                fullPaymentIdx,
                headers.findIndex(h => h.toLowerCase().includes("rm300") || h.toLowerCase().includes("basic commission (rm")),
                headers.findIndex(h => h.toLowerCase().includes("75%") || h.toLowerCase().includes("75 %")),
                headers.findIndex(h => h.toLowerCase().includes("package")),
                systemPriceIdx,
                nfpIdx
                // Sales Price is per row, not merged: Original Price on the
                // Basic row, Cash Price on the NFP row.
            ].filter(c => c !== -1))];

            // effectiveCustomerNames defined above

            const specialCaseGroupAnchorByRowIndex = new Array(N).fill(-1);
            const specialCaseGroupSpanByAnchor = new Map();
            const specialCaseGroupNfpByAnchor = new Map();
            const specialCaseGroupSalesByAnchor = new Map();
            const specialCaseGroupNewNfpRowByAnchor = new Map();
            let groupStart = 0;
            while (groupStart < N) {
                const groupCustomer = effectiveCustomerNames[groupStart];
                const groupAgent = fullAgentNames[groupStart];
                if (!groupCustomer) {
                    specialCaseGroupAnchorByRowIndex[groupStart] = groupStart;
                    specialCaseGroupSpanByAnchor.set(groupStart, 1);
                    groupStart++;
                    continue;
                }

                let groupEnd = groupStart + 1;
                while (
                    groupEnd < N &&
                    effectiveCustomerNames[groupEnd] === groupCustomer &&
                    fullAgentNames[groupEnd] === groupAgent
                ) {
                    groupEnd++;
                }

                for (let idx = groupStart; idx < groupEnd; idx++) {
                    specialCaseGroupAnchorByRowIndex[idx] = groupStart;
                }
                specialCaseGroupSpanByAnchor.set(groupStart, groupEnd - groupStart);

                for (let idx = groupStart; idx < groupEnd; idx++) {
                    const row = rowsToRender[idx];
                    if (!row || !row.specialCaseData || nfpIdx === -1) continue;
                    const rawNfp = row.specialCaseData.nfp;
                    if (rawNfp === undefined || rawNfp === null || String(rawNfp).trim() === "") continue;
                    const parsedNfp = Number(rawNfp);
                    if (parsedNfp === 0) continue;
                    const newNfpVal = Number.isFinite(parsedNfp)
                        ? `RM ${parsedNfp.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`
                        : String(rawNfp);
                    specialCaseGroupNfpByAnchor.set(groupStart, newNfpVal);
                    break;
                }

                // Once a special case has put a New Net Floor Price Commission
                // row in this group, that row owns the NFP special case: the
                // original NFP row stops opening the pop-up, so there is one
                // place to edit it rather than a second "Add" beside it.
                for (let idx = groupStart; idx < groupEnd; idx++) {
                    const row = rowsToRender[idx];
                    if (!row || !state.specialCaseRowRefs.has(row) || commissionIdx === -1) continue;
                    const t = String(row[commissionIdx] || "").toLowerCase();
                    if (!t.includes("new") || !(t.includes("net floor") || t.includes("netfloor"))) continue;
                    specialCaseGroupNewNfpRowByAnchor.set(groupStart, row);
                    break;
                }

                for (let idx = groupStart; idx < groupEnd; idx++) {
                    const row = rowsToRender[idx];
                    if (!row || !row.specialCaseData || salesPriceIdx === -1) continue;
                    const revisedSales = specialCaseRevisedSalesAmount(row.specialCaseData);
                    if (revisedSales == null) continue;
                    specialCaseGroupSalesByAnchor.set(groupStart, formatSpecialCaseRm(revisedSales));
                    break;
                }

                groupStart = groupEnd;
            }

            for (let ri = 0; ri < N; ri++) {
                const row = rowsToRender[ri];
                const agentName = fullAgentNames[ri];
                const custName = customerIdx !== -1 ? String(row[customerIdx] || "").trim() : "";
                const rowCommType = commissionIdx !== -1 ? String(row[commissionIdx] || "").trim() : "";
                const isTotalRow = agentName.toLowerCase().includes("total") || agentName.toLowerCase().includes("grand");
                const rowClass = getRowClass(agentName, isOutsource);
                // A Gan-only case restates neither commission, so its row is not
                // dressed as a special case: the red "New Basic Commission"
                // treatment would claim a change that was never made. It still
                // counts as a special case for editing, which is what carries the
                // saved rate back into the modal.
                const isGanOnlyCase = !!row.specialCaseData
                    && String(row.specialCaseData.rowKind || "").toLowerCase() === "gan";
                const isSpecialRow = state.specialCaseRowRefs.has(row) && !isGanOnlyCase;
                const groupNewNfpRow = specialCaseGroupNewNfpRowByAnchor.get(specialCaseGroupAnchorByRowIndex[ri]) || null;
                const rowCommLower = rowCommType.toLowerCase();
                const isOriginalNfpRow = !isSpecialRow && !rowCommLower.includes("new")
                    && (rowCommLower.includes("net floor") || rowCommLower.includes("netfloor"));
                const nfpHandedToNewRow = isOriginalNfpRow && !!groupNewNfpRow;
                const tr = document.createElement("tr");
                if (rowClass) tr.className = rowClass;
                if (specialCaseStageOn() && state.isAdmin && !isTotalRow) {
                    const approvalEntry = specialCaseCustomerEntry(agentName, effectiveCustomerNames[ri]);
                    if (approvalEntry) {
                        tr.dataset.scKey = `${String(approvalEntry.agent || "").toLowerCase()}||${String(approvalEntry.customer || "").toLowerCase()}`;
                        tr.style.cursor = "pointer";
                        tr.title = approvalEntry.approved || approvalEntry.advance_approved
                            ? "Approved - click to view or withdraw the approval"
                            : approvalEntry.approved_later ? `Approved for ${approvalEntry.approved_later}`
                            : approvalEntry.advance_approved_later ? `Advance approved for ${approvalEntry.advance_approved_later}`
                            : "Click to approve this customer's payout";
                        tr.addEventListener("click", () => {
                            openPayoutApprovalModal(approvalEntry, tr);
                        });
                    }
                }
                // Net Floor Price Commission rows sit on light blue so they read
                // apart from the customer's Basic Commission row above them.
                if (rowCommLower.includes("net floor") || rowCommLower.includes("netfloor")) {
                    tr.classList.add("nfp-commission-row");
                }
                // A special case now reads as the invoice's own row: same label,
                // same black text, the restated figures in place of the old.
                const groupAnchorIndex = specialCaseGroupAnchorByRowIndex[ri];
                const isGroupAnchor = groupAnchorIndex === ri;
                const isGroupFollower = groupAnchorIndex !== ri;

                for (let ci = 0; ci < headers.length; ci++) {
                    const cellVal = row[ci];
                    if (hiddenDetailCols.has(ci)) continue;
                    if (ci === agentIdx && !agentVisible[ri]) continue;
                    if (ci === totalInvColIdx && !totalInvVisible[ri]) continue;
                    if (colsToMerge.includes(ci) && !cellGrid[ri][ci].visible) continue;
                    if (isGroupFollower && specialCaseMergeCols.includes(ci)) continue;
                    const td = document.createElement("td");
                    let displayVal = cellGrid[ri][ci] ? cellGrid[ri][ci].value : (cellVal === null || cellVal === undefined ? "-" : String(cellVal));
                    if (payoutStageActive && state.filters.payoutStage === "advance" && ci === commissionPriceIdx) {
                        displayVal = advanceOnlyPrice(row, displayVal);
                    } else if (payoutStageActive && state.filters.payoutStage === "balance" && ci === commissionPriceIdx) {
                        // Same reasoning as advanceOnlyPrice, from the other end:
                        // when an invoice clears both milestones in one month the
                        // balance run owes the commission LESS the advance it
                        // already paid, not the whole figure.
                        const remainder = balanceRemainderValue(row, stageIdx, parseMoneyValue(displayVal));
                        if (remainder !== parseMoneyValue(displayVal)) displayVal = formatRM(remainder);
                    }
                    td.innerHTML = displayVal;
                    // The data keeps "New Basic Commission" (edit and delete
                    // find the case by it); the table shows the plain name.
                    if (isSpecialRow && ci === commissionIdx) {
                        td.textContent = String(displayVal).replace(/^\s*new\s+/i, "");
                    }
                    if (ci === agentIdx && displayVal !== "-") {
                        td.textContent = resolveAgentName(displayVal);
                        // The agent cell is merged down every row it owns, so
                        // the hover reads the invoice dates of all of them --
                        // one row's date would describe a single customer while
                        // the cell itself covers several, and they can straddle
                        // a role change.
                        let spannedDates = "";
                        const spannedCustomers = [];
                        const span = agentSpans[ri] > 1 ? agentSpans[ri] : 1;
                        for (let k = ri; k < Math.min(ri + span, N); k++) {
                            if (invoiceDateIdx !== -1) spannedDates += " " + String(rowsToRender[k][invoiceDateIdx] || "");
                            if (customerIdx !== -1) spannedCustomers.push(String(rowsToRender[k][customerIdx] || ""));
                        }
                        attachAgentRoleHover(td, agentName, spannedDates, spannedCustomers);
                    }
                    if (ci === agentIdx && agentSpans[ri] > 1) td.rowSpan = agentSpans[ri];
                    if (ci === totalInvColIdx && totalInvVisible[ri] && totalInvSpans[ri] > 1) td.rowSpan = totalInvSpans[ri];
                    if (colsToMerge.includes(ci) && cellGrid[ri][ci] && cellGrid[ri][ci].rowspan > 1) td.rowSpan = cellGrid[ri][ci].rowspan;
                    if (isGroupAnchor && specialCaseMergeCols.includes(ci)) td.rowSpan = specialCaseGroupSpanByAnchor.get(ri) || 1;
                    const colHeader = headers[ci];
                    if (isNumericHeader(colHeader)) td.classList.add("numeric");
                    else if (isDateHeader(colHeader)) td.classList.add("date");
                    // 2pt smaller than the rest of the row (user, 2026-10-30).
                    if (ci === overrideColIdx && displayVal !== "-") { td.style.fontWeight = "normal"; td.style.color = "#000"; td.style.fontSize = "calc(1em - 2pt)"; }

                    if (ci === customerIdx && !isTotalRow) {
                        const sysInfo = getCustomerSystemTooltip(custName);
                        if (sysInfo) {
                            td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, sysInfo));
                            td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                            td.addEventListener("mouseleave", hideCommCalcTooltip);
                        }
                        // Under Special Case an approved customer says so under
                        // its name (Basic row only; the NFP row's cell is "-").
                        if (specialCaseStageOn() && displayVal !== "-") {
                            const entry = specialCaseCustomerEntry(agentName, custName);
                            const note = entry && (entry.approved ? "Approved"
                                : entry.approved_later ? `Approved for ${entry.approved_later}`
                                : entry.advance_approved ? "Advance approved"
                                : entry.advance_approved_later ? `Advance approved for ${entry.advance_approved_later}` : "");
                            if (note) {
                                const tag = document.createElement("div");
                                tag.textContent = note;
                                tag.style.cssText = "font-size:11px;font-weight:600;margin-top:2px;color:"
                                    + (entry.approved || entry.advance_approved ? "var(--success, #15803d)" : "var(--text-muted)");
                                td.appendChild(tag);
                            }
                        }
                    }

                    // Referral name and fee are hand-entered: the ERP names a
                    // referrer on barely any invoice, so both cells open an
                    // editor rather than being read-only. Basic rows only --
                    // the fee is charged on the customer's basic sales, and the
                    // NFP line of the same customer would double it.
                    if ((ci === referralNameIdx || ci === referralFeeIdx) && !specialCaseStageOn()
                        && !isTotalRow && custName && custName !== "-"
                        && rowCommType.toLowerCase().includes("basic")) {
                        td.classList.add("referral-editable");
                        td.title = "Click to set the referral name and rate for this customer.";
                        const salesText = salesPriceIdx !== -1 ? String(row[salesPriceIdx] || "") : "";
                        td.addEventListener("click", () => openReferralModal({
                            agent: agentName,
                            customer: custName,
                            name: referralNameIdx !== -1 ? String(row[referralNameIdx] || "") : "",
                            fee: referralFeeIdx !== -1 ? String(row[referralFeeIdx] || "") : "",
                            sales: parseMoneyValue(salesText),
                        }));
                    }

                    if (ci === overrideColIdx && !isTotalRow && displayVal !== "-") {
                        const ovrInfo = getOverrideBreakdownTooltip(row, headers, custName, displayVal);
                        if (ovrInfo) {
                            td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, ovrInfo));
                            td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                            td.addEventListener("mouseleave", hideCommCalcTooltip);
                        }
                    }

                    // A revised floor price or sales price shows on its own --
                    // the old figure lives in the special case, not the table.
                    if (isGroupAnchor && ci === nfpIdx) {
                        const secondaryValue = specialCaseGroupNfpByAnchor.get(ri);
                        td.innerHTML = (secondaryValue && secondaryValue !== "-") ? secondaryValue : displayVal;
                    }

                    if (isGroupAnchor && ci === salesPriceIdx) {
                        const secondarySales = specialCaseGroupSalesByAnchor.get(ri);
                        if (secondarySales && secondarySales !== "-"
                            && parseMoneyValue(secondarySales) !== parseMoneyValue(displayVal)
                            && String(row[commissionIdx] || "").toLowerCase().includes("basic")) {
                            td.innerHTML = secondarySales;
                        }
                    }



                    // A special case's remark, in the row's normal text. The cell's
                    // background is left to the row — it used to be forced to
                    // the row's tier colour in JS, but with the tier tint gone
                    // there is nothing left to match, and inheriting keeps it
                    // level with its neighbours whether or not there's a remark.
                    if (isSpecialRow && remarksIdx !== -1 && ci === remarksIdx) {
                        td.textContent = (row.specialCaseData && row.specialCaseData.remarks) ? String(row.specialCaseData.remarks) : displayVal;
                        td.classList.add("special-case-remarks-cell");
                        td.style.whiteSpace = "normal";
                    }

                    // Special row: commission price opens the case on click
                    if (isSpecialRow && ci === commissionPriceIdx) {
                        if (userObj && !userObj.readOnly && state.activeSection === "basic_nfp" && !specialCaseStageOn() && isEditSpecialCaseEligible(rowCommType)) {
                            td.style.cursor = "pointer";
                            td.title = "Click to edit Special Case";
                            td.classList.add("clickable-special-case");
                            td.addEventListener("click", () => openEditSpecialCaseModal(row));
                        }
                    }

                    // Special row: commission label opens the case on click
                    if (isSpecialRow && ci === commissionIdx && isEditSpecialCaseEligible(rowCommType)) {
                        if (userObj && !userObj.readOnly && !specialCaseStageOn()) {
                            td.style.cursor = "pointer";
                            td.title = "Click to edit Special Case";
                            td.classList.add("clickable-special-case");
                            td.addEventListener("click", () => openEditSpecialCaseModal(row));
                        }
                    }

                    // Factory: brick-orange Insert Profit Sharing / clickable commission price
                    if (!isTotalRow && !isSpecialRow && !specialCaseStageOn() && ci === commissionPriceIdx && isFactoryBasicCommission(row, headers, agentName, custName)) {
                        const factoryDisplay = getFactoryCellDisplay(row, headers, agentName, custName, "agent");
                        if (factoryDisplay) td.innerHTML = factoryDisplay;
                        if (userObj && !userObj.readOnly) {
                            td.style.cursor = "pointer"; td.title = "Click to set Factory profit sharing rate";
                            td.addEventListener("click", () => openFactoryRateModal(row, headers, agentName, custName, "agent"));
                        }
                    }

                    // Factory: Safwan's own separate profit-sharing rate --
                    // independent of the agent's own rate above. Unlike the
                    // agent's commission price cell, this stays live on a
                    // special-case row too: a hand-added factory customer has
                    // no Safwan figure baked into the case, so it must fall
                    // back to the same clickable rate-entry flow as an organic
                    // factory row rather than showing a dead "-".
                    if (!isTotalRow && !specialCaseStageOn() && safwanColIdx !== -1 && ci === safwanColIdx && isFactoryBasicCommission(row, headers, agentName, custName)) {
                        const safwanDisplay = getFactoryCellDisplay(row, headers, agentName, custName, "safwan");
                        if (safwanDisplay) td.innerHTML = safwanDisplay;
                        if (userObj && !userObj.readOnly) {
                            td.style.cursor = "pointer"; td.title = "Click to set Safwan's Factory profit sharing rate";
                            td.addEventListener("click", () => openFactoryRateModal(row, headers, agentName, custName, "safwan"));
                        }
                    }

                    // Gan Lai Soon's override cell opens the same special case the
                    // Commission Price cell does, landing on the rate that drives it.
                    // Only on the Basic row: the paired Net Floor Price row never
                    // carries the override and always reads "-". Rows where he earns
                    // nothing (his own invoices, internal agents) show "-" too and are
                    // left alone rather than offering an edit that changes nothing.
                    if (state.activeSection === "basic_nfp" && !isTotalRow
                        && ganColIdx !== -1 && ci === ganColIdx
                        && String(row[ci] || "").trim() !== "-"
                        && String(rowCommType).toLowerCase().includes("basic")
                        && userObj && !userObj.readOnly) {
                        // Edit whenever a case is already stored against this row,
                        // including a Gan-only one. isSpecialRow is deliberately
                        // false for those (they carry no red restatement), so it
                        // cannot be the test here or the saved rate would come
                        // back as an empty box.
                        const hasStoredCase = !!row.specialCaseData;
                        td.style.cursor = "pointer";
                        td.classList.add("clickable-special-case");

                        // Same hover breakdown the Basic and NFP cells give. No
                        // title attribute alongside it: the browser's own tooltip
                        // would surface on top of this one.
                        const ganInfo = getGanOverrideBreakdown(row, headers, custName);
                        if (ganInfo) {
                            td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, ganInfo));
                            td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                            td.addEventListener("mouseleave", hideCommCalcTooltip);
                        } else {
                            td.title = hasStoredCase
                                ? "Click to edit Gan Lai Soon's override rate"
                                : "Click to set Gan Lai Soon's override rate";
                        }
                        td.addEventListener("click", () => {
                            hideCommCalcTooltip();
                            state.focusGanOverride = true;
                            state.specialCaseGanMode = true;
                            if (hasStoredCase) {
                                openEditSpecialCaseModal(row);
                            } else {
                                openAddSpecialCaseModal(agentName, custName, row);
                            }
                        });
                    }

                    // "EV package" stands where a net floor price would be, and
                    // opens the same Special Case editor the commission cells
                    // do -- that is where an EV job's floor price is entered.
                    if (state.activeSection === "basic_nfp" && !isTotalRow
                        && !specialCaseStageOn()
                        && String(displayVal).trim() === "EV package"
                        && userObj && !userObj.readOnly) {
                        td.style.cursor = "pointer";
                        td.title = "Click to set a net floor price for this EV job";
                        td.classList.add("clickable-special-case");
                        td.addEventListener("click", () => {
                            hideCommCalcTooltip();
                            if (isSpecialRow) openEditSpecialCaseModal(row);
                            // The NFP case already lives on the New NFP row.
                            else if (groupNewNfpRow) openEditSpecialCaseModal(groupNewNfpRow);
                            else openAddSpecialCaseModal(agentName, custName,
                                                         nfpRowForSpecialCase(row, rowsToRender));
                        });
                    }

                    // Add hover breakdown & click handlers for Basic/NFP commission cells
                    if (state.activeSection === "basic_nfp" && !isTotalRow) {
                        // The price cell's formula (Original Price / Cash Price).
                        if (String(headers[ci]).toLowerCase().trim() === "sales price"
                            && cellVal != null && !["", "-"].includes(String(cellVal).trim())) {
                            const priceInfo = getPriceBasisTooltip(row, headers, custName);
                            if (priceInfo) {
                                td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, priceInfo));
                                td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                                td.addEventListener("mouseleave", hideCommCalcTooltip);
                            }
                        }
                        if (ci === commissionIdx || ci === commissionPriceIdx) {
                            const isFactoryCell = isFactoryBasicCommission(row, headers, agentName, custName);
                            const calcInfo = getCommissionCalcBreakdown(row, headers, agentName, custName, ri, rowsToRender);
                            if (calcInfo) {
                                td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, calcInfo));
                                td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                                td.addEventListener("mouseleave", hideCommCalcTooltip);
                            }

                            // nfpHandedToNewRow: edit it from the New NFP row instead.
                            if (!isFactoryCell && !nfpHandedToNewRow && !specialCaseStageOn() && userObj && !userObj.readOnly) {
                                td.style.cursor = "pointer";
                                td.classList.add("clickable-special-case");
                                td.addEventListener("click", () => {
                                    hideCommCalcTooltip();
                                    if (isSpecialRow) {
                                        openEditSpecialCaseModal(row);
                                    } else {
                                        openAddSpecialCaseModal(agentName, custName, row);
                                    }
                                });
                            }
                        }
                    }

                    if (ci === remarksIdx) markSpecialCaseWords(td);
                    tr.appendChild(td);
                }
                tableBody.appendChild(tr);
            }
            rowCount.textContent = N + " rows";

        } else {
            // ANP: only the agent clicked in the summary has customer rows
            // shown; null on every other section (no filtering).
            const anpAgentKey = state.activeSection === "anp"
                ? renderAnpAgentSummary(rows, headers, agentIdx, customerIdx, isOutsource) : null;
            let displayedRows = 0;
            let currentAgentName = "";
            rows.forEach(row => {
                const rawAgentName = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim() : "";
                if (rawAgentName) currentAgentName = rawAgentName;
                const agentName = currentAgentName;
                const custName  = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
                if (!matchesSearch(agentName, custName)) return;
                if (anpAgentKey !== null && agentName.toLowerCase().trim() !== anpAgentKey) return;
                
                // Single agent filtering
                if (userObj && userObj.filterAgentName !== null) {
                    if (agentName.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) return;
                }
                
                const tr = document.createElement("tr");
                const rowClass = getRowClass(agentName, isOutsource);
                if (rowClass) tr.className = rowClass;
                const isTotalRow = agentName.toLowerCase().includes("total") || agentName.toLowerCase().includes("grand");

                for (let ci = 0; ci < headers.length; ci++) {
                    const cellVal = row[ci];
                    const td = document.createElement("td");
                    td.innerHTML = cellVal === null || cellVal === undefined ? "-" : String(cellVal);
                    const colHeader = headers[ci];
                    if (isNumericHeader(colHeader)) td.classList.add("numeric");
                    else if (isDateHeader(colHeader)) td.classList.add("date");
                    if (isAgentHeader(colHeader) && cellVal != null && String(cellVal).trim()) {
                        td.textContent = resolveAgentName(cellVal);
                        attachAgentRoleHover(td, agentName, invoiceDateCellOf(row, headers));
                    }

                    // ANP customer cell: the same System Details hover as the
                    // Basic & NFP table (user, 2026-11-18). system_details
                    // covers the whole year's invoices, not one month's.
                    // ANP Collected Payment: the payments behind the figure.
                    if (state.activeSection === "anp" && !isTotalRow && custName
                        && String(colHeader).toLowerCase().trim() === "collected payment"
                        && anpInvoicesForCustomer(custName).length) {
                        attachAnpPaymentsHover(td, `Payments — ${custName}`,
                            () => anpInvoicesForCustomer(custName).map(i => ({ invoice: i, customer: custName })), false);
                    }

                    if (state.activeSection === "anp" && ci === customerIdx && !isTotalRow && custName) {
                        const sysInfo = getCustomerSystemTooltip(custName);
                        if (sysInfo) {
                            td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, sysInfo));
                            td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                            td.addEventListener("mouseleave", hideCommCalcTooltip);
                        }
                    }

                    // "EV package" stands where a net floor price would be, and
                    // opens the same Special Case editor the commission cells
                    // do -- that is where an EV job's floor price is entered.
                    if (state.activeSection === "basic_nfp" && !isTotalRow
                        && String(cellVal).trim() === "EV package"
                        && userObj && !userObj.readOnly) {
                        td.style.cursor = "pointer";
                        td.title = "Click to set a net floor price for this EV job";
                        td.classList.add("clickable-special-case");
                        td.addEventListener("click", () => {
                            hideCommCalcTooltip();
                            openAddSpecialCaseModal(agentName, custName, nfpRowForSpecialCase(row, rows));
                        });
                    }

                    // Add hover breakdown & click handlers for Basic/NFP commission cells
                    if (state.activeSection === "basic_nfp" && !isTotalRow) {
                        // The price cell's formula (Original Price / Cash Price).
                        if (String(headers[ci]).toLowerCase().trim() === "sales price"
                            && cellVal != null && !["", "-"].includes(String(cellVal).trim())) {
                            const priceInfo = getPriceBasisTooltip(row, headers, custName);
                            if (priceInfo) {
                                td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, priceInfo));
                                td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                                td.addEventListener("mouseleave", hideCommCalcTooltip);
                            }
                        }
                        if (ci === commissionIdx || ci === commissionPriceIdx) {
                            const isFactoryCell = isFactoryBasicCommission(row, headers, agentName, custName);
                            const calcInfo = getCommissionCalcBreakdown(row, headers, agentName, custName, displayedRows, rows);
                            if (calcInfo) {
                                td.addEventListener("mouseenter", (e) => showCommCalcTooltip(e, calcInfo));
                                td.addEventListener("mousemove", (e) => moveCommCalcTooltip(e));
                                td.addEventListener("mouseleave", hideCommCalcTooltip);
                            }

                            if (!isFactoryCell && !specialCaseStageOn() && userObj && !userObj.readOnly) {
                                td.style.cursor = "pointer";
                                td.classList.add("clickable-special-case");
                                td.addEventListener("click", () => {
                                    hideCommCalcTooltip();
                                    openAddSpecialCaseModal(agentName, custName, row);
                                });
                            }
                        }
                    }

                    if (String(colHeader).toLowerCase().trim() === "remarks") markSpecialCaseWords(td);
                    tr.appendChild(td);
                }
                tableBody.appendChild(tr);
                displayedRows++;
            });
            rowCount.textContent = displayedRows + " rows";
        }
    }

    /** ANP page: "Summary Agent Commission" -- one row per agent, totalled from
     *  the customer rows below it (Total Amount and EP Point added up, the
     *  agent's Commission Price as the customer table states it once) -- and
     *  the "Summary Agent Commission by Customer" title over that table. Same
     *  search and agent filter as the customer rows, so the two always agree.
     *  Both use the classes the per-render cleanup removes.
     *
     *  The customer table shows one agent at a time: the one clicked here
     *  (clicking them again hides it), or the only agent left when a filter
     *  narrows it to one. Returns that agent's key (lower-case raw name), or
     *  "" when nobody is picked -- then the customer table and its title stay
     *  off the page. */
    /** ANP page: the EP Point and Commission Price headers, shaded #45d65a in
     *  both ANP tables (styles.css .anp-highlight-header). */
    function isAnpHighlightHeader(h) {
        if (state.activeSection !== "anp") return false;
        const n = String(h).toLowerCase().trim();
        return n === "ep point" || n === "commission price";
    }

    /** ANP per agent: Total Amount and EP Point summed over their customers,
     *  Commission Price is the agent's tier payout (repeated on each row, so
     *  the largest is taken, not the sum). `applySearch` false keeps the
     *  month's full figures for the money card. */
    /** ANP rows of agents whose Commission Price is above zero. The agent name
     *  sits on an agent's first row only, so rows are kept per agent block. */
    /** ANP Collected Payment hover (user, 4 Dec 2026): how many payments each
     *  invoice has, each one's paid-on and created-at date, and which is the
     *  1st payment the column counts. Payments come from /api/anp-payments,
     *  fetched on first hover and kept for the page's life. */
    const anpPaymentCache = new Map();   // invoice number -> [payments]
    let anpPayHoverToken = 0;

    function anpInvoicesForCustomer(custName) {
        return state.rawData?.sections?.anp?.customer_invoices?.[String(custName || "").trim().toLowerCase()] || [];
    }

    async function anpLoadPayments(invoices) {
        const missing = invoices.filter(i => !anpPaymentCache.has(i));
        if (missing.length) {
            const res = await fetch(`/api/anp-payments?invoices=${encodeURIComponent(missing.join(","))}`);
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || "Could not load payments");
            missing.forEach(i => anpPaymentCache.set(i, (d.invoices || {})[i] || []));
        }
        return invoices.map(i => ({ invoice: i, payments: anpPaymentCache.get(i) || [] }));
    }

    function anpPaymentsHtml(groups, compact) {
        const cell = "padding:2px 8px 2px 0;white-space:nowrap;";
        const late = p => p.created_on && p.paid_on && p.created_on.slice(0, 7) > p.paid_on.slice(0, 7);
        if (compact) {
            // Summary Agent row: one line per invoice, its counted payment.
            const rows = groups.map(g => {
                const f = g.payments.find(p => p.first);
                return `<tr><td style="${cell}">${escapeHtml(g.customer || "")}</td>
                    <td style="${cell}">${escapeHtml(g.invoice)}</td>
                    <td style="${cell}text-align:center;">${g.payments.length}</td>
                    <td style="${cell}">${escapeHtml(f ? f.paid_on : "-")}</td>
                    <td style="${cell}${f && late(f) ? "color:#f87171;font-weight:700;" : ""}">${escapeHtml(f ? f.created_on || "-" : "-")}</td>
                    <td style="${cell}text-align:right;">${f ? formatRM(f.amount) : "-"}</td></tr>`;
            }).join("");
            return `<table style="border-collapse:collapse;font-size:12px;">
                <thead><tr><th style="${cell}text-align:left;">Customer</th><th style="${cell}text-align:left;">Invoice</th>
                <th style="${cell}">Payments</th><th style="${cell}text-align:left;">1st paid at</th>
                <th style="${cell}text-align:left;">Created at</th><th style="${cell}text-align:right;">1st payment</th></tr></thead>
                <tbody>${rows}</tbody></table>`;
        }
        return groups.map(g => {
            const rows = g.payments.map((p, n) => `<tr${p.first ? ' style="font-weight:700;"' : ""}>
                    <td style="${cell}">${n + 1}</td>
                    <td style="${cell}">${escapeHtml(p.paid_on || "-")}</td>
                    <td style="${cell}${late(p) ? "color:#f87171;" : ""}">${escapeHtml(p.created_on || "-")}</td>
                    <td style="${cell}text-align:right;">${formatRM(p.amount)}</td>
                    <td style="${cell}">${p.first ? "← counted" : ""}</td></tr>`).join("");
            return `<div style="margin-bottom:8px;">
                <div><strong>${escapeHtml(g.invoice)}</strong> — ${g.payments.length} payment${g.payments.length === 1 ? "" : "s"}</div>
                ${g.payments.length ? `<table style="border-collapse:collapse;font-size:12px;margin-top:2px;">
                    <thead><tr><th style="${cell}text-align:left;">#</th><th style="${cell}text-align:left;">Paid at</th>
                    <th style="${cell}text-align:left;">Created at</th><th style="${cell}text-align:right;">Amount</th><th></th></tr></thead>
                    <tbody>${rows}</tbody></table>` : ""}
            </div>`;
        }).join("");
    }

    /** Wires the hover onto a Collected Payment cell. `groupsOf` returns
     *  [{invoice, customer}] for the cell. */
    function attachAnpPaymentsHover(td, title, groupsOf, compact) {
        let inside = false;
        // The tooltip is capped at 440px for the formula hovers; these tables
        // need more, and are kept on screen by measuring the real width.
        const place = (e) => {
            const el = getOrCreateCommCalcTooltip();
            el.style.maxWidth = "720px";
            moveCommCalcTooltip(e);
            const vw = document.documentElement.clientWidth || window.innerWidth;
            const w = el.offsetWidth;
            if (vw && parseFloat(el.style.left) + w > vw - 10) el.style.left = `${Math.max(10, vw - w - 10)}px`;
        };
        const note = compact
            ? "ANP counts the 1st payment on each invoice. Created at in red: keyed in a later month than paid."
            : "Bold row is the 1st payment, the one ANP counts. Created at in red: keyed in a later month than paid.";
        td.addEventListener("mouseenter", async (e) => {
            inside = true;
            const token = ++anpPayHoverToken;
            const list = groupsOf();
            if (!list.length) return;
            let last = e;
            td._anpLastEvent = (ev) => { last = ev; };
            showCommCalcTooltip(e, { title, preformula: "Loading payments…" });
            place(e);
            try {
                const loaded = await anpLoadPayments(list.map(g => g.invoice));
                if (!inside || token !== anpPayHoverToken) return;
                const groups = loaded.map((g, i) => ({ ...g, customer: list[i].customer }));
                showCommCalcTooltip(last, { title, preformula: anpPaymentsHtml(groups, compact),
                                            subtext: escapeHtml(note) });
                place(last);
            } catch (err) {
                if (inside && token === anpPayHoverToken) {
                    showCommCalcTooltip(last, { title, preformula: escapeHtml(err.message) });
                    place(last);
                }
            }
        });
        td.addEventListener("mousemove", (e) => { if (td._anpLastEvent) td._anpLastEvent(e); place(e); });
        td.addEventListener("mouseleave", () => {
            inside = false;
            hideCommCalcTooltip({ type: "mouseleave" });
            getOrCreateCommCalcTooltip().style.maxWidth = "";
        });
    }

    /** Widens the shared tooltip for a table and keeps it on screen. */
    function placeWideTooltip(e) {
        const el = getOrCreateCommCalcTooltip();
        // Wide enough for the whole table (user, 4 Dec 2026: the Cases hover
        // cut its text off at 720px), never wider than the window.
        el.style.maxWidth = "min(1100px, calc(100vw - 20px))";
        el.style.width = "max-content";
        moveCommCalcTooltip(e);
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        if (vw && parseFloat(el.style.left) + el.offsetWidth > vw - 10)
            el.style.left = `${Math.max(10, vw - el.offsetWidth - 10)}px`;
        if (vh && parseFloat(el.style.top) + el.offsetHeight > vh - 10)
            el.style.top = `${Math.max(10, vh - el.offsetHeight - 10)}px`;
    }

    /** Star Performance Cases / EP Point hover: each case's line, ANS, the
     *  rule, EP and cases, the totals, then the level ladder the cases are
     *  read against. `lines` is [{c: customer, k: RES|COM, s: ANS, e: EP,
     *  n: cases}] from star_lines_by_agent. */
    function starCalcHtml(lines, totalCases, levels) {
        const num = (v, d = 2) => Number(v || 0).toLocaleString("en-MY",
            { minimumFractionDigits: d, maximumFractionDigits: 2 });
        const cell = "padding:2px 8px 2px 0;white-space:nowrap;";
        // Every column but Customer is centred (user, 4 Dec 2026).
        const mid = "padding:2px 6px;white-space:nowrap;text-align:center;";
        const rule = l => l.k === "COM"
            ? "COM: 1st RM40k + 40% of rest; cases = EP ÷ 50,000 (1–6)"
            : "RES: EP = Sales; 1 case";
        const shown = lines.slice(0, 15);
        const rows = shown.map(l => `<tr><td style="${cell}">${escapeHtml(l.c || "-")}</td>
            <td style="${mid}">${escapeHtml(l.k)}</td>
            <td style="${mid}">${num(l.s)}</td>
            <td style="${mid}color:#94a3b8;font-size:11px;">${escapeHtml(rule(l))}</td>
            <td style="${mid}">${num(l.e)}</td>
            <td style="${mid}">${num(l.n, 0)}</td></tr>`).join("")
            + (lines.length > shown.length
                ? `<tr><td colspan="6" style="${cell}color:#94a3b8;">…and ${lines.length - shown.length} more case(s), in the totals</td></tr>` : "");
        const sum = k => lines.reduce((t, l) => t + Number(l[k] || 0), 0);
        const cases = Number(totalCases || sum("n"));
        const ladder = (levels || []).map(([min, label, reward]) => {
            const hit = cases >= min && !(levels.find(x => x[0] > min && cases >= x[0]));
            return `<span style="${hit ? "color:#fbbf24;font-weight:700;" : "color:#94a3b8;"}">${escapeHtml(label)} ≥${min} = RM${reward}</span>`;
        }).join(" · ");
        return `<table style="border-collapse:collapse;font-size:12px;">
            <thead><tr><th style="${cell}text-align:left;">Customer</th><th style="${mid}">Line</th>
            <th style="${mid}">Sales</th><th style="${mid}">Rule</th>
            <th style="${mid}">EP</th><th style="${mid}">Cases</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr style="font-weight:700;border-top:1px solid rgba(255,255,255,0.25);">
                <td style="${cell}" colspan="2">Total (${lines.length} case${lines.length === 1 ? "" : "s"})</td>
                <td style="${mid}">${num(sum("s"))}</td><td></td>
                <td style="${mid}">${num(sum("e"))}</td>
                <td style="${mid}">${num(cases, 0)}</td></tr></tfoot>
        </table>
        <div style="margin-top:6px;">EP is earned on Sales (100% paid: Commission Price; below: Sales Price). No EP multiplier in the contest.</div>
        <div style="margin-top:4px;">${ladder}</div>`;
    }

    // Trilogy Grand Prize (RM) hover (user, 4 Dec 2026): each month's Star
    // Performance Reward (cases x the month's reward per case, nothing under
    // 2 cases), then the Grand Prize by Method 1 / Method 2, then the sum.
    function trilogyCalcHtml(monthLabels, monthly, levels) {
        const num = (v, d = 2) => Number(v || 0).toLocaleString("en-MY",
            { minimumFractionDigits: d, maximumFractionDigits: 2 });
        const mid = "padding:2px 8px;white-space:nowrap;text-align:center;";
        const left = "padding:2px 8px 2px 0;white-space:nowrap;text-align:left;";
        const perCase = c => c >= 10 ? ["★★★★★ Supreme", 600] : c >= 8 ? ["★★★★", 500]
            : c >= 6 ? ["★★★", 400] : c >= 4 ? ["★★", 300] : c >= 2 ? ["★", 200] : ["below 2 cases", 0];
        let spr = 0;
        const monthRows = monthLabels.map((m, i) => {
            const c = Number(monthly[i] || 0);
            const [lvl, rate] = perCase(c);
            const amt = c >= 2 ? c * rate : 0;
            spr += amt;
            return `<tr><td style="${left}">${escapeHtml(m)}</td><td style="${mid}">${num(c, 0)}</td>
                <td style="${mid}">${escapeHtml(lvl)}</td><td style="${mid}">${rate ? "RM " + num(rate, 0) : "-"}</td>
                <td style="${mid}">${num(amt)}</td></tr>`;
        }).join("");
        const lowest = Math.min(...monthly.map(Number));
        const total = monthly.reduce((t, c) => t + Number(c || 0), 0);
        const m1 = levels.find(lv => lowest >= lv[1]);
        const m2 = levels.find(lv => total >= lv[2]);
        const best = [m1, m2].filter(Boolean).sort((a, b) => b[0] - a[0])[0];
        const prize = best ? Number(best[3]) : 0;
        const lvTxt = lv => lv ? `${"★".repeat(lv[0])} = RM ${num(lv[3], 0)}` : "no level";
        const hl = lv => lv && best && lv[0] === best[0] ? "color:#fbbf24;font-weight:700;" : "";
        const ladder = levels.map(lv => `${"★".repeat(lv[0])} ${lv[1]} each month or ${lv[2]} combined = RM ${num(lv[3], 0)}`).join(" · ");
        return `<div style="font-weight:700;margin-bottom:4px;">1. Star Performance Rewards</div>
        <table style="border-collapse:collapse;font-size:12px;">
            <thead><tr><th style="${left}">Month</th><th style="${mid}">Cases</th><th style="${mid}">Level</th>
            <th style="${mid}">Per case</th><th style="${mid}">Reward (RM)</th></tr></thead>
            <tbody>${monthRows}</tbody>
            <tfoot><tr style="font-weight:700;border-top:1px solid rgba(255,255,255,0.25);">
                <td style="${left}" colspan="4">Star Performance Rewards</td><td style="${mid}">${num(spr)}</td></tr></tfoot>
        </table>
        <div style="font-weight:700;margin:8px 0 4px;">2. Grand Prize (the higher method wins)</div>
        <div style="${hl(m1)}">Method 1: lowest month ${num(lowest, 0)} cases → ${lvTxt(m1)}</div>
        <div style="${hl(m2)}">Method 2: combined ${num(total, 0)} cases → ${lvTxt(m2)}</div>
        <div>Grand Prize: RM ${num(prize)}</div>
        <div style="font-weight:700;margin-top:8px;border-top:1px solid rgba(255,255,255,0.25);padding-top:4px;">
            Trilogy Grand Prize = ${num(spr)} + ${num(prize)} = RM ${num(spr + prize)}</div>
        <div style="margin-top:6px;color:#94a3b8;font-size:11px;">${escapeHtml(ladder)}</div>`;
    }

    // Trilogy Total Cases hover: each month's Star Performance cases, the
    // lowest month (Method 1) and the combined total (Method 2).
    function trilogyCasesHtml(monthLabels, monthly) {
        const num = v => Number(v || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 });
        const mid = "padding:2px 10px;white-space:nowrap;text-align:center;";
        const left = "padding:2px 10px 2px 0;white-space:nowrap;text-align:left;";
        const total = monthly.reduce((t, c) => t + Number(c || 0), 0);
        const lowest = Math.min(...monthly.map(Number));
        const rows = monthLabels.map((m, i) => `<tr><td style="${left}">${escapeHtml(m)}</td>
            <td style="${mid}">${num(monthly[i])}</td></tr>`).join("");
        return `<table style="border-collapse:collapse;font-size:12px;">
            <thead><tr><th style="${left}">Month</th><th style="${mid}">Cases</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr style="font-weight:700;border-top:1px solid rgba(255,255,255,0.25);">
                <td style="${left}">Total</td><td style="${mid}">${num(total)}</td></tr></tfoot>
        </table>
        <div style="margin-top:6px;">Method 1 (lowest month): ${num(lowest)} · Method 2 (combined): ${num(total)}</div>
        <div style="margin-top:4px;color:#94a3b8;font-size:11px;">Cases are each month's Star Performance cases to date (RES 1 case; COM EP ÷ 50,000, 1–6).</div>`;
    }

    function anpRowsWithCommission(rows, headers) {
        const lower = (headers || []).map(h => String(h).toLowerCase().trim());
        const agentIdx = lower.indexOf("agent");
        const customerIdx = lower.indexOf("customer");
        if (agentIdx === -1 || lower.indexOf("commission price") === -1) return rows || [];
        const totals = anpAgentTotals(rows || [], headers, agentIdx, customerIdx, false);
        let cur = "";
        return (rows || []).filter(row => {
            const raw = row && row[agentIdx] ? String(row[agentIdx]).trim() : "";
            if (raw) cur = raw;
            if (!cur || /total|grand/i.test(cur)) return true;
            const a = totals.get(cur);
            return !!a && a.comm > 0;
        });
    }

    function anpAgentTotals(rows, headers, agentIdx, customerIdx, applySearch) {
        const userObj = USER_ROLES[state.currentUser];
        const lower = headers.map(h => String(h).toLowerCase().trim());
        const totIdx = lower.indexOf("total amount");
        const paidIdx = lower.indexOf("collected payment");
        const epIdx = lower.indexOf("ep point");
        const commIdx = lower.indexOf("commission price");
        const byAgent = new Map();
        let cur = "";
        rows.forEach(row => {
            const raw = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim() : "";
            if (raw) cur = raw;
            const cust = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
            if (!cur || /total|grand/i.test(cur)) return;
            if (applySearch && !matchesSearch(cur, cust)) return;
            if (userObj && userObj.filterAgentName !== null
                && cur.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) return;
            const a = byAgent.get(cur) || { total: 0, paid: 0, ep: 0, comm: 0 };
            if (totIdx !== -1) a.total += parseMoneyValue(row[totIdx]);
            if (paidIdx !== -1) a.paid += parseMoneyValue(row[paidIdx]);
            if (epIdx !== -1) a.ep += parseMoneyValue(row[epIdx]);
            if (commIdx !== -1) a.comm = Math.max(a.comm, parseMoneyValue(row[commIdx]));
            byAgent.set(cur, a);
        });
        return byAgent;
    }

    /** ANP page cards: Total Sales as on the other tabs, then the ANP payout
     *  itself. Other Commission and Referral Fee belong to Basic & NFP and
     *  are not shown here. */
    function renderAnpTotalCards(rows, headers, agentIdx, customerIdx) {
        renderSectionTotalCards();
        if (!rateCardsContainer) return;
        let totalComm = 0;
        anpAgentTotals(rows, headers, agentIdx, customerIdx, false).forEach(a => { totalComm += a.comm; });
        const cards = rateCardsContainer.querySelectorAll(".rate-card");
        cards.forEach((card, i) => {
            if (i >= 2) { card.remove(); return; }
            if (i === 1) {
                card.querySelector(".metric-label").textContent = "Total Commission (RM)";
                card.querySelector(".metric-value").textContent = formatRM(totalComm);
            }
        });
        rateCardsContainer.appendChild(makeAnpRulesNoteCard());
    }

    // ANP tiers as saved on the Data page (fetched once); the built-in
    // defaults until the fetch answers, or if it fails.
    let anpRuleTiers = null;
    let anpRuleTiersLoading = false;
    const ANP_DEFAULT_TIERS = [
        { from_amount: "0", to_amount: "59999.99", commission_rm: "0" },
        { from_amount: "60000", to_amount: "179999.99", commission_rm: "500" },
        { from_amount: "180000", to_amount: "359999.99", commission_rm: "1000" },
        { from_amount: "360000", to_amount: "719999.99", commission_rm: "1500" },
        { from_amount: "720000", to_amount: "", commission_rm: "2000" },
    ];

    function anpTierText(t) {
        const k = v => {
            const x = Number(String(v || "0").replace(/,/g, ""));
            return x >= 1000 ? `${Math.round(x / 1000)}k` : String(Math.round(x));
        };
        const rm = `RM ${Number(String(t.commission_rm || "0").replace(/,/g, "")).toLocaleString("en-MY")}`;
        if (Number(t.from_amount || 0) === 0) return `under ${k(Number(t.to_amount) + 0.01)} = ${rm}`;
        return `${k(t.from_amount)}+ = ${rm}`;
    }

    /** The ANP rules, as a note card beside Total Commission. Wording set by
     *  the user, 2026-11-18; the tier lines come from the Data page. */
    // The commercial 40k/40% EP split starts with May 2026 (user, 2026-11-18),
    // so the note only shows that line from the May 2026 report onwards.
    function anpCommercialSplitApplies() {
        const y = Number(state.activeYear) || 0, m = Number(state.activeMonth) || 0;
        return y > 2026 || (y === 2026 && m >= 5);
    }

    function makeAnpRulesNoteCard() {
        const card = document.createElement("div");
        card.className = "card rate-card anp-note-card";
        const tiers = (anpRuleTiers && anpRuleTiers.length) ? anpRuleTiers : ANP_DEFAULT_TIERS;
        card.innerHTML = `
            <div class="anp-note-title">ANP rules</div>
            <ul class="anp-note-list">
                <li>the 1st payment's paid-on date</li>
                <li>EP (RM) = total (RM) − EPP (RM)</li>
                ${anpCommercialSplitApplies() ? `<li>Commercial over 36 panels:<br>first RM 40,000 at 100%, rest at 40%</li>` : ""}
                <li>Commission Tier
                    <div class="anp-note-tiers">${tiers.map(t => `<div>${anpTierText(t)}</div>`).join("")}</div>
                </li>
                <li>Sample quotations earn nothing; cancelled cases are clawed back.</li>
            </ul>`;
        if (!anpRuleTiers && !anpRuleTiersLoading) {
            anpRuleTiersLoading = true;
            const now = new Date();
            const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
            fetch(`/api/anp-rules?effective_from=${ym}`)
                .then(r => r.ok ? r.json() : null)
                .then(data => {
                    if (data && Array.isArray(data.tiers) && data.tiers.length) {
                        anpRuleTiers = data.tiers;
                        document.querySelectorAll(".anp-note-card").forEach(old => old.replaceWith(makeAnpRulesNoteCard()));
                    }
                })
                .catch(() => {})
                .finally(() => { anpRuleTiersLoading = false; });
        }
        return card;
    }

    function renderAnpAgentSummary(rows, headers, agentIdx, customerIdx, isOutsource) {
        const byAgent = anpAgentTotals(rows, headers, agentIdx, customerIdx, true);

        const wrapper = document.createElement("div");
        wrapper.className = "agent-summary-inline-wrapper";
        const headerDiv = document.createElement("div");
        headerDiv.className = "agent-summary-inline-header";
        const h4 = document.createElement("h4");
        h4.textContent = "Summary Agent Commission";
        headerDiv.appendChild(h4);
        const badge = document.createElement("span");
        badge.className = "agent-summary-inline-badge";
        badge.textContent = byAgent.size + " rows";
        headerDiv.appendChild(badge);
        wrapper.appendChild(headerDiv);

        const keys = [...byAgent.keys()].map(a => a.toLowerCase().trim());
        const picked = String(state.selectedAnpAgent || "").toLowerCase().trim();
        let shownKey = picked && keys.includes(picked) ? picked : "";
        if (!shownKey && keys.length === 1) shownKey = keys[0];

        const fmtPoints = (n) => n ? n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-";
        const table = document.createElement("table");
        table.className = "agent-summary-inline-table";
        table.innerHTML = `<thead><tr>
            <th>Agent</th><th class="numeric">Total Amount</th>
            <th class="numeric">Collected Payment</th>
            <th class="numeric anp-highlight-header">EP Point</th>
            <th class="numeric anp-highlight-header">Commission Price</th>
            <th style="text-align:center;width:145px;" title="Select payout status (Unpaid, Paid, Clawback, Clawback Collected).">Paid</th>
        </tr></thead>`;
        loadPayoutPaid("anp");
        const tbody = document.createElement("tbody");
        byAgent.forEach((a, agent) => {
            const tr = document.createElement("tr");
            const rc = getRowClass(agent, isOutsource);
            if (rc) tr.className = rc;
            const key = agent.toLowerCase().trim();
            tr.classList.add("summary-agent-clickable");
            if (key === shownKey) tr.classList.add("summary-agent-selected");
            tr.title = key === shownKey ? "Click to hide this agent's customers" : "Click to show this agent's customers below";
            tr.addEventListener("click", () => {
                const opening = key !== shownKey;
                state.selectedAnpAgent = opening ? key : "";
                renderActiveSection();
                if (opening) {
                    const t = tableContainer.querySelector(".customer-detail-title");
                    if (t && t.scrollIntoView) t.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            });
            const tdAgent = document.createElement("td");
            tdAgent.textContent = resolveAgentName(agent);
            tr.appendChild(tdAgent);
            [a.total ? formatRM(a.total) : "-", a.paid ? formatRM(a.paid) : "-", fmtPoints(a.ep), a.comm ? formatRM(a.comm) : "-"].forEach((v, vi) => {
                const td = document.createElement("td");
                td.className = "numeric";
                td.textContent = v;
                // Collected Payment: each invoice's 1st payment, with dates.
                if (vi === 1 && a.paid) {
                    attachAnpPaymentsHover(td, `Payments — ${resolveAgentName(agent)}`, () => {
                        const out = [];
                        let cur = "";
                        rows.forEach(r => {
                            const raw = agentIdx !== -1 && r[agentIdx] ? String(r[agentIdx]).trim() : "";
                            if (raw) cur = raw;
                            if (cur !== agent) return;
                            const cust = customerIdx !== -1 && r[customerIdx] ? String(r[customerIdx]).trim() : "";
                            if (!cust) return;
                            anpInvoicesForCustomer(cust).forEach(i => {
                                if (!out.some(o => o.invoice === i)) out.push({ invoice: i, customer: cust });
                            });
                        });
                        return out;
                    }, true);
                }
                tr.appendChild(td);
            });
            const tdPaid = document.createElement("td");
            tdPaid.style.textAlign = "center";
            tdPaid.style.verticalAlign = "middle";
            const paidName = String(agent || "");
            const paidKey = paidName.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
            if (paidKey && !/total|summary|grand/.test(paidKey)) {
                tdPaid.appendChild(createPayoutPaidSelect(paidName, "anp"));
            } else {
                tdPaid.textContent = "-";
            }
            tr.appendChild(tdPaid);
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        wrapper.appendChild(table);
        const hr = document.createElement("hr");
        hr.className = "agent-summary-inline-divider";
        wrapper.appendChild(hr);
        tableContainer.insertBefore(wrapper, dataTable);

        const hint = document.getElementById("tableHeaderHint");
        if (hint && byAgent.size) {
            hint.textContent = "Click an agent in Summary Agent Commission below to see their customers.";
            hint.style.display = "";
        }
        if (!shownKey) {
            dataTable.style.display = "none";
            return "";
        }
        const shownName = [...byAgent.keys()].find(a => a.toLowerCase().trim() === shownKey) || "";
        const title = document.createElement("div");
        title.className = "customer-detail-title";
        title.style.cssText = "margin-top:20px;margin-bottom:12px";
        const th4 = document.createElement("h4");
        th4.style.cssText = "font-family:'Outfit',sans-serif;font-size:20px;font-weight:700;color:var(--text-main);margin-bottom:4px";
        th4.textContent = `Summary Agent Commission by Customer — ${resolveAgentName(shownName)}`;
        title.appendChild(th4);
        tableContainer.insertBefore(title, dataTable);
        return shownKey;
    }

    // -------------------------------------------------------------
    // Production Bonus refunds
    // -------------------------------------------------------------
    // An invoice that collected more than it was worth owes the customer the
    // difference. Small overpayments are rounding, not refunds, so only amounts
    // above this get a remark -- without it the column fills with 20-sen
    // "refunds" nobody will ever make, and the real ones stop standing out.
    // Set so the live data splits where it was agreed to: the RM 5.00 case is a
    // refund, the RM 2.00 / RM 0.20 ones are noise.
    // The bank account and the done tick are per invoice, not per month: the
    // same overpayment shown in two reports is still one refund.
    const PB_REFUND_MIN = 2;
    let pbRefunds = null;          // invoice number -> saved refund; null = not fetched
    let pbRefundsLoading = false;

    function loadPbRefunds(onLoaded) {
        if (pbRefundsLoading) return;
        pbRefundsLoading = true;
        fetch("/api/pb-refunds")
            .then(r => r.json())
            .then(d => { pbRefunds = (d && d.refunds) || {}; })
            .catch(() => { pbRefunds = {}; })
            .finally(() => { pbRefundsLoading = false; if (onLoaded) onLoaded(); });
    }

    function pbOverpayment(headers, row) {
        const ci = headers.findIndex(h => String(h).toLowerCase().trim() === "collected payment");
        const si = headers.findIndex(h => String(h).toLowerCase().trim() === "sales price");
        if (ci === -1 || si === -1) return 0;
        return parseMoneyValue(row[ci]) - parseMoneyValue(row[si]);
    }

    function pbRefundCellHtml(headers, row) {
        const over = pbOverpayment(headers, row);
        if (!(over > PB_REFUND_MIN)) return "-";
        const invIdx = headers.findIndex(h => String(h).toLowerCase().includes("invoice number"));
        const inv = invIdx === -1 ? "" : String(row[invIdx] || "").trim();
        const saved = (pbRefunds && pbRefunds[inv]) || {};
        const bank = String(saved.bank_account || "");
        const done = !!saved.refund_done;
        const stamp = done && saved.done_at
            ? `— ${String(saved.done_at).slice(0, 10)}, ${saved.done_by || ""}`
            : "";
        // The amount is written by the report, never typed: it has to keep
        // agreeing with the two columns it is the difference of.
        return `<div class="pb-refund" data-invoice="${escapeHtml(inv)}" style="display:flex; flex-direction:column; gap:4px; white-space:normal;">
            <div>To refund <b>${formatRM(over)}</b><span class="pb-refund-bank-hint" style="color:#64748b;"></span> to <span class="pb-refund-bank" contenteditable="true"
                  title="Click to enter the account this is refunded to"
                  style="border-bottom:1px dashed #94a3b8; padding:0 2px; cursor:text; ${bank ? "" : "color:#94a3b8; font-style:italic;"}"
                  >${escapeHtml(bank || "[insert Bank Account Number]")}</span></div>
            <label style="display:inline-flex; align-items:center; gap:6px; font-size:12px; color:#475569; cursor:pointer;">
              <input type="checkbox" class="pb-refund-done"${done ? " checked" : ""}> Refund done
              <span class="pb-refund-stamp" style="color:#64748b;">${escapeHtml(stamp)}</span>
            </label>
        </div>`;
    }

    // The Collected Payment cell is a sum. Clicking it opens what it is a sum
    // of, slips included -- which is also the only place a refund's bank and
    // account holder are recorded, since no column in the database holds them.
    function pbPaymentsLinkHtml(headers, row) {
        const ci = headers.findIndex(h => String(h).toLowerCase().trim() === "collected payment");
        const invIdx = headers.findIndex(h => String(h).toLowerCase().includes("invoice number"));
        const custIdx = headers.findIndex(h => String(h).toLowerCase().includes("customer"));
        const val = ci === -1 ? "-" : String(row[ci] ?? "-");
        const inv = invIdx === -1 ? "" : String(row[invIdx] || "").trim();
        if (!inv) return escapeHtml(val);
        const cust = custIdx === -1 ? "" : String(row[custIdx] || "").trim();
        // Reads as an ordinary amount -- no link colour, no underline. The
        // pointer cursor and the tooltip are the whole affordance.
        return `<span class="pb-pay-link" data-invoice="${escapeHtml(inv)}" data-customer="${escapeHtml(cust)}"
            title="Click to see the payments and slips behind this figure"
            style="cursor:pointer; color:inherit;">${escapeHtml(val)}</span>`;
    }

    function paymentSlipsHtml(d) {
        const rows = (d && d.payments) || [];
        if (!rows.length) return `<p style="color:#64748b;">No payments recorded against this invoice.</p>`;
        const items = rows.map(p => {
            const ref = String(p.remark || "").replace(/^\[Ref:\s*/i, "").replace(/\]$/, "").trim();
            const slips = (p.slips || []).map(u =>
                `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" title="Open the full slip">
                   <img src="${escapeHtml(u)}" loading="lazy" alt="Payment slip"
                        style="max-width:200px; max-height:160px; border:1px solid var(--border-color); border-radius:6px; display:block;">
                 </a>`).join("")
                || `<span style="color:#94a3b8; font-size:12px;">no slip attached</span>`;
            return `<div style="display:flex; gap:16px; padding:12px 0; border-bottom:1px solid var(--border-color); align-items:flex-start;">
                <div style="flex:1; min-width:0;">
                  <div style="font-weight:700; font-size:15px;">${formatRM(p.amount)}</div>
                  <div style="color:#475569; font-size:13px;">${escapeHtml(p.payment_date || "-")}</div>
                  <div style="color:#475569; font-size:13px;">${escapeHtml(p.payment_method || "-")}${p.issuer_bank ? " · " + escapeHtml(p.issuer_bank) : ""}</div>
                  ${ref && ref.toUpperCase() !== "N/A" ? `<div style="color:#64748b; font-size:12px;">Ref ${escapeHtml(ref)}</div>` : ""}
                </div>
                <div>${slips}</div>
            </div>`;
        }).join("");
        const agentLine = d && d.sales_agent
            ? `<div style="margin-bottom:6px; color:#475569;"><b>Sales agent:</b> ${escapeHtml(d.sales_agent)} <span style="color:#94a3b8;">(from invoice)</span></div>`
            : "";
        return `${agentLine}<div style="margin-bottom:10px; color:#475569;">
                  <b>${rows.length}</b> payment${rows.length === 1 ? "" : "s"} · total <b>${formatRM(d.total || 0)}</b>
                  <div style="font-size:12px; color:#64748b; margin-top:4px;">
                    A cash bank-in slip shows the account paid <em>into</em>; a cheque or transfer slip
                    shows who paid. Confirm any account with the payer before refunding.
                  </div>
                </div>${items}`;
    }

    function openPaymentSlipsModal(invoiceNumber, customerName) {
        const modal = document.getElementById("paymentSlipsModal");
        const body = document.getElementById("paymentSlipsBody");
        const titleEl = document.getElementById("paymentSlipsTitle");
        if (!modal || !body) return;
        if (titleEl) {
            titleEl.textContent = customerName
                ? `Payments — ${customerName} (Invoice ${invoiceNumber})`
                : `Payments — Invoice ${invoiceNumber}`;
        }
        body.innerHTML = `<p style="color:#64748b;">Loading payments…</p>`;
        modal.classList.remove("hidden");
        fetch(`/api/invoice-payments?invoice_number=${encodeURIComponent(invoiceNumber)}`)
            .then(r => r.json())
            .then(d => { body.innerHTML = paymentSlipsHtml(d); })
            .catch(() => {
                body.innerHTML = `<p style="color:#b91c1c;">Could not load the payments for this invoice.</p>`;
            });
    }

    function wirePbPaymentLinks(root) {
        root.querySelectorAll(".pb-pay-link").forEach(el => {
            el.addEventListener("click", (e) => {
                e.stopPropagation();
                openPaymentSlipsModal(el.getAttribute("data-invoice"),
                                      el.getAttribute("data-customer"));
            });
        });
    }

    // Which bank the money came from, for the refund remark. Free text typed by
    // whoever keyed the payment ("MAYBANK", "MAYBAK", "Ocbc "), so it is offered
    // as a hint and never as the account itself -- and an invoice paid from two
    // banks says so rather than picking one.
    function fillPbRefundBankHints(root) {
        root.querySelectorAll(".pb-refund").forEach(box => {
            const inv = box.getAttribute("data-invoice");
            const hintEl = box.querySelector(".pb-refund-bank-hint");
            if (!inv || !hintEl) return;
            fetch(`/api/invoice-payments?invoice_number=${encodeURIComponent(inv)}`)
                .then(r => r.json())
                .then(d => {
                    const banks = [...new Set((d.payments || [])
                        .map(p => String(p.issuer_bank || "").trim())
                        .filter(Boolean)
                        .map(b => b.toUpperCase()))];
                    hintEl.textContent = banks.length ? ` (paid from ${banks.join(" / ")})` : "";
                })
                .catch(() => {});
        });
    }

    function wirePbRefundCells(root) {
        root.querySelectorAll(".pb-refund").forEach(box => {
            const inv = box.getAttribute("data-invoice");
            const bankEl = box.querySelector(".pb-refund-bank");
            const doneEl = box.querySelector(".pb-refund-done");
            const stampEl = box.querySelector(".pb-refund-stamp");
            const placeholder = "[insert Bank Account Number]";
            const bankValue = () => {
                const t = bankEl ? bankEl.textContent.trim() : "";
                return t === placeholder ? "" : t;
            };
            const save = () => {
                const body = {
                    invoice_number: inv,
                    bank_account: bankValue(),
                    refund_done: doneEl ? doneEl.checked : false
                };
                fetch("/api/pb-refunds", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                })
                    .then(r => r.json())
                    .then(d => {
                        if (!d || !d.refund) return;
                        pbRefunds = pbRefunds || {};
                        pbRefunds[inv] = d.refund;
                        // Updated in place rather than by redrawing the table:
                        // a redraw here would throw away the row the user is
                        // still working in.
                        if (stampEl) {
                            stampEl.textContent = d.refund.refund_done && d.refund.done_at
                                ? `— ${String(d.refund.done_at).slice(0, 10)}, ${d.refund.done_by || ""}`
                                : "";
                        }
                    })
                    .catch(() => {});
            };
            if (bankEl) {
                bankEl.addEventListener("focus", () => {
                    if (bankEl.textContent.trim() === placeholder) {
                        bankEl.textContent = "";
                        bankEl.style.color = "";
                        bankEl.style.fontStyle = "";
                    }
                });
                bankEl.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") { e.preventDefault(); bankEl.blur(); }
                });
                bankEl.addEventListener("blur", () => {
                    if (!bankEl.textContent.trim()) {
                        bankEl.textContent = placeholder;
                        bankEl.style.color = "#94a3b8";
                        bankEl.style.fontStyle = "italic";
                    }
                    save();
                });
            }
            if (doneEl) doneEl.addEventListener("change", save);
        });
    }

    // -------------------------------------------------------------
    // Render Custom Outsource Production Bonus Layout
    // -------------------------------------------------------------
    function renderProductionBonus(bonusData) {
        if (!bonusData) {
            noDataView.classList.remove("hidden");
            rowCount.textContent = "0 rows";
            totalAgents.textContent = "0";
            totalCustomers.textContent = "0";
            renderSectionTotalCards();
            return;
        }

        // Apply filters to row_details first, then extract matching agents
        const detailHeaders = bonusData.headers_detail || [];
        const detailRows = bonusData.rows_detail || [];
        const agentIdx = detailHeaders.findIndex(h => h.toLowerCase().includes("agent"));
        const customerIdx = detailHeaders.findIndex(h => h.toLowerCase().includes("customer"));

        const userObj = USER_ROLES[state.currentUser];

        const matchingDetailRows = detailRows.filter(row => {
            const agentVal = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]) : "";
            const customerVal = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]) : "";
            if (userObj && userObj.filterAgentName !== null) {
                if (agentVal.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) {
                    return false;
                }
            }
            return matchesSearch(agentVal, customerVal);
        });

        const matchingAgents = new Set(matchingDetailRows.map(row => agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim().toLowerCase() : ""));

        const oumMembersMap = bonusData.oum_members || {};
        const oumMemberSet = (oumKey) => {
            const k = String(oumKey || "").trim().toLowerCase();
            const list = oumMembersMap[k];
            if (Array.isArray(list) && list.length) {
                return new Set(list.map(x => String(x || "").trim().toLowerCase()).filter(Boolean));
            }
            // Fallback when serving a cached payload built before oum_members existed:
            // match the OUM key itself and each "/"-separated alias.
            const set = new Set([k]);
            k.split("/").forEach(p => { const s = p.trim(); if (s) set.add(s); });
            return set;
        };

        const searchQuery = state.filters.search;
        const matchesAgentSearch = (agentVal) => {
            if (!searchQuery) return true;
            if (matchesSearch(agentVal, "") || matchingAgents.has(agentVal)) return true;
            const members = oumMemberSet(agentVal);
            for (const m of members) {
                if (matchingAgents.has(m)) return true;
            }
            return false;
        };

        // Filter summary tables by matching agents
        const oumRows = (bonusData.rows_oum || []).filter(row => {
            const agentVal = row[0] ? String(row[0]).trim().toLowerCase() : "";
            if (userObj && userObj.filterAgentName !== null) {
                if (agentVal !== userObj.filterAgentName.toLowerCase().trim()) return false;
            }
            return matchesAgentSearch(agentVal);
        });

        const ogmRows = (bonusData.rows_ogm || []).filter(row => {
            const agentVal = row[0] ? String(row[0]).trim().toLowerCase() : "";
            if (userObj && userObj.filterAgentName !== null) {
                if (agentVal !== userObj.filterAgentName.toLowerCase().trim()) return false;
            }
            return matchesAgentSearch(agentVal);
        });

        // Compute dynamic KPI metrics for production bonus
        const visibleAgents = new Set();
        const visibleCustomers = new Set();

        oumRows.forEach(row => {
            const agName = row[0] ? String(row[0]).trim() : "";
            if (agName && !agName.toLowerCase().includes("total") && !agName.toLowerCase().includes("summary")) {
                visibleAgents.add(agName);
            }
        });

        ogmRows.forEach(row => {
            const agName = row[0] ? String(row[0]).trim() : "";
            if (agName && !agName.toLowerCase().includes("total") && !agName.toLowerCase().includes("summary")) {
                visibleAgents.add(agName);
            }
        });

        matchingDetailRows.forEach(row => {
            const agName = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim() : "";
            const custName = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
            if (agName && !agName.toLowerCase().includes("total") && !agName.toLowerCase().includes("summary")) {
                visibleAgents.add(agName);
            }
            if (custName && !custName.toLowerCase().includes("total") && !custName.toLowerCase().includes("summary")) {
                visibleCustomers.add(custName);
            }
        });

        totalAgents.textContent = visibleAgents.size;
        totalCustomers.textContent = visibleCustomers.size;
        renderSectionTotalCards();

        // ── Inline Agent Summary sub-table (Basic & NFP Details only) ──────────
        if (state.activeSection === "basic_nfp") {
            const agentSummarySection = state.rawData.sections.agent_summary;
            if (agentSummarySection && agentSummarySection.rows && agentSummarySection.rows.length > 0) {
                renderAgentSummaryInline(agentSummarySection, true, visibleAgents);
            }
        }

        const oumKeys = oumRows
            .map(row => (row[0] ? String(row[0]).trim().toLowerCase() : ""))
            .filter(k => k && !k.includes("total") && !k.includes("summary") && !k.includes("grand"));
        const picked = String(state.selectedPbAgent || "").toLowerCase().trim();
        let shownKey = picked && oumKeys.includes(picked) ? picked : "";
        if (!shownKey && oumKeys.length === 1) shownKey = oumKeys[0];

        const selectedDetailRows = shownKey
            ? matchingDetailRows.filter(row => {
                const ag = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim().toLowerCase() : "";
                if (!ag) return false;
                const members = oumMemberSet(shownKey);
                if (members.has(ag)) return true;
                const resolved = resolveAgentName(ag).trim().toLowerCase();
                return members.has(resolved);
            })
            : [];

        let totalDisplayedRows = oumRows.length + ogmRows.length + selectedDetailRows.length;
        rowCount.textContent = shownKey
            ? `${totalDisplayedRows} total rows`
            : `${oumRows.length + ogmRows.length} rows`;

        if (oumRows.length + ogmRows.length + matchingDetailRows.length === 0) {
            noDataView.classList.remove("hidden");
            return;
        } else {
            noDataView.classList.add("hidden");
        }

        const hint = document.getElementById("tableHeaderHint");
        if (hint && oumKeys.length) {
            hint.textContent = "Click an agent in Production Bonus Summary below to see their customers.";
            hint.style.display = "";
        }

        // Build wrapper
        const wrapper = document.createElement("div");
        wrapper.className = "dynamic-bonus-table-wrapper";
        wrapper.style.display = "flex";
        wrapper.style.flexDirection = "column";
        wrapper.style.gap = "28px";
        wrapper.style.padding = "24px";

        // Table 1: OUM Production Bonus Summary
        if (oumRows.length > 0) {
            wrapper.appendChild(createBonusSubTable(
                "Production Bonus Summary",
                bonusData.headers_oum,
                oumRows,
                new Set(),
                {
                    selectable: true,
                    shownKey,
                    paidStage: "production_bonus",
                    paidAfterHeader: "production bonus",
                    paidTitle: "Click to mark the agent's Production Bonus Paid; click again for Unpaid.",
                    onSelect: (clickedKey) => {
                        const opening = clickedKey !== shownKey;
                        state.selectedPbAgent = opening ? clickedKey : "";
                        renderActiveSection();
                        if (opening) {
                            const target = tableContainer.querySelector(".pb-customer-detail-section");
                            if (target && target.scrollIntoView) {
                                target.scrollIntoView({ behavior: "smooth", block: "start" });
                            }
                        }
                    }
                }
            ));
        }

        // Table 2: OGM Production Bonus Summary
        if (ogmRows.length > 0) {
            wrapper.appendChild(createBonusSubTable("OGM Production Bonus Summary", bonusData.headers_ogm, ogmRows));
        }

        // Table 3: Team Sales Details for the clicked OUM, with a Remarks column
        // for the invoices that collected more than they were worth.
        if (shownKey) {
            const shownRow = oumRows.find(r => (r[0] ? String(r[0]).trim().toLowerCase() : "") === shownKey);
            const shownName = shownRow ? String(shownRow[0]).trim() : shownKey;
            const detailTitle = `Production Bonus Summary by customer — ${resolveAgentName(shownName)}`;
            if (selectedDetailRows.length > 0) {
                if (pbRefunds === null) loadPbRefunds(() => renderActiveSection());
                const detailHeadersWithRemarks = detailHeaders.concat(["Remarks"]);
                const collectedIdx = detailHeaders.findIndex(
                    h => String(h).toLowerCase().trim() === "collected payment");
                const detailRowsWithRemarks = selectedDetailRows.map(r => {
                    const out = r.slice();
                    if (collectedIdx !== -1) out[collectedIdx] = pbPaymentsLinkHtml(detailHeaders, r);
                    return out.concat([pbRefundCellHtml(detailHeaders, r)]);
                });
                const detailTable = createBonusSubTable(
                    detailTitle, detailHeadersWithRemarks, detailRowsWithRemarks);
                detailTable.classList.add("pb-customer-detail-section");
                wirePbRefundCells(detailTable);
                wirePbPaymentLinks(detailTable);
                fillPbRefundBankHints(detailTable);
                wrapper.appendChild(detailTable);
            } else {
                const emptySub = document.createElement("div");
                emptySub.className = "bonus-sub-section pb-customer-detail-section";
                emptySub.style.display = "flex";
                emptySub.style.flexDirection = "column";
                emptySub.style.gap = "8px";
                const eh4 = document.createElement("h4");
                eh4.textContent = detailTitle;
                eh4.style.fontFamily = "'Outfit', sans-serif";
                eh4.style.fontSize = "19px";
                eh4.style.fontWeight = "700";
                eh4.style.color = "#1e293b";
                emptySub.appendChild(eh4);
                const p = document.createElement("p");
                p.textContent = "No customer records found for this agent.";
                p.style.cssText = "color:var(--text-muted);font-size:13px;margin:0;";
                emptySub.appendChild(p);
                wrapper.appendChild(emptySub);
            }
        }

        tableContainer.appendChild(wrapper);
    }

    // Which team's agent breakdown is open on the Monthly Contest tab, or null
    // when none is. Table 3 is hidden until a team name in table 1 is clicked.
    let contestSelectedTeam = null;
    let boxOfficeSelectedAgent = "";
    let starPerformanceSelectedAgent = "";
    let boxOfficeShowMoreAgents = false;

    // Table 1 names a team "Brazil Team" while table 3 says just "Brazil", so
    // the two are only comparable once the suffix is dropped.
    function contestTeamKey(val) {
        return String(val || "").trim().toLowerCase().replace(/\s+team$/, "");
    }

    // Box Office months show the month's EP rankings by agent and by customer.
    // Cases and EP come from the Sales Report, worked out on the server.
    // "All Award Types" on a Box Office month (user, 4 Dec 2026): one row per
    // agent with the month's Star Performance Reward, Box Office Top 5 prize
    // and Trilogy Grand Prize (to date), and their sum.
    function renderBoxOfficeSummary(contestData, userObj, money) {
        const col = (headers, re) => (headers || []).findIndex(h => re.test(String(h)));
        const byAgent = new Map();
        const touch = (name, type) => {
            const agent = String(name || "").trim();
            if (!agent) return null;
            const key = agent.toLowerCase();
            if (!byAgent.has(key)) byAgent.set(key, { agent, type: type || "", star: 0, box: 0, tri: 0 });
            const item = byAgent.get(key);
            if (!item.type && type) item.type = type;
            return item;
        };
        const sH = contestData.star_headers || [];
        const sA = col(sH, /^agent$/i), sT = col(sH, /^agent type$/i), sR = col(sH, /^reward/i);
        (contestData.star_rows || []).forEach(r => {
            const it = touch(r[sA], r[sT]);
            if (it) it.star += Number(r[sR]) || 0;
        });
        const bH = contestData.headers || [];
        const bA = col(bH, /^agent name$/i), bT = col(bH, /^agent type$/i), bP = col(bH, /^prize/i);
        (contestData.rows || []).forEach(r => {
            const it = touch(r[bA], r[bT]);
            if (it) it.box += Number(r[bP]) || 0;
        });
        const tH = contestData.trilogy_headers || [];
        const tA = col(tH, /^agent$/i), tT = col(tH, /^agent type$/i), tP = col(tH, /^trilogy grand prize/i);
        (contestData.trilogy_rows || []).forEach(r => {
            const it = touch(r[tA], r[tT]);
            if (it) it.tri += Number(r[tP]) || 0;
        });
        let people = [...byAgent.values()].filter(p => {
            if (userObj && userObj.filterAgentName !== null
                && p.agent.toLowerCase() !== userObj.filterAgentName.toLowerCase().trim()) return false;
            return matchesSearch(p.agent, "");
        });
        people.forEach(p => { p.total = p.star + p.box + p.tri; });
        people = people.filter(p => p.total > 0);
        // A to Z by agent name (user, 4 Dec 2026).
        people.sort((a, b) => resolveAgentName(a.agent).localeCompare(
            resolveAgentName(b.agent), undefined, { sensitivity: "base" }));

        totalAgents.textContent = people.length;
        const sC = col(sH, /^cases$/i);
        totalCustomers.textContent = Number((contestData.star_rows || [])
            .filter(r => people.some(p => p.agent.toLowerCase() === String(r[sA] || "").trim().toLowerCase()))
            .reduce((n, r) => n + (Number(r[sC]) || 0), 0).toFixed(2))
            .toLocaleString("en-MY", { maximumFractionDigits: 2 });
        renderSectionTotalCards();
        rowCount.textContent = "";
        rowCount.style.display = "none";
        if (!people.length) {
            noDataView.classList.remove("hidden");
            return;
        }
        noDataView.classList.add("hidden");

        const amt = v => (Number(v) > 0 ? money(v) : "-");
        const headers = ["Agent", "Agent Type", "Star Performance Reward (RM)",
            "Box Office Top 5 (RM)", "Trilogy Grand Prize (RM)", "Total Monthly Contest (RM)"];
        const shown = people.map(p => [p.agent, p.type, amt(p.star), amt(p.box), amt(p.tri), amt(p.total)]);
        const sum = k => people.reduce((t, p) => t + p[k], 0);
        shown.push(["Total", "", amt(sum("star")), amt(sum("box")), amt(sum("tri")), amt(sum("total"))]);

        const wrapper = document.createElement("div");
        wrapper.className = "dynamic-bonus-table-wrapper";
        wrapper.style.cssText = "display:flex;flex-direction:column;gap:28px;padding:24px;";
        // Paid column after Total Monthly Contest (user, 4 Dec 2026): Unpaid,
        // Paid, Paid in Advance, Clawback, Clawback Collected, per agent.
        const table = createBonusSubTable("Monthly Contest", headers, shown, new Set(), {
            paidStage: "monthly_contest_total",
            paidAfterHeader: "total monthly contest",
        });
        const tableEl = table.querySelector("table");
        if (tableEl) {
            headers.forEach((_, idx) => {
                if (idx < 2) return;
                const th = tableEl.querySelector(`thead th:nth-child(${idx + 1})`);
                if (th) th.style.textAlign = "center";
                tableEl.querySelectorAll("tbody tr").forEach(tr => {
                    const td = tr.children[idx];
                    if (td) td.style.textAlign = "center";
                });
            });
            const last = tableEl.querySelector("tbody tr:last-child");
            if (last) last.style.fontWeight = "700";
        }
        wrapper.appendChild(table);
        tableContainer.appendChild(wrapper);
    }

    function renderBoxOfficeContest(contestData) {
        // Rank sits just before the prize amount on screen; the server keeps
        // its own column order for the exports.
        const rawHeaders = contestData.headers || [];
        const colOrder = rawHeaders.map((_, i) => i);
        const rawRankIdx = rawHeaders.findIndex(h => /^rank$/i.test(h));
        const rawPrizeIdx = rawHeaders.findIndex(h => /^prize/i.test(h));
        if (rawRankIdx !== -1 && rawPrizeIdx !== -1 && rawRankIdx > rawPrizeIdx) {
            colOrder.splice(rawRankIdx, 1);
            colOrder.splice(rawPrizeIdx, 0, rawRankIdx);
        }
        const reorder = arr => colOrder.map(i => arr[i]);
        const headers = reorder(rawHeaders).map(h => h === "Prize (RM)" ? "Prize Amount (RM)" : h);
        const rankIdx = headers.findIndex(h => /^rank$/i.test(h));
        const agentIdx = headers.findIndex(h => /agent name/i.test(h));
        const casesIdx = headers.findIndex(h => /^cases$/i.test(h));
        const epIdx = headers.findIndex(h => /^ep point$/i.test(h));
        const prizeIdx = headers.findIndex(h => /^prize/i.test(h));
        const userObj = USER_ROLES[state.currentUser];
        const money = v => Number(v || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const awardType = state.filters.boxOfficeAwardType || "all";
        // "All Award Types" (the default) is one summary row per agent, not
        // the three award tables stacked (user, 4 Dec 2026).
        const showSummary = awardType === "all";
        const showBoxOffice = awardType === "box_office_top_5";
        const showStarPerformance = awardType === "star_performance_reward";

        const rows = showBoxOffice ? (contestData.rows || []).map(reorder).filter(row => {
            const agentVal = String(row[agentIdx] || "").trim();
            if (userObj && userObj.filterAgentName !== null
                && agentVal.toLowerCase() !== userObj.filterAgentName.toLowerCase().trim()) {
                return false;
            }
            return matchesSearch(agentVal, "");
        }) : [];
        const starHeaders = contestData.star_headers || [];
        const starAgentIdx = starHeaders.findIndex(h => /^agent$/i.test(h));
        const starCasesIdx = starHeaders.findIndex(h => /^cases$/i.test(h));
        const starRows = showStarPerformance ? (contestData.star_rows || []).filter(row => {
            const agentVal = String(row[starAgentIdx] || "").trim();
            if (userObj && userObj.filterAgentName !== null
                && agentVal.toLowerCase() !== userObj.filterAgentName.toLowerCase().trim()) {
                return false;
            }
            return matchesSearch(agentVal, "");
        }) : [];
        const showTrilogy = awardType === "trilogy_grand_prize";
        const trilogyHeaders = contestData.trilogy_headers || [];
        const trilogyRows = showTrilogy ? (contestData.trilogy_rows || []).filter(row => {
            const agentVal = String(row[0] || "").trim();
            if (userObj && userObj.filterAgentName !== null
                && agentVal.toLowerCase() !== userObj.filterAgentName.toLowerCase().trim()) {
                return false;
            }
            return matchesSearch(agentVal, "");
        }) : [];
        const selectedStarAgent = starRows.find(row =>
            String(row[starAgentIdx] || "").trim().toLowerCase() === starPerformanceSelectedAgent
        );
        if (!selectedStarAgent) starPerformanceSelectedAgent = "";
        const rankValue = row => {
            const rank = String(row[rankIdx] || "").trim();
            if (/champion/i.test(rank)) return 1;
            const match = rank.match(/\d+/);
            return match ? Number(match[0]) : Number.POSITIVE_INFINITY;
        };
        rows.sort((a, b) => rankValue(a) - rankValue(b));
        const visibleRows = boxOfficeShowMoreAgents ? rows : rows.slice(0, 5);

        if (showSummary) {
            renderBoxOfficeSummary(contestData, userObj, money);
            return;
        }

        totalAgents.textContent = new Set([
            ...rows.map(row => String(row[agentIdx] || "").trim().toLowerCase()),
            ...starRows.map(row => String(row[starAgentIdx] || "").trim().toLowerCase()),
            ...trilogyRows.map(row => String(row[0] || "").trim().toLowerCase()),
        ].filter(Boolean)).size;
        const trilogyTotalIdx = trilogyHeaders.findIndex(h => /^total cases$/i.test(h));
        const sumCases = (list, idx) => Number(
            list.reduce((n, r) => n + (Number(r[idx]) || 0), 0).toFixed(2)
        ).toLocaleString("en-MY", { maximumFractionDigits: 2 });
        totalCustomers.textContent = showBoxOffice
            ? rows.reduce((n, r) => n + (Number(r[casesIdx]) || 0), 0)
            : showStarPerformance
                ? starRows.reduce((n, r) => n + (Number(r[starCasesIdx]) || 0), 0)
                : sumCases(trilogyRows, trilogyTotalIdx);
        renderSectionTotalCards();

        const shown = visibleRows.map(row => row.map((v, i) => {
            if (i === epIdx) return money(v);
            if (i === prizeIdx) {
                if (!(Number(v) > 0)) return "-";
                return money(v);
            }
            return v;
        }));

        const customerHeaders = contestData.customer_headers || [];
        const customerNameIdx = customerHeaders.findIndex(h => /customer name/i.test(h));
        const customerEpIdx = customerHeaders.findIndex(h => /^ep point$/i.test(h));
        const selectedAgent = visibleRows.find(row =>
            String(row[agentIdx] || "").trim().toLowerCase() === boxOfficeSelectedAgent
        );
        if (!selectedAgent) boxOfficeSelectedAgent = "";
        const selectedAgentKey = selectedAgent
            ? String(selectedAgent[agentIdx] || "").trim().toLowerCase()
            : "";
        const customerRows = selectedAgent
            ? ((contestData.customer_rows_by_agent || {})[selectedAgentKey] || []).filter(row =>
                matchesSearch(String(row[customerNameIdx] || ""), "")
            ).map(row => row.map((v, i) => i === customerEpIdx ? money(v) : v))
            : [];

        rowCount.textContent = "";
        rowCount.style.display = "none";
        if (rows.length === 0 && starRows.length === 0 && trilogyRows.length === 0) {
            noDataView.classList.remove("hidden");
            return;
        }
        noDataView.classList.add("hidden");

        const wrapper = document.createElement("div");
        wrapper.className = "dynamic-bonus-table-wrapper";
        wrapper.style.display = "flex";
        wrapper.style.flexDirection = "column";
        wrapper.style.gap = "28px";
        wrapper.style.padding = "24px";
        if (showBoxOffice && rows.length > 0) {
        const hint = document.createElement("div");
        hint.style.cssText = "font-size:13px;color:var(--text-muted);";
        hint.textContent = "Click an agent name to see that agent's top customers.";
        wrapper.appendChild(hint);
        const agentTable = createBonusSubTable("Box Office Top 5 by Agent", headers, shown, new Set(), {
            selectable: true,
            shownKey: boxOfficeSelectedAgent,
            onSelect: (clickedKey) => {
                boxOfficeSelectedAgent = clickedKey === boxOfficeSelectedAgent ? "" : clickedKey;
                renderActiveSection();
            },
            paidStage: "box_office_agent",
            paidAfterHeader: "prize amount",
            paidColumnWidth: "",
        });
        const agentTableEl = agentTable.querySelector("table");
        if (agentTableEl && prizeIdx !== -1) {
            const prizeHeader = agentTableEl.querySelector(`thead th:nth-child(${prizeIdx + 1})`);
            if (prizeHeader) prizeHeader.style.textAlign = "center";
        }
        if (agentTableEl && epIdx !== -1) {
            const epHeader = agentTableEl.querySelector(`thead th:nth-child(${epIdx + 1})`);
            if (epHeader) epHeader.style.textAlign = "center";
            agentTableEl.querySelectorAll("tbody tr").forEach(tr => {
                const epCell = tr.children[epIdx];
                if (epCell) epCell.style.textAlign = "center";
            });
        }
        if (agentTableEl && rankIdx !== -1) {
            const rankHeader = agentTableEl.querySelector(`thead th:nth-child(${rankIdx + 1})`);
            if (rankHeader) rankHeader.style.textAlign = "center";
            agentTableEl.querySelectorAll("tbody tr").forEach(tr => {
                const rankCell = tr.children[rankIdx];
                if (rankCell) rankCell.style.textAlign = "center";
            });
        }
        agentTable.querySelectorAll("tbody tr").forEach((tr, rowIdx) => {
            const prizeCell = tr.children[prizeIdx];
            if (!prizeCell) return;
            prizeCell.style.textAlign = "left";
            prizeCell.style.fontVariantNumeric = "tabular-nums";
            const prizeContent = document.createElement("div");
            prizeContent.style.display = "grid";
            prizeContent.style.gridTemplateColumns = "88px max-content";
            prizeContent.style.columnGap = "8px";
            prizeContent.style.alignItems = "baseline";
            prizeContent.style.justifyContent = "center";
            const amount = document.createElement("span");
            amount.textContent = Number(visibleRows[rowIdx][prizeIdx]) > 0
                ? money(visibleRows[rowIdx][prizeIdx]) : "-";
            amount.style.display = "inline-block";
            amount.style.width = "88px";
            amount.style.textAlign = "center";
            amount.style.fontVariantNumeric = "tabular-nums";
            prizeContent.appendChild(amount);
            if (contestData.champion_extra) {
                const isChampion = /champion/i.test(String(visibleRows[rowIdx]?.[rankIdx] || ""));
                const poster = document.createElement("span");
                poster.textContent = `+ ${contestData.champion_extra}`;
                poster.style.whiteSpace = "nowrap";
                if (!isChampion) poster.style.visibility = "hidden";
                prizeContent.appendChild(poster);
            }
            prizeCell.replaceChildren(prizeContent);
        });
        wrapper.appendChild(agentTable);
        if (rows.length > 5) {
            const showMore = document.createElement("button");
            showMore.type = "button";
            showMore.className = "";
            showMore.style.cssText = [
                "align-self:flex-start",
                "margin-top:12px",
                "padding:0 16px",
                "background:transparent",
                "border:0",
                "outline:none",
                "box-shadow:none",
                "color:var(--accent-blue)",
                "font:inherit",
                "font-weight:600",
                "cursor:pointer",
            ].join(";");
            showMore.textContent = boxOfficeShowMoreAgents ? "Show less" : "Show more";
            showMore.addEventListener("click", () => {
                boxOfficeShowMoreAgents = !boxOfficeShowMoreAgents;
                renderActiveSection();
            });
            wrapper.appendChild(showMore);
        }
        if (selectedAgent) {
            const customerTable = createBonusSubTable(
                `Box Office Top 5 by Customer — ${resolveAgentName(selectedAgent[agentIdx])}`,
                customerHeaders,
                customerRows
            );
            const customerEpIdx = customerHeaders.findIndex(h => /^ep point$/i.test(h));
            const customerTableEl = customerTable.querySelector("table");
            if (customerTableEl && customerEpIdx !== -1) {
                const epHeader = customerTableEl.querySelector(`thead th:nth-child(${customerEpIdx + 1})`);
                if (epHeader) epHeader.style.textAlign = "center";
                customerTableEl.querySelectorAll("tbody tr").forEach(tr => {
                    const epCell = tr.children[customerEpIdx];
                    if (epCell) epCell.style.textAlign = "center";
                });
            }
            wrapper.appendChild(customerTable);
        }
        }
        if (showStarPerformance && starRows.length > 0) {
            const starEpIdx = starHeaders.findIndex(h => /^ep point$/i.test(h));
            const starRewardIdx = starHeaders.findIndex(h => /^reward/i.test(h));
            const selectedStarKey = selectedStarAgent
                ? String(selectedStarAgent[starAgentIdx] || "").trim().toLowerCase()
                : "";
            const starShown = starRows.map(row => row.map((v, i) => {
                if (i === starCasesIdx) {
                    return Number(v || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 });
                }
                if (i === starEpIdx || i === starRewardIdx) return money(v);
                return v;
            }));
            const starHint = document.createElement("div");
            starHint.style.cssText = "font-size:13px;color:var(--text-muted);";
            starHint.textContent = "Click an agent row to see their customers.";
            wrapper.appendChild(starHint);
            const starTable = createBonusSubTable("Star Performance Reward", starHeaders, starShown, new Set(), {
                selectable: true,
                shownKey: starPerformanceSelectedAgent,
                onSelect: (clickedKey) => {
                    starPerformanceSelectedAgent = clickedKey === starPerformanceSelectedAgent ? "" : clickedKey;
                    renderActiveSection();
                },
            });
            const starTableEl = starTable.querySelector("table");
            if (starTableEl && starEpIdx !== -1) {
                const epHeader = starTableEl.querySelector(`thead th:nth-child(${starEpIdx + 1})`);
                if (epHeader) epHeader.style.textAlign = "center";
                starTableEl.querySelectorAll("tbody tr").forEach(tr => {
                    const epCell = tr.children[starEpIdx];
                    if (epCell) epCell.style.textAlign = "center";
                });
            }
            // Cases / EP Point hover: how the agent's cases and EP are worked
            // out, case by case, like UP TO DATE EP POINT on the Sales Report
            // (user, 4 Dec 2026). Table rows follow starRows one for one.
            if (starTableEl) {
                starTableEl.querySelectorAll("tbody tr").forEach((tr, i) => {
                    const row = starRows[i];
                    if (!row) return;
                    const agent = String(row[starAgentIdx] || "").trim();
                    const lines = (contestData.star_lines_by_agent || {})[agent.toLowerCase()];
                    if (!lines || !lines.length) return;
                    const info = {
                        title: `${resolveAgentName(agent)} — ${Number(row[starCasesIdx] || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 })} cases, EP ${money(row[starEpIdx])}`,
                        preformula: starCalcHtml(lines, row[starCasesIdx], contestData.star_levels || []),
                    };
                    [starCasesIdx, starEpIdx].forEach(idx => {
                        const td = tr.children[idx];
                        if (!td) return;
                        td.title = "";     // keep the row's click hint off this cell
                        td.style.cursor = "help";
                        td.addEventListener("mouseenter", (e) => {
                            showCommCalcTooltip(e, info);
                            placeWideTooltip(e);
                        });
                        td.addEventListener("mousemove", placeWideTooltip);
                        td.addEventListener("mouseleave", () => {
                            hideCommCalcTooltip({ type: "mouseleave" });
                            getOrCreateCommCalcTooltip().style.maxWidth = "";
                            getOrCreateCommCalcTooltip().style.width = "";
                        });
                    });
                });
            }
            wrapper.appendChild(starTable);
            if (selectedStarAgent) {
                const starCustomerHeaders = contestData.star_customer_headers || [];
                const customerEpIdx = starCustomerHeaders.findIndex(h => /^ep point$/i.test(h));
                const customerCasesIdx = starCustomerHeaders.findIndex(h => /^cases$/i.test(h));
                const customerRewardIdx = starCustomerHeaders.findIndex(h => /^reward/i.test(h));
                const customerRows = ((contestData.star_customer_rows_by_agent || {})[selectedStarKey] || [])
                    .map(row => row.map((v, i) => {
                        if (i === customerEpIdx || i === customerRewardIdx) return money(v);
                        if (i === customerCasesIdx) {
                            return Number(v || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 });
                        }
                        return v;
                    }));
                const customerTable = createBonusSubTable(
                    `Star Performance Reward by Customer — ${resolveAgentName(selectedStarAgent[starAgentIdx])}`,
                    starCustomerHeaders,
                    customerRows
                );
                const customerTableEl = customerTable.querySelector("table");
                if (customerTableEl) {
                    [customerEpIdx, customerCasesIdx].forEach(idx => {
                        if (idx < 0) return;
                        const header = customerTableEl.querySelector(`thead th:nth-child(${idx + 1})`);
                        if (header) header.style.textAlign = "center";
                        customerTableEl.querySelectorAll("tbody tr").forEach(tr => {
                            const cell = tr.children[idx];
                            if (cell) cell.style.textAlign = "center";
                        });
                    });
                }
                wrapper.appendChild(customerTable);
            }
        }
        if (showTrilogy && trilogyRows.length > 0) {
            // Oct-Dec cases to date. A star level is reached by its cases in
            // every month (Method 1) or by the combined total (Method 2).
            const moneyCols = trilogyHeaders
                .map((h, i) => (/\(RM\)$/i.test(h) ? i : -1)).filter(i => i !== -1);
            const caseCols = trilogyHeaders
                .map((h, i) => (/cases$/i.test(h) ? i : -1)).filter(i => i !== -1);
            const trilogyShown = trilogyRows.map(row => row.map((v, i) => {
                if (caseCols.includes(i)) {
                    return Number(v || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 });
                }
                if (moneyCols.includes(i)) return Number(v) > 0 ? money(v) : "-";
                return v;
            }));
            const trilogyTable = createBonusSubTable("Trilogy Grand Prize", trilogyHeaders, trilogyShown);
            const trilogyTableEl = trilogyTable.querySelector("table");
            if (trilogyTableEl) {
                trilogyHeaders.forEach((_, idx) => {
                    if (idx < 2) return;
                    const header = trilogyTableEl.querySelector(`thead th:nth-child(${idx + 1})`);
                    if (header) header.style.textAlign = "center";
                    trilogyTableEl.querySelectorAll("tbody tr").forEach(tr => {
                        const cell = tr.children[idx];
                        if (cell) cell.style.textAlign = "center";
                    });
                });
                // Trilogy Grand Prize (RM) hover: how the amount is made up.
                const tgpIdx = trilogyHeaders.findIndex(h => /^trilogy grand prize/i.test(h));
                const tMonths = contestData.trilogy_months || [];
                const tLevels = contestData.trilogy_levels || [];
                const tTotalIdx = trilogyHeaders.findIndex(h => /^total cases$/i.test(h));
                const tMonthly = contestData.trilogy_monthly_by_agent || {};
                const addHover = (td, info) => {
                    td.title = "";
                    td.style.cursor = "help";
                    td.addEventListener("mouseenter", (e) => {
                        showCommCalcTooltip(e, info);
                        placeWideTooltip(e);
                    });
                    td.addEventListener("mousemove", placeWideTooltip);
                    td.addEventListener("mouseleave", () => {
                        hideCommCalcTooltip({ type: "mouseleave" });
                        getOrCreateCommCalcTooltip().style.maxWidth = "";
                        getOrCreateCommCalcTooltip().style.width = "";
                    });
                };
                trilogyTableEl.querySelectorAll("tbody tr").forEach((tr, i) => {
                    const row = trilogyRows[i];
                    if (!row) return;
                    const agent = String(row[0] || "").trim();
                    const monthly = tMonthly[agent.toLowerCase()];
                    if (!monthly || monthly.length !== tMonths.length) return;
                    // Total Cases hover: the Oct / Nov / Dec cases (user, 4 Dec 2026).
                    const totalTd = tTotalIdx !== -1 ? tr.children[tTotalIdx] : null;
                    if (totalTd) {
                        addHover(totalTd, {
                            title: `${resolveAgentName(agent)} — Total Cases ${Number(row[tTotalIdx] || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 })}`,
                            preformula: trilogyCasesHtml(tMonths, monthly),
                        });
                    }
                    const tgpTd = tgpIdx !== -1 && tLevels.length ? tr.children[tgpIdx] : null;
                    if (tgpTd) {
                        addHover(tgpTd, {
                            title: `${resolveAgentName(agent)} — Trilogy Grand Prize RM ${money(row[tgpIdx])}`,
                            preformula: trilogyCalcHtml(tMonths, monthly, tLevels),
                        });
                    }
                });
            }
            wrapper.appendChild(trilogyTable);
        }
        tableContainer.appendChild(wrapper);
    }

    function renderMonthlyContest(contestData) {
        if (!contestData) {
            noDataView.classList.remove("hidden");
            rowCount.textContent = "0 rows";
            totalAgents.textContent = "0";
            totalCustomers.textContent = "0";
            renderSectionTotalCards();
            return;
        }

        if (contestData.kind === "box_office") {
            renderBoxOfficeContest(contestData);
            return;
        }

        const t3Headers = contestData.headers_t3 || [];
        const t3Rows = contestData.rows_t3 || [];
        const agentIdx = t3Headers.findIndex(h => h.toLowerCase().includes("agent"));
        const customerIdx = t3Headers.findIndex(h => h.toLowerCase().includes("customer"));

        const userObj = USER_ROLES[state.currentUser];

        // Table 1 is per team now and carries no agent column, so there are no
        // captain asterisks to harvest. Kept as an empty set because the shared
        // sub-table renderer still takes it.
        const captains = new Set();

        const matchingT3Rows = t3Rows.filter(row => {
            const agentVal = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).replace("*", "").trim() : "";
            const customerVal = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]) : "";
            if (userObj && userObj.filterAgentName !== null) {
                if (agentVal.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) {
                    return false;
                }
            }
            return matchesSearch(agentVal, customerVal);
        });

        const matchingAgents = new Set(matchingT3Rows.map(row => agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).replace("*", "").trim().toLowerCase() : ""));

        const searchQuery = state.filters.search;
        const matchesAgentSearch = (agentVal) => {
            if (!searchQuery) return true;
            const cleanAgent = agentVal.replace(" *", "").trim().toLowerCase();
            return matchesSearch(cleanAgent, "") || matchingAgents.has(cleanAgent);
        };

        // Table 1 is one row per team, so it is filtered by the teams the
        // visible agents belong to rather than by agent name. Team Name is the
        // first column; table 3 supplies each agent's team.
        const teamIdx = t3Headers.findIndex(h => h.toLowerCase().includes("team"));
        const visibleTeams = new Set(
            teamIdx === -1 ? [] : matchingT3Rows.map(row => contestTeamKey(row[teamIdx]))
        );
        const t1Restricted = !!(userObj && userObj.filterAgentName !== null) || !!state.filters.search;
        const t1Rows = (contestData.rows_t1 || []).filter(row => {
            if (!t1Restricted) return true;
            return visibleTeams.has(contestTeamKey(row[0]));
        });

        const visibleAgents = new Set();
        const visibleCustomers = new Set();

        matchingT3Rows.forEach(row => {
            const agName = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).replace("*", "").trim() : "";
            const custName = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
            if (agName && !agName.toLowerCase().includes("total")) visibleAgents.add(agName);
            if (custName && !custName.toLowerCase().includes("total")) visibleCustomers.add(custName);
        });

        totalAgents.textContent = visibleAgents.size;
        totalCustomers.textContent = visibleCustomers.size;
        renderSectionTotalCards();

        let totalDisplayedRows = t1Rows.length + matchingT3Rows.length;
        rowCount.textContent = `${totalDisplayedRows} total rows`;

        if (totalDisplayedRows === 0) {
            noDataView.classList.remove("hidden");
            return;
        } else {
            noDataView.classList.add("hidden");
        }

        const wrapper = document.createElement("div");
        wrapper.className = "dynamic-bonus-table-wrapper";
        wrapper.style.display = "flex";
        wrapper.style.flexDirection = "column";
        wrapper.style.gap = "28px";
        wrapper.style.padding = "24px";

        // The agent breakdown is a drill-down of table 1: it stays hidden until
        // a team name is clicked, then shows only that team's rows. Without a
        // team column to filter on there is nothing to drill into, so table 3
        // is shown whole as before.
        const t1Headers = contestData.headers_t1 || [];
        const drillDown = teamIdx !== -1 && t1Rows.length > 0;
        const t1TeamIdx = Math.max(0, t1Headers.findIndex(h => /team\s*name/i.test(h)));

        // A team picked before a month/filter change may no longer be listed.
        if (contestSelectedTeam && !t1Rows.some(r => contestTeamKey(r[t1TeamIdx]) === contestTeamKey(contestSelectedTeam))) {
            contestSelectedTeam = null;
        }

        const summaryHost = document.createElement("div");
        const teamCells = [];

        const renderContestSummary = () => {
            summaryHost.innerHTML = "";
            teamCells.forEach(({ cell, name }) => {
                const on = contestSelectedTeam !== null && contestTeamKey(name) === contestTeamKey(contestSelectedTeam);
                cell.style.textDecoration = on ? "underline" : "";
                cell.style.color = on ? "#2563eb" : "";
                cell.style.fontWeight = on ? "700" : "";
            });

            const rows = !drillDown
                ? matchingT3Rows
                : (contestSelectedTeam === null
                    ? []
                    : matchingT3Rows.filter(r => contestTeamKey(r[teamIdx]) === contestTeamKey(contestSelectedTeam)));

            rowCount.textContent = `${t1Rows.length + rows.length} total rows`;

            if (drillDown && contestSelectedTeam === null) return;

            if (rows.length === 0) {
                const empty = document.createElement("div");
                empty.style.fontSize = "16px";
                empty.style.color = "#64748b";
                empty.textContent = `No cases recorded for ${contestSelectedTeam} this month.`;
                summaryHost.appendChild(empty);
                return;
            }

            const title = drillDown
                ? `Summary of Cases and Awards by Agent — ${contestSelectedTeam}`
                : "Summary of Cases and Awards by Agent";
            const t3Table = createBonusSubTable(title, t3Headers, rows, captains);

            if (drillDown) {
                const clear = document.createElement("button");
                clear.type = "button";
                clear.className = "btn-secondary";
                clear.textContent = "✕ Hide breakdown";
                clear.style.alignSelf = "flex-start";
                clear.addEventListener("click", () => {
                    contestSelectedTeam = null;
                    renderContestSummary();
                });
                t3Table.appendChild(clear);
            }
            summaryHost.appendChild(t3Table);
        };

        if (t1Rows.length > 0) {
            const t1Table = createBonusSubTable("Team Championship and Team Achievement Bonus", t1Headers, t1Rows, captains);
            if (drillDown) {
                t1Table.querySelectorAll("tbody tr").forEach((tr, idx) => {
                    const name = String((t1Rows[idx] || [])[t1TeamIdx] || "").trim();
                    const cell = tr.children[t1TeamIdx];
                    if (!cell || !name || /total|grand|summary/i.test(name)) return;
                    cell.style.cursor = "pointer";
                    cell.title = `Show ${name}'s agent breakdown`;
                    cell.addEventListener("click", () => {
                        // Clicking the open team again closes the breakdown.
                        contestSelectedTeam = contestTeamKey(contestSelectedTeam) === contestTeamKey(name) ? null : name;
                        renderContestSummary();
                    });
                    teamCells.push({ cell, name });
                });
            }
            wrapper.appendChild(t1Table);
        }

        wrapper.appendChild(summaryHost);
        renderContestSummary();

        tableContainer.appendChild(wrapper);
    }

    function createBonusSubTable(title, headers, rows, captains = new Set(), options = {}) {
        const opts = options || {};
        const subWrapper = document.createElement("div");
        subWrapper.className = "bonus-sub-section";
        subWrapper.style.display = "flex";
        subWrapper.style.flexDirection = "column";
        subWrapper.style.gap = "12px";

        const h4 = document.createElement("h4");
        h4.textContent = title;
        h4.style.fontFamily = "'Outfit', sans-serif";
        h4.style.fontSize = "19px";
        h4.style.fontWeight = "700";
        h4.style.color = "#1e293b";
        subWrapper.appendChild(h4);

        // Team Championship is per team now, so only the rank badges need
        // explaining there; the captain highlight belongs with the table that
        // actually names agents.
        if (title.includes("Team Championship")) {
            const legend = document.createElement("div");
            legend.style.fontSize = "16px";
            legend.style.color = "#64748b";
            legend.style.marginBottom = "8px";
            legend.innerHTML = `<em>Gold, Silver, Bronze badges indicate Rank 1, 2, and 3 respectively. Click a team name to see that team's agent breakdown.</em>`;
            subWrapper.appendChild(legend);
        }

        if (title.includes("Summary of Cases and Awards")) {
            const legend = document.createElement("div");
            legend.style.fontSize = "16px";
            legend.style.color = "#64748b";
            legend.style.marginBottom = "8px";
            legend.style.display = "flex";
            legend.style.alignItems = "center";
            legend.style.gap = "8px";
            legend.innerHTML = `
                <span class="legend-dot" style="background-color: #FEF3C7; border: 1px solid #f59e0b; width: 14px; height: 14px; border-radius: 4px; display: inline-block;"></span>
                <span style="font-weight: 500; color: var(--text-main);">Team Captain (highlighted in gold)</span>
            `;
            subWrapper.appendChild(legend);
        }

        const table = document.createElement("table");
        table.className = "dashboard-table";

        // Head
        const paidStage = opts.paidStage || "";
        const paidAfterIdx = paidStage && opts.paidAfterHeader
            ? headers.findIndex(h => String(h || "").toLowerCase().trim().includes(opts.paidAfterHeader))
            : -1;
        if (paidStage) loadPayoutPaid(paidStage);

        const makePaidTh = () => {
            const thPaid = document.createElement("th");
            thPaid.textContent = "Paid";
            thPaid.style.textAlign = "center";
            if (!Object.prototype.hasOwnProperty.call(opts, "paidColumnWidth")) {
                thPaid.style.width = "145px";
            } else if (opts.paidColumnWidth) {
                thPaid.style.width = opts.paidColumnWidth;
            }
            thPaid.title = "Select payout status (Unpaid, Paid, Clawback, Clawback Collected).";
            return thPaid;
        };

        const thead = document.createElement("thead");
        const trHead = document.createElement("tr");
        headers.forEach((h, hi) => {
            const th = document.createElement("th");
            th.textContent = h;
            if (isNumericHeader(h)) th.classList.add("numeric");
            else if (isDateHeader(h)) th.classList.add("date");
            trHead.appendChild(th);
            if (paidStage && hi === paidAfterIdx) trHead.appendChild(makePaidTh());
        });
        if (paidStage && paidAfterIdx === -1) trHead.appendChild(makePaidTh());
        thead.appendChild(trHead);
        table.appendChild(thead);

        // Body
        const tbody = document.createElement("tbody");
        const agentIdx = headers.findIndex(h => h.toLowerCase().includes("agent"));
        const isOutsource = state.activeAgentType === "outsource";

        // Fast Start is won once per agent, not per case, so repeating it on
        // every one of an agent's case rows reads as several separate awards.
        // Merge it vertically instead. Only runs of ADJACENT rows are merged, so
        // an agent split across the table is never joined across other agents.
        let mergeColIdx = -1;
        let mergeSpans = null;
        if (title.includes("Summary of Cases and Awards")) {
            const fsIdx = headers.findIndex(h => h.toLowerCase().includes("fast start"));
            if (fsIdx !== -1 && agentIdx !== -1) {
                mergeColIdx = fsIdx;
                mergeSpans = new Array(rows.length).fill(0);
                const nameAt = (i) => String(rows[i][agentIdx] ?? "").replace("*", "").trim().toLowerCase();
                let i = 0;
                while (i < rows.length) {
                    let j = i + 1;
                    while (j < rows.length && nameAt(j) === nameAt(i)) j++;
                    mergeSpans[i] = j - i;   // 0 on the rows the first cell covers
                    i = j;
                }
            }
        }

        rows.forEach((row, rowIdx) => {
            const trRow = document.createElement("tr");
            const agentName = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim() : (row[0] ? String(row[0]).trim() : "");
            
            let rowClass = "";
            const cleanAgentName = agentName.replace("*", "").trim().toLowerCase();
            const isTotalRow = cleanAgentName.includes("total") || cleanAgentName.includes("summary") || cleanAgentName.includes("grand");
            if (captains.has(cleanAgentName) || agentName.includes("*")) {
                rowClass = "captain-bg";
            } else if (isTotalRow) {
                rowClass = "total-bg";
            } else if (title.includes("OGM")) {
                rowClass = "ogm-bg";
            } else if (title.includes("OUM")) {
                rowClass = "oum-bg";
            } else {
                rowClass = getRowClass(agentName, isOutsource);
            }
            if (rowClass) {
                trRow.className = rowClass;
            }
            if (opts.selectable && cleanAgentName && !isTotalRow) {
                trRow.classList.add("summary-agent-clickable");
                if (cleanAgentName === opts.shownKey) trRow.classList.add("summary-agent-selected");
                trRow.title = cleanAgentName === opts.shownKey
                    ? "Click to hide this agent's customers"
                    : "Click to show this agent's customers below";
                trRow.addEventListener("click", () => {
                    if (typeof opts.onSelect === "function") opts.onSelect(cleanAgentName);
                });
            }

            const makePaidTd = () => {
                const tdPaid = document.createElement("td");
                tdPaid.style.textAlign = "center";
                tdPaid.style.verticalAlign = "middle";
                const paidKey = agentName.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
                if (paidKey && !isTotalRow) {
                    tdPaid.appendChild(createPayoutPaidSelect(agentName, paidStage));
                } else {
                    tdPaid.textContent = "-";
                }
                return tdPaid;
            };
            
            row.forEach((cellVal, cellIdx) => {
                const td = document.createElement("td");
                const colHeader = headers[cellIdx];
                
                let displayVal = cellVal === null || cellVal === undefined ? "-" : String(cellVal);
                
                // Remove "*" at Captain name
                if (colHeader.toLowerCase().includes("agent") && displayVal.includes("*")) {
                    displayVal = displayVal.replace("*", "").trim();
                }
                
                // Format Rank column in Table 1 with medals
                if (title.includes("Team Championship") && colHeader.toLowerCase() === "rank") {
                    const cleanVal = displayVal.replace("🥇", "").replace("🥈", "").replace("🥉", "").trim();
                    if (cleanVal === "1") {
                        displayVal = `<span class="medal-badge gold">🥇 1st</span>`;
                    } else if (cleanVal === "2") {
                        displayVal = `<span class="medal-badge silver">🥈 2nd</span>`;
                    } else if (cleanVal === "3") {
                        displayVal = `<span class="medal-badge bronze">🥉 3rd</span>`;
                    }
                }
                
                // Golden Boot placings get the same medal badge as the Rank
                // column, with the award amount left alongside it.
                if (colHeader.toLowerCase().includes("golden boot")) {
                    const medal = { "🥇": "gold", "🥈": "silver", "🥉": "bronze" };
                    const m = displayVal.trim().match(/^(🥇|🥈|🥉)\s*(1st|2nd|3rd)\s*(.*)$/);
                    if (m) {
                        const amount = m[3].trim();
                        displayVal = `<span class="medal-badge ${medal[m[1]]}">${m[1]} ${m[2]}</span>`
                                   + (amount ? ` ${amount}` : "");
                    }
                }

                // Add flag next to team name in Table 1
                if (title.includes("Team Championship") && colHeader.toLowerCase().includes("team")) {
                    const teamLower = displayVal.toLowerCase();
                    let code = "";
                    if (teamLower.includes("brazil")) code = "br";
                    else if (teamLower.includes("germany")) code = "de";
                    else if (teamLower.includes("england")) code = "gb-eng";
                    else if (teamLower.includes("france")) code = "fr";
                    else if (teamLower.includes("spain")) code = "es";
                    else if (teamLower.includes("portugal")) code = "pt";
                    
                    if (code) {
                        displayVal = `<img src="https://flagcdn.com/w40/${code}.png" class="team-flag-img" style="height:14px;width:auto;margin-right:8px;border-radius:2px;vertical-align:middle;box-shadow:0 1px 3px rgba(0,0,0,0.15);display:inline-block;" alt="${displayVal}"/>${displayVal}`;
                    }
                }
                
                td.innerHTML = displayVal;
                if (isAgentHeader(colHeader) && displayVal !== "-") {
                    td.textContent = resolveAgentName(displayVal);
                    attachAgentRoleHover(td, agentName, invoiceDateCellOf(row, headers));
                }

                if (isNumericHeader(colHeader)) td.classList.add("numeric");
                else if (isDateHeader(colHeader)) td.classList.add("date");

                if (cellIdx === mergeColIdx && mergeSpans) {
                    const span = mergeSpans[rowIdx];
                    if (!span) return;               // covered by the cell above
                    if (span > 1) {
                        td.rowSpan = span;
                        td.style.verticalAlign = "middle";
                    }
                }
                trRow.appendChild(td);
                if (paidStage && cellIdx === paidAfterIdx) trRow.appendChild(makePaidTd());
            });
            if (paidStage && paidAfterIdx === -1) trRow.appendChild(makePaidTd());
            tbody.appendChild(trRow);
        });
        table.appendChild(tbody);
        subWrapper.appendChild(table);

        return subWrapper;
    }

    function renderEgaEsa(egaData) {
        if (!egaData) {
            noDataView.classList.remove("hidden");
            rowCount.textContent = "0 rows";
            totalAgents.textContent = "0";
            totalCustomers.textContent = "0";
            renderSectionTotalCards();
            return;
        }

        const t2Headers = egaData.headers_t2 || [];
        const t2Rows = egaData.rows_t2 || [];
        const agentIdx = t2Headers.findIndex(h => h.toLowerCase().includes("agent"));
        const customerIdx = t2Headers.findIndex(h => h.toLowerCase().includes("customer"));

        // Award filter. Supports both the two Sales-Report-style columns
        // ("EGA - HANOI ..." and "ESA - CHONGQING ...") and the legacy single
        // "Eligibility" column.
        const t1Headers = egaData.headers_t1 || [];
        const findCol = (hdrs, needle) => hdrs.findIndex(h => String(h || "").toLowerCase().includes(needle));
        const t1EgaIdx = findCol(t1Headers, "ega - hanoi");
        const t1EsaIdx = findCol(t1Headers, "esa - chongqing");
        const t2EgaIdx = findCol(t2Headers, "ega - hanoi");
        const t2EsaIdx = findCol(t2Headers, "esa - chongqing");
        const t1EligIdx = findCol(t1Headers, "eligib");
        const t2EligIdx = findCol(t2Headers, "eligib");

        const isQualifiedCell = (value) => {
            const v = String(value ?? "").trim().toUpperCase();
            return v.includes("QUALIFIER") || v.includes("DOUBLE TICKET");
        };
        const legacyAwardOf = (value) => {
            const v = String(value ?? "").trim().toUpperCase();
            if (v.startsWith("ESA")) return "esa";
            if (v.startsWith("EGA")) return "ega";
            return "";
        };
        const wantedAward = state.filters.egaAward || "all";
        const matchesAward = (row, egaIdx, esaIdx, eligIdx) => {
            if (wantedAward === "all") return true;
            if (egaIdx !== -1 || esaIdx !== -1) {
                if (wantedAward === "ega") return egaIdx !== -1 && isQualifiedCell(row[egaIdx]);
                if (wantedAward === "esa") return esaIdx !== -1 && isQualifiedCell(row[esaIdx]);
                return true;
            }
            return eligIdx !== -1 && legacyAwardOf(row[eligIdx]) === wantedAward;
        };

        const userObj = USER_ROLES[state.currentUser];

        const matchingT2Rows = t2Rows.filter(row => {
            const agentVal = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]) : "";
            const customerVal = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]) : "";
            if (userObj && userObj.filterAgentName !== null) {
                if (agentVal.toLowerCase().trim() !== userObj.filterAgentName.toLowerCase().trim()) {
                    return false;
                }
            }
            if (!matchesAward(row, t2EgaIdx, t2EsaIdx, t2EligIdx)) return false;
            return matchesSearch(agentVal, customerVal);
        });

        const matchingAgents = new Set(matchingT2Rows.map(row => agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim().toLowerCase() : ""));

        const searchQuery = state.filters.search;
        const matchesAgentSearch = (agentVal) => {
            if (!searchQuery) return true;
            const cleanAgent = agentVal.trim().toLowerCase();
            return matchesSearch(cleanAgent, "") || matchingAgents.has(cleanAgent);
        };

        // Filter Table 1 by matching agents
        const t1Rows = (egaData.rows_t1 || []).filter(row => {
            const agentVal = row[0] ? String(row[0]).trim().toLowerCase() : "";
            if (userObj && userObj.filterAgentName !== null) {
                const cleanAgent = agentVal.trim().toLowerCase();
                if (cleanAgent !== userObj.filterAgentName.toLowerCase().trim()) return false;
            }
            if (!matchesAward(row, t1EgaIdx, t1EsaIdx, t1EligIdx)) return false;
            return matchesAgentSearch(agentVal);
        });

        const visibleAgents = new Set();
        const visibleCustomers = new Set();

        t1Rows.forEach(row => {
            const agName = row[0] ? String(row[0]).trim() : "";
            if (agName && !agName.toLowerCase().includes("total")) visibleAgents.add(agName);
        });
        matchingT2Rows.forEach(row => {
            const agName = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim() : "";
            const custName = customerIdx !== -1 && row[customerIdx] ? String(row[customerIdx]).trim() : "";
            if (agName && !agName.toLowerCase().includes("total")) visibleAgents.add(agName);
            if (custName && !custName.toLowerCase().includes("total")) visibleCustomers.add(custName);
        });

        totalAgents.textContent = visibleAgents.size;
        totalCustomers.textContent = visibleCustomers.size;
        renderSectionTotalCards();

        const t1AgentKeys = t1Rows
            .map(row => (row[0] ? String(row[0]).trim().toLowerCase() : ""))
            .filter(k => k && !k.includes("total") && !k.includes("summary") && !k.includes("grand"));
        const picked = String(state.selectedEgaAgent || "").toLowerCase().trim();
        let shownKey = picked && t1AgentKeys.includes(picked) ? picked : "";
        if (!shownKey && t1AgentKeys.length === 1) shownKey = t1AgentKeys[0];

        const selectedT2Rows = shownKey
            ? matchingT2Rows.filter(row => {
                const ag = agentIdx !== -1 && row[agentIdx] ? String(row[agentIdx]).trim().toLowerCase() : "";
                return ag === shownKey;
            })
            : [];

        let totalDisplayedRows = t1Rows.length + selectedT2Rows.length;
        rowCount.textContent = shownKey
            ? `${totalDisplayedRows} total rows`
            : `${t1Rows.length} rows`;

        if (t1Rows.length + matchingT2Rows.length === 0) {
            noDataView.classList.remove("hidden");
            return;
        } else {
            noDataView.classList.add("hidden");
        }

        const hint = document.getElementById("tableHeaderHint");
        if (hint && t1AgentKeys.length) {
            hint.textContent = "Click an agent in Summary Agent Award below to see their customers.";
            hint.style.display = "";
        }

        const wrapper = document.createElement("div");
        wrapper.className = "dynamic-bonus-table-wrapper";
        wrapper.style.display = "flex";
        wrapper.style.flexDirection = "column";
        wrapper.style.gap = "28px";
        wrapper.style.padding = "24px";

        const t1HideIdx = wantedAward === "ega" ? t1EsaIdx : (wantedAward === "esa" ? t1EgaIdx : -1);
        const t2HideIdx = wantedAward === "ega" ? t2EsaIdx : (wantedAward === "esa" ? t2EgaIdx : -1);

        if (t1Rows.length > 0) {
            wrapper.appendChild(createEgaEsaSubTable(
                "Summary Agent Award",
                egaData.headers_t1,
                t1Rows,
                { selectable: true, shownKey, paidStage: "ega_esa", hideColIdx: t1HideIdx }
            ));
        }
        if (shownKey) {
            const shownRow = t1Rows.find(r => (r[0] ? String(r[0]).trim().toLowerCase() : "") === shownKey);
            const shownName = shownRow ? String(shownRow[0]).trim() : shownKey;
            const detailTitle = `Summary Agent Award by Customer — ${resolveAgentName(shownName)}`;
            if (selectedT2Rows.length > 0) {
                const detailSub = createEgaEsaSubTable(detailTitle, egaData.headers_t2, selectedT2Rows, { hideColIdx: t2HideIdx });
                detailSub.classList.add("ega-customer-detail-section");
                wrapper.appendChild(detailSub);
            } else {
                const emptySub = document.createElement("div");
                emptySub.className = "bonus-sub-section ega-customer-detail-section";
                emptySub.style.display = "flex";
                emptySub.style.flexDirection = "column";
                emptySub.style.gap = "8px";
                const eh4 = document.createElement("h4");
                eh4.textContent = detailTitle;
                eh4.style.fontFamily = "'Outfit', sans-serif";
                eh4.style.fontSize = "19px";
                eh4.style.fontWeight = "700";
                eh4.style.color = "#1e293b";
                emptySub.appendChild(eh4);
                const p = document.createElement("p");
                p.textContent = "No customer records found for this agent.";
                p.style.cssText = "color:var(--text-muted);font-size:13px;margin:0;";
                emptySub.appendChild(p);
                wrapper.appendChild(emptySub);
            }
        }

        tableContainer.appendChild(wrapper);
    }

    function createEgaEsaSubTable(title, headers, rows, options) {
        const opts = options || {};
        const subWrapper = document.createElement("div");
        subWrapper.className = "bonus-sub-section";
        subWrapper.style.display = "flex";
        subWrapper.style.flexDirection = "column";
        subWrapper.style.gap = "12px";

        const h4 = document.createElement("h4");
        h4.textContent = title;
        h4.style.fontFamily = "'Outfit', sans-serif";
        h4.style.fontSize = "19px";
        h4.style.fontWeight = "700";
        h4.style.color = "#1e293b";
        subWrapper.appendChild(h4);

        const table = document.createElement("table");
        table.className = "dashboard-table";

        // Head
        const paidStage = opts.paidStage || "";
        const hideColIdx = Number.isInteger(opts.hideColIdx) ? opts.hideColIdx : -1;
        const isAwardBalanceHeader = (h) => {
            const s = String(h || "").toLowerCase();
            return s.includes("balance to qualify") || s.includes("ega - hanoi") || s.includes("esa - chongqing");
        };
        let eligColIdx = -1;
        if (paidStage) {
            headers.forEach((h, i) => {
                if (i === hideColIdx) return;
                const s = String(h || "").toLowerCase();
                if (s.includes("eligib") || isAwardBalanceHeader(h)) eligColIdx = i;
            });
        }
        if (paidStage) loadPayoutPaid(paidStage);

        const makePaidTh = () => {
            const thPaid = document.createElement("th");
            thPaid.textContent = "Paid";
            thPaid.style.textAlign = "center";
            thPaid.style.width = "145px";
            thPaid.title = "Select payout status (Unpaid, Paid, Clawback, Clawback Collected).";
            return thPaid;
        };

        const thead = document.createElement("thead");
        const trHead = document.createElement("tr");
        headers.forEach((h, hi) => {
            if (hi === hideColIdx) return;
            const th = document.createElement("th");
            const hStr = String(h ?? "");
            if (hStr.includes("\n")) {
                th.innerHTML = hStr.split("\n").map(line => escapeHtml(line)).join("<br>");
                th.style.textAlign = "center";
                th.style.lineHeight = "1.3";
                th.style.whiteSpace = "normal";
            } else {
                th.textContent = hStr;
            }
            if (isNumericHeader(hStr)) th.classList.add("numeric");
            else if (isDateHeader(hStr)) th.classList.add("date");
            trHead.appendChild(th);
            if (paidStage && hi === eligColIdx) trHead.appendChild(makePaidTh());
        });
        if (paidStage && eligColIdx === -1) trHead.appendChild(makePaidTh());
        thead.appendChild(trHead);
        table.appendChild(thead);

        // Body
        const tbody = document.createElement("tbody");
        const isOutsource = state.activeAgentType === "outsource";
        rows.forEach(row => {
            const trRow = document.createElement("tr");
            const agentName = row[0] ? String(row[0]).trim() : "";
            
            let rowClass = "";
            const cleanAgentName = agentName.toLowerCase();
            const isTotalRow = cleanAgentName.includes("total") || cleanAgentName.includes("summary") || cleanAgentName.includes("grand");
            if (isTotalRow) {
                rowClass = "total-bg";
            } else {
                rowClass = getRowClass(agentName, isOutsource);
            }
            if (rowClass) {
                trRow.className = rowClass;
            }
            if (opts.selectable && cleanAgentName && !isTotalRow) {
                trRow.classList.add("summary-agent-clickable");
                if (cleanAgentName === opts.shownKey) trRow.classList.add("summary-agent-selected");
                trRow.title = cleanAgentName === opts.shownKey
                    ? "Click to hide this agent's customers"
                    : "Click to show this agent's customers below";
                trRow.addEventListener("click", () => {
                    const opening = cleanAgentName !== opts.shownKey;
                    state.selectedEgaAgent = opening ? cleanAgentName : "";
                    renderActiveSection();
                    if (opening) {
                        const target = tableContainer.querySelector(".ega-customer-detail-section");
                        if (target && target.scrollIntoView) {
                            target.scrollIntoView({ behavior: "smooth", block: "start" });
                        }
                    }
                });
            }

            const makePaidTd = () => {
                const tdPaid = document.createElement("td");
                tdPaid.style.textAlign = "center";
                tdPaid.style.verticalAlign = "middle";
                const paidKey = agentName.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
                if (paidKey && !isTotalRow) {
                    tdPaid.appendChild(createPayoutPaidSelect(agentName, paidStage));
                } else {
                    tdPaid.textContent = "-";
                }
                return tdPaid;
            };
            
            row.forEach((cellVal, cellIdx) => {
                if (cellIdx === hideColIdx) return;
                const td = document.createElement("td");
                const colHeader = headers[cellIdx];
                
                let displayVal = cellVal === null || cellVal === undefined ? "-" : String(cellVal);
                td.innerHTML = displayVal;
                if (isAgentHeader(colHeader) && displayVal !== "-") {
                    td.textContent = resolveAgentName(displayVal);
                    attachAgentRoleHover(td, agentName, invoiceDateCellOf(row, headers));
                }

                if (isAwardBalanceHeader(colHeader)) {
                    const upper = displayVal.trim().toUpperCase();
                    if (upper.includes("QUALIFIER") || upper.includes("DOUBLE TICKET")) {
                        td.style.color = "#15803d";
                        td.style.fontWeight = "700";
                        td.style.textAlign = "center";
                    } else if (displayVal.trim() !== "-" && displayVal.trim() !== "") {
                        td.classList.add("numeric");
                        td.style.color = "#b91c1c";
                    } else {
                        td.style.textAlign = "center";
                    }
                } else if (isNumericHeader(colHeader)) {
                    td.classList.add("numeric");
                } else if (isDateHeader(colHeader)) {
                    td.classList.add("date");
                }
                trRow.appendChild(td);
                if (paidStage && cellIdx === eligColIdx) trRow.appendChild(makePaidTd());
            });
            if (paidStage && eligColIdx === -1) trRow.appendChild(makePaidTd());
            tbody.appendChild(trRow);
        });
        table.appendChild(tbody);
        subWrapper.appendChild(table);
        return subWrapper;
    }

    // On-screen label for a Basic & NFP column. Only the text drawn in the <th>
    // changes: the header itself stays "Sales Price" because every column
    // lookup (findIndex on "sales price") and the server match on that name.
    // The money columns carry "(RM)" on screen, like Safwan (RM) (user,
    // 2026-10-23).
    const BASIC_NFP_HEADER_LABELS = {
        "package type": "Property Type",
        "property type": "Property Type",
        "sales price": "Original Price/Cash Price after discount",
        "commission price": "Commission Price (RM)",
        "other commission": "Other Commission (RM)",
        "referral fee": "Referral Fee (RM)",
        "override": "Override (RM)",
        "gan lai soon": "Gan Lai Soon (RM)",
    };
    function basicNfpHeaderLabel(h) {
        if (state.activeSection !== "basic_nfp") return h;
        return BASIC_NFP_HEADER_LABELS[String(h).toLowerCase().trim()] || h;
    }

    // Helper functions for alignments
    function isNumericHeader(header) {
        if (!header) return false;
        const h = header.toLowerCase();
        // Two money columns are named after a person rather than after what they
        // hold, so they match none of the words below and sat left-aligned
        // against every other amount. Matching the name covers the
        // "Gan Lai Soon (RM)" spelling as well as the bare one.
        if (h.includes("gan lai soon") || h.includes("safwan")) return true;
        // ANP's EP Point (singular) is a figure too.
        if (h === "ep point" || h === "collected payment") return true;
        return h.includes("price") || h.includes("fee") || h.includes("commission") || h.includes("amount") || h.includes("sales") || h.includes("points") || h.includes("clawback") || h.includes("total");
    }

    function isDateHeader(header) {
        if (!header) return false;
        const h = header.toLowerCase();
        return h.includes("date");
    }

    function getCountColumnIdx(headers) {
        return headers.findIndex(h => {
            const n = String(h || "").toLowerCase().replace(/\s+/g, " ").trim();
            return n === "count of customer"
                || n === "total invoice"
                || n === "invoice count"
                || n === "invoice total"
                || n.includes("count of customer")
                || n.includes("total invoice")
                || n.includes("invoice count")
                || n.includes("invoice total");
        });
    }

    function parseMoneyValue(val) {
        if (!val || val === "-") return 0;
        const text = String(val).trim();
        // A real amount leads with its figure ("RM 300.00", "-RM 361.62",
        // "RM 49.50 (Teng Kah Kent)"). Text sentinels like "invoice before
        // Oct 25" lead with words, and their digits are not money -- stripping
        // non-numerics blind would read that one as RM 25.
        if (!/^-?\s*(rm)?\s*-?\s*[\d.]/i.test(text)) return 0;
        // One cell can carry several amounts -- an agent's Other Commission
        // lists an override per downline agent, joined by <br/>. The cell's
        // value is their sum; parsing only the leading figure dropped the rest.
        // Restricted to RM-prefixed amounts so digits inside a name are ignored.
        const amounts = text.match(/-?\s*rm\s*-?\s*[\d,]+(?:\.\d+)?/gi);
        if (amounts && amounts.length > 1) {
            return amounts.reduce((sum, a) => sum + (parseFloat(a.replace(/[^0-9.-]/g, "")) || 0), 0);
        }
        return parseFloat(text.replace(/[^0-9.-]/g, "")) || 0;
    }

    function formatRM(value) {
        return `RM ${value.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    }

    function getFactoryBaseRate(target) {
        // Matches build_commission_pack.py / outsource_basic_commission.py /
        // full_internal_basic_commission.py: the Factory base rate is a flat
        // 2.0% for both agent types, and 0.5% for Safwan's own separate cut.
        if (target === "safwan") return 0.5;
        return 2.0;
    }

    function getFactoryRateKey(agent, customer) {
        return `${String(agent || "").trim().toLowerCase()}|${String(customer || "").trim().toLowerCase()}`;
    }

    function findFactoryRate(agent, customer) {
        const key = getFactoryRateKey(agent, customer);
        return state.factoryRates.find(r => getFactoryRateKey(r.agent, r.customer) === key) || null;
    }

    function getFactoryProfitSharingValue(rateData, target) {
        if (!rateData) return null;
        const field = target === "safwan" ? "safwan_rate" : "agent_rate";
        const val = parseFloat(rateData[field]);
        return Number.isFinite(val) ? val : null;
    }

    function getFactoryCommissionValue(sales, profitSharing, target) {
        return sales * ((getFactoryBaseRate(target) + profitSharing) / 100);
    }

    function isFactoryBasicCommission(row, headers, fullAgentName, customerName) {
        if (state.activeSection !== "basic_nfp") return false;
        const packageIdx = headers.findIndex(h => h.toLowerCase().trim() === "package type" || h.toLowerCase().trim() === "property type" || h.toLowerCase().trim() === "package");
        const commissionIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission");
        if (packageIdx === -1 || commissionIdx === -1) return false;
        const pkg = String(row[packageIdx] || "").toLowerCase();
        const comm = String(row[commissionIdx] || "").toLowerCase().trim();
        // "New Basic Commission" is the same row for a hand-added special-case
        // factory customer (e.g. a Durapower-style restatement) -- it must
        // qualify the same way an organic "Basic Commission" row does.
        return pkg.includes("factory")
            && (comm === "basic commission" || comm === "new basic commission")
            && fullAgentName
            && customerName
            && customerName !== "-";
    }

    // Only ever returns the "Insert Profit Sharing" placeholder, or null.
    // Once a rate is saved, the cell already holds the server-computed
    // figure (build_commission_pack.py applies the OSA/OUM/OGM split there),
    // so this must NOT overwrite it with a client-side recomputation --
    // that would only ever show the agent's un-split 100% share again.
    function getFactoryCellDisplay(row, headers, fullAgentName, customerName, target) {
        const rateData = findFactoryRate(fullAgentName, customerName);
        const profitSharing = getFactoryProfitSharingValue(rateData, target);
        if (profitSharing === null) return '<span class="profit-sharing-value">Insert Profit Sharing</span>';
        return null;
    }

    function isSpecialCaseCommissionType(commissionType) {
        const t = String(commissionType || "").toLowerCase().trim();
        return t === "basic commission" || t.includes("net floor price");
    }

    // Any "Special Case" typed into a remark shows in red, wherever the remark
    // is drawn. Walks the text nodes so markup already in the cell survives.
    function markSpecialCaseWords(el) {
        if (!el || !/special\s+case/i.test(el.textContent || "")) return;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(node => {
            const parts = node.nodeValue.split(/(special\s+case)/i);
            if (parts.length < 2) return;
            const frag = document.createDocumentFragment();
            parts.forEach((part, i) => {
                if (i % 2 === 1) {
                    const span = document.createElement("span");
                    span.className = "remark-special-case";
                    span.textContent = part;
                    frag.appendChild(span);
                } else if (part) {
                    frag.appendChild(document.createTextNode(part));
                }
            });
            node.parentNode.replaceChild(frag, node);
        });
    }

    function shouldHighlightSpecialCaseCell(cell, cellIdx, rowCommissionType, commissionPriceIdx, remarksIdx) {
        if (!cell.isSpecialCase) return false;
        if (remarksIdx !== -1 && cellIdx === remarksIdx) return true;
        if (commissionPriceIdx !== -1 && cellIdx === commissionPriceIdx && isSpecialCaseCommissionType(rowCommissionType)) {
            return true;
        }
        return false;
    }

    function isBasicCommissionType(commissionType) {
        return String(commissionType || "").toLowerCase().trim() === "basic commission";
    }

    function isNfpCommissionType(commissionType) {
        const t = String(commissionType || "").toLowerCase().trim();
        return t.includes("net floor price") && t.includes("commission");
    }

    function isAddSpecialCaseEligible(commissionType) {
        return isBasicCommissionType(commissionType) || isNfpCommissionType(commissionType);
    }

    function isEditSpecialCaseEligible(commissionType) {
        const t = String(commissionType || "").toLowerCase().trim();
        return t === "new basic commission" || (t.includes("new") && t.includes("net floor price") && t.includes("commission"));
    }

    function findOriginalCommissionRowIndices(originalRows, headers, agent, customer) {
        let basicOrigIdx = -1;
        let nfpOrigIdx = -1;
        
        const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
        const customerIdx = headers.findIndex(h => h.toLowerCase().trim() === "customer");
        const commissionIdx = headers.findIndex(h => h.toLowerCase().trim() === "commission");

        let currentAgent = "";
        let currentCust = "";
        for (let idx = 0; idx < originalRows.length; idx++) {
            const row = originalRows[idx];
            if (state.specialCaseRowRefs.has(row)) continue;

            if (agentIdx !== -1 && row[agentIdx] && String(row[agentIdx]).trim() !== "") {
                currentAgent = String(row[agentIdx]).trim();
            }
            if (customerIdx !== -1 && row[customerIdx] && String(row[customerIdx]).trim() !== "") {
                currentCust = String(row[customerIdx]).trim();
            }
            
            if (currentAgent.toLowerCase() !== agent.toLowerCase() || currentCust.toLowerCase() !== customer.toLowerCase()) {
                continue;
            }

            const commType = commissionIdx !== -1 ? String(row[commissionIdx] || "") : "";
            if (basicOrigIdx === -1 && isBasicCommissionType(commType)) {
                basicOrigIdx = idx;
            } else if (nfpOrigIdx === -1 && isNfpCommissionType(commType)) {
                nfpOrigIdx = idx;
            }
        }

        return { basicOrigIdx, nfpOrigIdx };
    }

    function insertSpecialCaseRows(originalRows, basicRow, nfpRow, headers, agent, customer) {
        const { basicOrigIdx, nfpOrigIdx } = findOriginalCommissionRowIndices(
            originalRows, headers, agent, customer
        );

        // Insert from the bottom up so earlier row indices stay valid. Either
        // row may be null — a case raised from one commission row only replaces
        // that one.
        if (nfpRow) {
            if (nfpOrigIdx !== -1) originalRows.splice(nfpOrigIdx + 1, 0, nfpRow);
            else originalRows.push(nfpRow);
        }

        if (basicRow) {
            if (basicOrigIdx !== -1) originalRows.splice(basicOrigIdx + 1, 0, basicRow);
            else originalRows.push(basicRow);
        }
    }

    function customerHasSpecialCase(agentName, customerName) {
        return state.specialCasePairs.some(pair => {
            const data = (pair[0] || pair[1]).specialCaseData;
            return data
                && data.agent.toLowerCase() === agentName.toLowerCase()
                && data.customer.toLowerCase() === customerName.toLowerCase();
        });
    }

    function showLoader(show) {
        if (show) {
            loader.classList.remove("hidden");
        } else {
            loader.classList.add("hidden");
            if (tableContainer) tableContainer.classList.remove("is-preparing");
        }
    }

    /** Switching to a month or agent type that is not loaded yet: clear the
     *  previous page's table, cards and labels and show only "Preparing
     *  commission data" until the new figures arrive (user, 2026-11-18). */
    function showPreparingCommission() {
        if (tableContainer) {
            tableContainer.querySelectorAll(".dynamic-bonus-table-wrapper,.agent-summary-inline-wrapper,.customer-detail-title,.agent-summary-inline-actions")
                .forEach(el => el.remove());
            tableContainer.classList.add("is-preparing");
        }
        tableHeaders.innerHTML = "";
        tableGroupHeaders.innerHTML = "";
        tableGroupHeaders.style.display = "none";
        tableBody.innerHTML = "";
        dataTable.classList.add("hidden");
        noDataView.classList.add("hidden");
        if (rateCardsContainer) rateCardsContainer.innerHTML = "";
        const ta = document.getElementById("totalAgents");
        const tc = document.getElementById("totalCustomers");
        const rc = document.getElementById("rowCount");
        const hint = document.getElementById("tableHeaderHint");
        if (ta) ta.textContent = "–";
        if (tc) tc.textContent = "–";
        if (rc) rc.textContent = "";
        if (hint) hint.style.display = "none";
        const label = loader.querySelector("p");
        if (label) label.textContent = "Preparing commission data";
        loader.classList.remove("hidden");
    }

    // -------------------------------------------------------------
    // Notes Box
    // -------------------------------------------------------------
    // The Agent Tiers Legend used to sit here, decoding the row tint. Both are
    // retired: the tint could only ever say which *band* an agent sat in, and
    // it said it for the report month, so an invoice raised before a promotion
    // was coloured by a role its agent did not hold at the time. Hovering an
    // agent name now names the exact role, resolved against that row's own
    // invoice date -- see agentRoleTooltip().

    function updateNoteBox() {
        const noteBox = document.getElementById("noteBox");
        if (!noteBox) return;

        const noteBoxGroup = document.getElementById("noteBoxGroup");
        const existingSecondary = document.getElementById("secondaryNoteBox");
        if (existingSecondary) existingSecondary.remove();

        let content = "";
        let secondaryContent = "";
        if (state.activeSection === "basic_nfp") {
            content = `
                <b>Basic Commission Rules:</b>
                <ul>
                    <li>Total Amount - EPP Price (if applicable) + Lucky Draw = Original Price</li>
                    <li>Original Price x Rate % = Basic Commission</li>
                    <li><b>Payout Condition:</b>
                        <ul>
                            <li><b>Jan–June:</b> Full Basic Commission payout once paid = 100%</li>
                            <li><b>July onwards:</b> RM 300 payout at least paid => 5% and Full Basic Commission payout at least paid => 75%</li>
                        </ul>
                    </li>
                </ul>
            `;
            
            secondaryContent = `
                <b>Net Floor Price (NFP) Rules:</b>
                <ul>
                    <li>NFP Commission payout once paid = 100%</li>
                    <li>NFP Commission effective for invoice starting OCT 1, 2025</li>
                    <li>Total Amount - Add-ons (battery, ATS, cable, hybrid upgrade, markup) - EPP Price (if applicable) = Cash Price</li>
                    <li><b>NFP Commission = (Cash Price - Net Floor Price) x Rate</b> (invoices from 2026)</li>
                    <li><b>Cash Price above package price:</b> Rate = 100%</li>
                    <li><b>Cash Price above Net Floor Price:</b> Rate = 25%</li>
                    <li><b>Cash Price below Net Floor Price:</b> Rate = 20%, deducted (the difference is negative)</li>
                </ul>
            `;
        } else if (state.activeSection === "anp") {
            content = `
                <b>ANP Commission Rules:</b>
                <ul>
                    <li>Internal agents only.</li>
                    <li>ANP Commission payout once at least RM0.01 is paid.</li>
                    <li>ANP Commission is rewarded the month following case issuance.</li>
                    <li><b>Commission Tiers:</b>
                        <ul>
                            <li>RM 0 - 59k: RM 0</li>
                            <li>RM 60k - 179k: RM 500</li>
                            <li>RM 180k - 359k: RM 1000</li>
                            <li>Above RM 360k: RM 1500</li>
                            <li>Above RM 720k: RM 2000</li>
                        </ul>
                    </li>
                    <li><b>EP Point Recognition Structure:</b>
                        <ul>
                            <li><b>Residence & Shop Lot:</b> 100% recognition rate.</li>
                            <li><b>Factory:</b> Prior to May 2026: 100%. Effective May 2026: 100% for the first RM40,000, and 40% for the balance (unless factory has &lt; 36pcs).</li>
                        </ul>
                    </li>
                </ul>
            `;
        } else if (state.activeSection === "ega_esa") {
            content = `
                <b>EGA/ESA Awards Rules:</b>
                <ul>
                    <li>EGA is a semiannual award</li>
                    <li>ESA is a yearly award</li>
                    <li><b>EP Point Recognition Structure:</b>
                        <ul>
                            <li><b>Residence & Shop Lot:</b> 100% recognition rate.</li>
                            <li><b>Factory:</b> Prior to May 2026: 100%. Effective May 2026: 100% for the first RM40,000, and 40% for the balance (unless factory has &lt; 36pcs).</li>
                        </ul>
                    </li>
                </ul>
            `;
        } else if (state.activeSection === "production_bonus") {
            if (state.activeAgentType === "internal") {
                content = `
                    <b>Internal Production Bonus (From July Onwards):</b>
                    <ul>
                        <li><b>Sunny Tan (Senior Development Manager):</b> 0.5% on cumulative Collected Payment (Residential &amp; Shop Lot) from the whole team of STMs reporting to him (personal sales excluded, no minimum target).</li>
                        <li><b>Chan Jia Wei (Branch Sales Manager):</b> 0.5% on cumulative Collected Payment (Residential &amp; Shop Lot) from the whole team of SDMs reporting to him (personal sales of Sunny &amp; Jia Wei excluded, no minimum target).</li>
                    </ul>
                `;
            } else {
                content = `
                    <b>Outsource Production Bonus:</b>
                    <ul>
                        <li><b>OUM Production Bonus Summary:</b> Paid based on collective team monthly volume milestones.</li>
                        <li><b>OGM Production Bonus Summary:</b> Paid based on group-level cumulative monthly sales performance.</li>
                    </ul>
                `;
            }
        } else if (state.activeSection === "monthly_contest"
                   && state.rawData && state.rawData.sections
                   && (state.rawData.sections.monthly_contest || {}).kind === "box_office") {
            const bo = state.rawData.sections.monthly_contest;
            const rm = v => "RM " + Number(v || 0).toLocaleString("en-MY");
            const places = ["Champion", "2nd", "3rd", "4th", "5th"];
            content = `
                <b>${bo.title || "Box Office Top 5"} Rules:</b>
                <ul>
                    <li>Individuals are ranked by their monthly EP, with the following prizes:
                        <ul>
                            ${(bo.prizes || []).map((p, i) => `<li>${places[i] || (i + 1) + "th"} = ${rm(p)}</li>`).join("")}
                        </ul>
                    </li>
                    <li><b>Qualification:</b> At least ${bo.min_cases} cases and ${rm(bo.min_ep)} EP in the month</li>
                    ${bo.champion_extra ? `<li>The Champion also receives a ${String(bo.champion_extra).toLowerCase()}</li>` : ""}
                </ul>
            `;
        } else if (state.activeSection === "monthly_contest") {
            content = `
                <b>Monthly Contest Rules:</b>
                <ul>
                    <li><b>Team Ranking Rewards:</b>
                        <ul>
                            <li>Champion = RM 5,000</li>
                            <li>Runner-up = RM 3,000</li>
                            <li>Third Place = RM 2,000</li>
                        </ul>
                    </li>
                    <li><b>Golden Boot Award</b> (Top 3 Individuals):
                        <ul>
                            <li>Champion = RM 3,000</li>
                            <li>Runner-up = RM 2,000</li>
                            <li>Third Place = RM 1,000</li>
                        </ul>
                    </li>
                    <li><b>Eligibility:</b>
                        <ul>
                            <li>At least 3 cases completed</li>
                            <li>Monthly sales => RM 150,000</li>
                            <li>Meets company performance recognition standards</li>
                        </ul>
                    </li>
                    <li><b>Team Achievement Bonus:</b>
                        <ul>
                            <li>Team target achieved</li>
                            <li>Every member completes at least 1 deal</li>
                            <li>Reward for all qualified members: RM 2,000</li>
                        </ul>
                    </li>
                    <li><b>Fast Start Award:</b>
                        <ul>
                            <li>Complete 2 deals</li>
                            <li>Reward: Xiaomi Smart Watch (RM 250)</li>
                        </ul>
                    </li>
                </ul>
            `;
        } else {
            content = `Select a section to view specific notes.`;
        }
        
        noteBox.innerHTML = content;

        const hasRealNote = state.activeSection !== null && content.indexOf("Select a section") === -1;

        if (secondaryContent) {
            const secondaryBox = document.createElement("div");
            secondaryBox.className = "note-box";
            secondaryBox.id = "secondaryNoteBox";
            secondaryBox.style.marginTop = "12px";
            secondaryBox.style.borderLeftColor = "#16a34a"; // Green highlight for NFP Rules
            secondaryBox.innerHTML = secondaryContent;
            noteBoxGroup.appendChild(secondaryBox);
        }

        // Make the note box(es) clickable to open a readable pop-up modal
        noteBoxGroup.querySelectorAll(".note-box").forEach(box => {
            if (hasRealNote) {
                box.classList.add("note-box-clickable");
                box.title = "Click to read notes in a larger view";
                box.onclick = openNoteModal;
            } else {
                box.classList.remove("note-box-clickable");
                box.title = "";
                box.onclick = null;
            }
        });
    }

    // -------------------------------------------------------------
    // Section Note Pop-up Modal
    // -------------------------------------------------------------
    function openNoteModal() {
        const noteModal = document.getElementById("noteModal");
        const noteModalBody = document.getElementById("noteModalBody");
        const noteModalTitle = document.getElementById("noteModalTitle");
        const noteBoxGroup = document.getElementById("noteBoxGroup");
        if (!noteModal || !noteModalBody || !noteBoxGroup) return;

        const label = noteBoxGroup.querySelector(".group-label");
        if (noteModalTitle) noteModalTitle.textContent = label ? label.textContent : "Section Notes";

        noteModalBody.innerHTML = "";
        noteBoxGroup.querySelectorAll(".note-box").forEach(box => {
            const clone = document.createElement("div");
            clone.className = "note-modal-section";
            clone.style.borderLeftColor = box.style.borderLeftColor || "";
            clone.innerHTML = box.innerHTML;
            noteModalBody.appendChild(clone);
        });

        noteModal.classList.remove("hidden");
    }

    function closeNoteModal() {
        const noteModal = document.getElementById("noteModal");
        if (noteModal) noteModal.classList.add("hidden");
    }

    // -------------------------------------------------------------
    // Special Case Modal Handler
    // -------------------------------------------------------------
    const specialCaseModal = document.getElementById("specialCaseModal");
    const modalSelectionGroupRow = document.getElementById("modalSelectionGroupRow");
    const modalAgentSelect = document.getElementById("modalAgentSelect");
    const modalCustomerSelect = document.getElementById("modalCustomerSelect");
    const modalAgentName = document.getElementById("modalAgentName");
    const modalCustomerName = document.getElementById("modalCustomerName");
    const modalPackageType = document.getElementById("modalPackageType");
    const modalSystemPrice = document.getElementById("modalSystemPrice");
    const modalNetFloorPrice = document.getElementById("modalNetFloorPrice");
    const modalSalesPrice = document.getElementById("modalSalesPrice");
    const modalRatePct = document.getElementById("modalRatePct");
    const modalRemarks = document.getElementById("modalRemarks");
    const modalProfitSharingRow = document.getElementById("modalProfitSharingRow");
    const modalProfitSharingPct = document.getElementById("modalProfitSharingPct");
    const modalRestatementRow = document.getElementById("modalRestatementRow");
    const modalInvoiceNumberRow = document.getElementById("modalInvoiceNumberRow");
    const modalInvoiceNumberSelect = document.getElementById("modalInvoiceNumberSelect");
    const modalRestatedTotal = document.getElementById("modalRestatedTotal");
    const modalRestatementPreviewRow = document.getElementById("modalRestatementPreviewRow");
    const modalRestatementPreview = document.getElementById("modalRestatementPreview");

    const modalCaseType = document.getElementById("modalCaseType");
    const modalBaselineRate = document.getElementById("modalBaselineRate");
    const modalOrigBasicComm = document.getElementById("modalOrigBasicComm");
    const modalOrigNfpComm = document.getElementById("modalOrigNfpComm");
    const modalFeeWaiver = document.getElementById("modalFeeWaiver");
    const modalAdjustedSalesPrice = document.getElementById("modalAdjustedSalesPrice");
    const rowAdjustedSalesPrice = document.getElementById("rowAdjustedSalesPrice");
    const modalAdjustedCashPrice = document.getElementById("modalAdjustedCashPrice");
    const rowAdjustedCashPrice = document.getElementById("rowAdjustedCashPrice");
    const rowRevisedSalesPrice = document.getElementById("rowRevisedSalesPrice");
    const previewRevisedSalesPrice = document.getElementById("previewRevisedSalesPrice");
    const rowAdjustedNfp = document.getElementById("rowAdjustedNfp");
    const rowFeeWaiver = document.getElementById("rowFeeWaiver");
    const rowAdjustedRate = document.getElementById("rowAdjustedRate");
    const rowAdjustedNfpRate = document.getElementById("rowAdjustedNfpRate");
    const modalNfpRatePct = document.getElementById("modalNfpRatePct");
    const rowProfitSharing = document.getElementById("rowProfitSharing");
    const rowWaiverSummary = document.getElementById("rowWaiverSummary");
    const previewWaiverSummary = document.getElementById("previewWaiverSummary");
    const previewTotalNetComm = document.getElementById("previewTotalNetComm");

    const previewBasicComm = document.getElementById("previewBasicComm");
    const previewNfpComm = document.getElementById("previewNfpComm");
    const previewProfitSharingRow = document.getElementById("previewProfitSharingRow");
    const previewProfitSharingComm = document.getElementById("previewProfitSharingComm");
    const rowCaseType = document.getElementById("rowCaseType");
    const rowGanOverride = document.getElementById("rowGanOverride");
    const modalGanOverridePct = document.getElementById("modalGanOverridePct");
    const previewGanOverrideRow = document.getElementById("previewGanOverrideRow");
    const previewGanOverrideLabel = document.getElementById("previewGanOverrideLabel");
    const previewGanOverrideComm = document.getElementById("previewGanOverrideComm");
    const confirmModalBtn = document.getElementById("confirmModalBtn");
    const deleteModalBtn = document.getElementById("deleteModalBtn");
    const closeModalBtn = document.getElementById("closeModalBtn");

    function getAvailableAgentsForSpecialCase() {
        const agents = new Set();
        const section = state.rawData?.sections?.basic_nfp;
        if (section && section.rows && section.headers) {
            const agentIdx = section.headers.findIndex(h => h.toLowerCase().trim() === "agent");
            if (agentIdx !== -1) {
                let cur = "";
                section.rows.forEach(r => {
                    const a = r[agentIdx] ? String(r[agentIdx]).trim() : "";
                    if (a) cur = a;
                    const lower = cur.toLowerCase();
                    if (cur && !lower.includes("total") && !lower.includes("summary") && !lower.includes("grand")) {
                        agents.add(cur);
                    }
                });
            }
        }
        return Array.from(agents).sort((a, b) => a.localeCompare(b));
    }

    function getAvailableCustomersForAgent(agentName) {
        const customers = new Set();
        const section = state.rawData?.sections?.basic_nfp;
        if (section && section.rows && section.headers) {
            const agentIdx = section.headers.findIndex(h => h.toLowerCase().trim() === "agent");
            const custIdx = section.headers.findIndex(h => h.toLowerCase().trim() === "customer");
            if (custIdx !== -1) {
                let curAgent = "";
                section.rows.forEach(r => {
                    if (agentIdx !== -1 && r[agentIdx] && String(r[agentIdx]).trim()) {
                        curAgent = String(r[agentIdx]).trim();
                    }
                    const cust = r[custIdx] ? String(r[custIdx]).trim() : "";
                    const custLower = cust.toLowerCase();
                    if (cust && cust !== "-" && !custLower.includes("total") && !custLower.includes("summary")) {
                        if (!agentName || curAgent.toLowerCase() === agentName.toLowerCase()) {
                            customers.add(cust);
                        }
                    }
                });
            }
        }
        return Array.from(customers).sort((a, b) => a.localeCompare(b));
    }

    function populateAgentDropdown(selectedAgent = "") {
        if (!modalAgentSelect) return;
        modalAgentSelect.innerHTML = '<option value="">-- Choose Agent --</option>';
        const agents = getAvailableAgentsForSpecialCase();
        agents.forEach(agent => {
            const opt = document.createElement("option");
            opt.value = agent;
            opt.textContent = agent;
            if (agent.toLowerCase() === String(selectedAgent || "").toLowerCase()) {
                opt.selected = true;
            }
            modalAgentSelect.appendChild(opt);
        });
    }

    function populateCustomerDropdown(agentName = "", selectedCustomer = "") {
        if (!modalCustomerSelect) return;
        modalCustomerSelect.innerHTML = '<option value="">-- Choose Customer --</option>';
        const customers = getAvailableCustomersForAgent(agentName);
        customers.forEach(cust => {
            const opt = document.createElement("option");
            opt.value = cust;
            opt.textContent = cust;
            if (cust.toLowerCase() === String(selectedCustomer || "").toLowerCase()) {
                opt.selected = true;
            }
            modalCustomerSelect.appendChild(opt);
        });
    }

    // Cases the user deleted since the last successful save. The server merges
    // rather than replaces, so a removal has to be stated outright — leaving a
    // case out of the posted list no longer deletes it. That asymmetry is
    // deliberate: omission used to mean deletion, which quietly destroyed saved
    // cases whenever this page held fewer than the server did.
    let pendingSpecialCaseDeletes = [];

    async function saveSpecialCases() {
        const specialCases = state.specialCasePairs.map(pair => {
            const r = pair.find(Boolean);
            return r && r.specialCaseData;
        }).filter(Boolean);

        const deleted = pendingSpecialCaseDeletes.slice();

        // One POST per agent-type bucket. The All Agents view holds internal and
        // outsource rows side by side, so a single save can touch both, and
        // posting the view's own name ("all") would file them where the report
        // never looks. Every other view yields exactly one bucket, as before.
        const buckets = new Map();
        const unfiled = [];
        const bucketFor = (item) => {
            const type = agentTypeBucketFor(item && item.agent);
            if (type !== "internal" && type !== "outsource") {
                unfiled.push(item);
                return null;
            }
            if (!buckets.has(type)) buckets.set(type, { special_cases: [], deleted: [] });
            return buckets.get(type);
        };

        const filedDeletes = [];
        specialCases.forEach(c => { const b = bucketFor(c); if (b) b.special_cases.push(c); });
        deleted.forEach(d => { const b = bucketFor(d); if (b) { b.deleted.push(d); filedDeletes.push(d); } });

        if (unfiled.length) {
            console.error("Special cases skipped — agent type could not be resolved:",
                unfiled.map(c => c && c.agent));
        }
        if (buckets.size === 0) return;

        try {
            const results = await Promise.all([...buckets.entries()].map(([agentType, payload]) =>
                fetch("/api/special-cases", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        year: state.activeYear,
                        month: state.activeMonth,
                        agent_type: agentType,
                        special_cases: payload.special_cases,
                        deleted: payload.deleted
                    })
                })
            ));
            if (results.some(res => !res.ok)) {
                console.error("Failed to save special cases to server");
                return;
            }
            // Only clear the queue once the server has accepted the removals,
            // so a failed request retries them on the next save.
            pendingSpecialCaseDeletes = pendingSpecialCaseDeletes.filter(
                d => !filedDeletes.includes(d));
        } catch (err) {
            console.error("Error saving special cases:", err);
        }
    }

    // Which special-case types make sense depends on the row that was clicked:
    // a Basic Commission row can only be adjusted through the basic-side levers,
    // an NFP row through the NFP-side ones. Adjusted Sales Price feeds both
    // calculations, so it belongs to each list.
    const SPECIAL_CASE_TYPE_LABELS = {
        adjusted_nfp: "Adjusted Net Floor Price",
        adjusted_cash_price: "Adjusted Cash Price After Discount (RM)",
        fee_waiver: "Net Floor Price Commission Fee Waiver",
        adjusted_nfp_rate: "Adjusted Net Floor Price Commission Rate %",
        cash_price_rate: "Adjusted Rate on Cash Price %",
        adjusted_cash_price_rate: "Adjusted Rate on Adjusted Cash Price %",
        adjusted_rate: "Adjusted Basic Commission Rate %",
        profit_sharing: "Profit Sharing",
        adjusted_sales_price: "New Sales Price"
    };

    const SPECIAL_CASE_TYPES_BY_ROW = {
        basic: ["adjusted_rate", "profit_sharing", "adjusted_sales_price"],
        // New Sales Price is set on the Basic case only; the NFP form reuses it.
        // Adjusted Cash Price is the NFP row's own price and lives here only.
        nfp: ["adjusted_nfp", "adjusted_cash_price", "adjusted_nfp_rate", "cash_price_rate", "adjusted_cash_price_rate", "fee_waiver"],
        all: ["adjusted_nfp", "fee_waiver", "adjusted_rate", "profit_sharing", "adjusted_sales_price"]
    };

    /** The Net Floor Price row of the invoice a row belongs to.
     *
     *  The editor offers "Adjusted Net Floor Price" only on an NFP row (see
     *  getSpecialCaseRowKind). An "EV package" cell sits on the Basic row too,
     *  and opening the editor from there offered every type EXCEPT the one
     *  that sets a floor price. Falls back to the row itself. */
    function nfpRowForSpecialCase(rowRef, list) {
        const headers = state.rawData?.sections?.basic_nfp?.headers || [];
        const commIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "commission" || n === "commission type";
        });
        if (commIdx === -1 || !rowRef || !Array.isArray(list)) return rowRef;
        const isNfp = (r) => String((r || [])[commIdx] || "").toLowerCase().includes("net floor");
        if (isNfp(rowRef)) return rowRef;
        const i = list.indexOf(rowRef);
        if (i === -1) return rowRef;
        for (let k = i + 1; k < list.length && k <= i + 3; k++) {
            if (isNfp(list[k])) return list[k];
            // The next invoice has started; this one has no NFP row.
            if (String(list[k][commIdx] || "").toLowerCase().includes("basic")) break;
        }
        return rowRef;
    }

    /** The Basic Commission row of the invoice a row belongs to.
     *
     *  An invoice's Sales Price, System Price and Package Type are written on
     *  its Basic row only -- the paired Net Floor Price row leaves them "-",
     *  since repeating them would read as a second sale. Opening the Special
     *  Case editor from the NFP row therefore showed Sales Price 0, and every
     *  figure derived from it. Falls back to the row itself. */
    function basicRowForSpecialCase(rowRef) {
        const sec = state.rawData?.sections?.basic_nfp;
        const rows = sec?.rows || [];
        const headers = sec?.headers || [];
        const commIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "commission" || n === "commission type";
        });
        if (commIdx === -1 || !rowRef) return rowRef;
        const kindOf = (r) => String((r || [])[commIdx] || "").toLowerCase();
        if (kindOf(rowRef).includes("basic")) return rowRef;
        const i = rows.indexOf(rowRef);
        if (i === -1) return rowRef;
        for (let k = i - 1; k >= 0 && k >= i - 3; k--) {
            const v = kindOf(rows[k]);
            if (v.includes("basic")) return rows[k];
            if (!v.includes("net floor")) break;
        }
        return rowRef;
    }

    function getSpecialCaseRowKind(rowRef) {
        const headers = state.rawData?.sections?.basic_nfp?.headers || [];
        const commIdx = headers.findIndex(h => {
            const n = String(h).toLowerCase().trim();
            return n === "commission" || n === "commission type";
        });
        const val = (commIdx !== -1 && rowRef) ? String(rowRef[commIdx] || "").toLowerCase() : "";
        if (val.includes("net floor") || val.includes("netfloor")) return "nfp";
        if (val.includes("basic")) return "basic";
        return "all";
    }

    function findNewSalesPriceForCustomer(agentName, customerName, basicOnly) {
        const wantAgent = String(agentName || "").toLowerCase().trim();
        const wantCustomer = String(customerName || "").toLowerCase().trim();
        if (!wantAgent || !wantCustomer) return "";
        const priceOf = (data) => {
            if (!data) return "";
            const adj = data.adjustedSalesPrice;
            if (adj == null || String(adj).trim() === "") return "";
            return adj;
        };
        const matches = (data) => data
            && String(data.agent || "").toLowerCase().trim() === wantAgent
            && String(data.customer || "").toLowerCase().trim() === wantCustomer;
        let fallback = "";
        const take = (data) => {
            if (!matches(data)) return "";
            const price = priceOf(data);
            if (!price) return "";
            if (String(data.rowKind || "").toLowerCase() === "basic") return price;
            if (!basicOnly) fallback = fallback || price;
            return "";
        };
        for (const pair of state.specialCasePairs || []) {
            const hit = take((pair.find(Boolean) || {}).specialCaseData);
            if (hit) return hit;
        }
        for (const row of state.rawData?.sections?.basic_nfp?.rows || []) {
            const hit = take(row && row.specialCaseData);
            if (hit) return hit;
        }
        return fallback;
    }

    function findSpecialCasePairByKind(agentName, customerName, kind) {
        const wantAgent = String(agentName || "").toLowerCase().trim();
        const wantCustomer = String(customerName || "").toLowerCase().trim();
        const wantKind = String(kind || "").toLowerCase().trim();
        if (!wantAgent || !wantCustomer || !wantKind) return null;
        for (const pair of state.specialCasePairs || []) {
            const data = (pair.find(Boolean) || {}).specialCaseData;
            if (!data) continue;
            if (String(data.agent || "").toLowerCase().trim() === wantAgent
                && String(data.customer || "").toLowerCase().trim() === wantCustomer
                && String(data.rowKind || "").toLowerCase() === wantKind) {
                return pair;
            }
        }
        return null;
    }

    function nfpCaseDataFromSales(baseData) {
        return Object.assign({}, baseData, {
            rowKind: "nfp",
            specialCaseType: "adjusted_nfp",
        });
    }

    /** Rebuild the Type of Special Case list for a row kind. `preferred` (an
     *  already-saved type) is kept selectable even when it falls outside the
     *  list, so editing an older case can never silently change its type.
     *  A new case starts on the grey "Select Type of Special Case" prompt
     *  rather than quietly on the first type; Save refuses it until one is
     *  picked. */
    function setSpecialCaseTypeOptions(kind, preferred) {
        if (!modalCaseType) return;
        const keys = SPECIAL_CASE_TYPES_BY_ROW[kind] || SPECIAL_CASE_TYPES_BY_ROW.all;
        const list = (preferred && !keys.includes(preferred)) ? keys.concat(preferred) : keys;
        modalCaseType.innerHTML = `<option value="" disabled>Select Type of Special Case</option>`
            + list.map(k => `<option value="${k}">${SPECIAL_CASE_TYPE_LABELS[k] || k}</option>`).join("");
        modalCaseType.value = (preferred && list.includes(preferred)) ? preferred : "";
    }

    /** Modal heading for a standard (non-customer) special case, named after
     *  the commission row it was opened from. */
    function specialCaseTitleForKind(kind) {
        if (kind === "basic") return "Special Case Basic Commission";
        if (kind === "nfp") return "Special Case Net Floor Price Commission";
        return "Special Case";
    }

    function openAddSpecialCaseModal(agentName, customerName, rowRef) {
        state.editingPair = null;
        state.pendingAddRowRef = rowRef;
        setSpecialCaseModalMode("standard");
        document.querySelector("#specialCaseModal h3").textContent = "Special Case";
        if (deleteModalBtn) {
            deleteModalBtn.classList.add("hidden");
            deleteModalBtn.disabled = true;
        }
        
        modalAgentName.value = agentName;
        modalCustomerName.value = customerName;
        
        const headers = state.rawData.sections.basic_nfp.headers;
        const packageIdx = headers.findIndex(h => h.toLowerCase().trim() === "package type" || h.toLowerCase().trim() === "property type" || h.toLowerCase().trim() === "package");
        const systemIdx = headers.findIndex(h => h.toLowerCase().trim() === "system price");
        const nfpIdx = headers.findIndex(h => h.toLowerCase().trim() === "net floor price" || h.toLowerCase().trim() === "netfloor price");
        const salesIdx = headers.findIndex(h => h.toLowerCase().trim() === "sales price" || h.toLowerCase().trim() === "total amount");
        const priceIdx = headers.findIndex(h => h.toLowerCase().includes("commission price") || h.toLowerCase().includes("commission (rm)") || h.toLowerCase().includes("commission amount"));

        const parseMoney = (val) => {
            if (!val || val === "-") return 0;
            return parseFloat(String(val).replace(/[^0-9.-]/g, "")) || 0;
        };

        // Shared figures live on the invoice's Basic row; an NFP row leaves
        // them blank (see basicRowForSpecialCase).
        const figureRow = basicRowForSpecialCase(rowRef);
        const cellOf = (idx) => {
            if (idx === -1) return "";
            const own = String(rowRef[idx] || "").trim();
            if (own && own !== "-") return own;
            return String((figureRow || [])[idx] || "").trim();
        };
        const pkg = packageIdx !== -1 ? cellOf(packageIdx) : "";
        const sales = salesIdx !== -1 ? parseMoney(cellOf(salesIdx)) : 0;
        const system = systemIdx !== -1 ? parseMoney(cellOf(systemIdx)) : 0;
        // parseMoneyValue, not parseMoney: this cell can hold a note instead
        // of a price ("invoice before Oct 25", "EV package"), and stripping the
        // letters out of that read "25" as a floor price of RM 25.
        const origNfp = nfpIdx !== -1 ? parseMoneyValue(cellOf(nfpIdx)) : 0;
        // The rate the report ALREADY assigned this invoice -- its Basic Rate %
        // column, the one the hover shows -- not a client-side guess
        // (getDefaultBasicRateForPackage knows nothing of invoice dates or the
        // Data page). Not Commission Price ÷ sales either: a Balance row's
        // Commission Price is net of the RM 300 advance, which made Chang Yuk
        // Leng's 6% read 4.97% (user, 2026-10-23). The advance is carried
        // separately and comes off the figure instead.
        const actualCommVal = priceIdx !== -1 ? parseMoney(rowRef[priceIdx]) : 0;
        const basicRateIdx = headers.findIndex(h => h.toLowerCase().trim() === "basic rate %");
        const advanceIdx = headers.findIndex(h => h.toLowerCase().trim() === "advance deducted");
        const assigned = basicRateIdx !== -1 ? String((figureRow || [])[basicRateIdx] || "").trim() : "";
        const advance = advanceIdx !== -1 ? (parseMoneyValue((figureRow || [])[advanceIdx]) || 0) : 0;
        state.specialCaseAdvance = advance;
        let baseRate = /^\d+(\.\d+)?\s*%$/.test(assigned) ? parseFloat(assigned) : NaN;
        if (!Number.isFinite(baseRate)) {
            const basicComm = figureRow && priceIdx !== -1 ? parseMoney(figureRow[priceIdx]) : actualCommVal;
            baseRate = sales > 0 && basicComm > 0 ? ((basicComm + advance) / sales) * 100 : NaN;
        }
        if (!Number.isFinite(baseRate)) baseRate = getDefaultBasicRateForPackage(pkg, agentName);

        modalPackageType.value = pkg || "Residential";
        modalSystemPrice.value = system;
        modalSalesPrice.value = sales;
        modalNetFloorPrice.value = origNfp;
        modalNetFloorPrice.dataset.original = String(origNfp);
        if (modalBaselineRate) modalBaselineRate.value = baseRate;
        if (modalRatePct) modalRatePct.value = String(baseRate);

        const origBasicCommVal = sales * (baseRate / 100) - advance;
        let origNfpCommVal = 0;
        origNfpCommVal = nfpCommissionFor(sales, origNfp, packagePriceFor(customerName), nfpRatesFor(""));

        if (modalOrigBasicComm) modalOrigBasicComm.value = formatRM(origBasicCommVal);
        if (modalOrigNfpComm) modalOrigNfpComm.value = origNfp === 0 ? "TBC with Finance" : formatRM(origNfpCommVal);
        setNfpBaselineRate(sales, origNfp, actualCommVal, customerName);

        state.specialCaseRowKind = getSpecialCaseRowKind(rowRef);
        setSpecialCaseTypeOptions(state.specialCaseRowKind);
        document.querySelector("#specialCaseModal h3").textContent = specialCaseTitleForKind(state.specialCaseRowKind);
        if (modalFeeWaiver) modalFeeWaiver.value = "0";
        if (modalNfpRatePct) { modalNfpRatePct.value = ""; delete modalNfpRatePct.dataset.autoFor; }
        if (modalProfitSharingPct) modalProfitSharingPct.value = "0";
        if (modalAdjustedSalesPrice) modalAdjustedSalesPrice.value = "";
        if (modalAdjustedCashPrice) modalAdjustedCashPrice.value = "";
        // Blank, not "0.75": a new case tracks the standard rate until someone
        // deliberately overrides it.
        if (modalGanOverridePct) modalGanOverridePct.value = "";
        modalRemarks.value = "";

        // Opening from the NFP cell after a Basic "New Sales Price" case:
        // show that figure above Type of Special Case so New NFP is based
        // on the restated sales, not the original invoice amount. The two
        // cases stay separate — this only copies the sales figure across.
        if (state.specialCaseRowKind === "nfp" && modalAdjustedSalesPrice) {
            modalAdjustedSalesPrice.value = findNewSalesPriceForCustomer(agentName, customerName, true);
        }

        onSpecialCaseTypeChange();
        confirmModalBtn.textContent = "Confirm & Add";
        specialCaseModal.classList.remove("hidden");
    }

    function openAddCustomerSpecialCaseModal() {
        state.editingPair = null;
        state.pendingAddRowRef = null;
        setSpecialCaseModalMode("customer");
        document.querySelector("#specialCaseModal h3").textContent = "Special Case Customer";
        if (deleteModalBtn) {
            deleteModalBtn.classList.add("hidden");
            deleteModalBtn.disabled = true;
        }

        modalAgentName.value = "";
        modalCustomerName.value = "";
        state.selectedSpecialCaseAgent = "";
        state.selectedSpecialCaseCustomer = "";

        populateAgentDropdown("");
        populateCustomerDropdown("", "");

        modalPackageType.value = "";
        modalSystemPrice.value = 0;
        modalNetFloorPrice.value = 0;
        modalSalesPrice.value = 0;
        const baseRate = getDefaultBasicRateForPackage("", "");
        state.specialCaseAdvance = 0;
        if (modalBaselineRate) modalBaselineRate.value = baseRate;
        if (modalRatePct) modalRatePct.value = baseRate;
        if (modalOrigBasicComm) modalOrigBasicComm.value = "-";
        if (modalOrigNfpComm) modalOrigNfpComm.value = "-";
        // A brand-new customer has no row yet, so every type stays on offer and
        // the case creates both commission rows.
        state.specialCaseRowKind = "all";
        setSpecialCaseTypeOptions("all");
        if (modalFeeWaiver) modalFeeWaiver.value = "0";
        if (modalNfpRatePct) { modalNfpRatePct.value = ""; delete modalNfpRatePct.dataset.autoFor; }
        if (modalProfitSharingPct) modalProfitSharingPct.value = "0";
        if (modalAdjustedSalesPrice) modalAdjustedSalesPrice.value = "";
        if (modalAdjustedCashPrice) modalAdjustedCashPrice.value = "";
        // Blank, not "0.75": a new case tracks the standard rate until someone
        // deliberately overrides it.
        if (modalGanOverridePct) modalGanOverridePct.value = "";
        modalRemarks.value = "";
        if (modalRestatedTotal) modalRestatedTotal.value = "";
        state.customerInvoices = [];
        state.selectedInvoiceNumber = "";
        state.restatementPlacement = null;
        if (modalInvoiceNumberRow) modalInvoiceNumberRow.classList.add("hidden");
        if (modalRestatementPreviewRow) modalRestatementPreviewRow.classList.add("hidden");

        confirmModalBtn.textContent = "Confirm & Add";
        onSpecialCaseTypeChange();
        specialCaseModal.classList.remove("hidden");
    }

    function openEditSpecialCaseModal(rowRef) {
        const data = rowRef.specialCaseData;
        if (!data) return;
        
        const pairIdx = state.specialCasePairs.findIndex(pair => pair.includes(rowRef));
        if (pairIdx === -1) return;
        state.editingPair = state.specialCasePairs[pairIdx];
        const isCustomerMode = data.caseType === "customer";
        setSpecialCaseModalMode(isCustomerMode ? "customer" : "standard");
        
        document.querySelector("#specialCaseModal h3").textContent = isCustomerMode ? "Special Case Customer" : "Special Case";
        if (deleteModalBtn) {
            deleteModalBtn.classList.remove("hidden");
            deleteModalBtn.disabled = false;
        }
        
        modalAgentName.value = data.agent;
        modalCustomerName.value = data.customer;
        state.selectedSpecialCaseAgent = data.agent || "";
        state.selectedSpecialCaseCustomer = data.customer || "";
        
        if (isCustomerMode) {
            populateAgentDropdown(data.agent);
            populateCustomerDropdown(data.agent, data.customer);
            if (modalRestatedTotal) modalRestatedTotal.value = data.restatedTotal || "";
            // Populates the invoice picker (if this customer has more than
            // one invoice) and re-selects the case's own stored invoice,
            // then re-runs the live preview against the values just set.
            loadCustomerInvoicesForModal(data.customer, data.linkedInvoiceNumber || "");
        }

        modalPackageType.value = data.pkg;
        modalSystemPrice.value = data.system;
        modalSalesPrice.value = data.sales;
        modalNetFloorPrice.value = data.nfp;
        if (modalBaselineRate) modalBaselineRate.value = data.rate;
        if (modalRatePct) modalRatePct.value = data.rate;
        // Only cases saved with the assigned rate carry the advance; older
        // ones folded it into their rate (see openSpecialCaseModal).
        state.specialCaseAdvance = parseFloat(data.advanceDeducted) || 0;
        // The NFP Baseline Rate is the one the invoice's own row was paid at:
        // the row this case replaced (foldSpecialCaseRows), else the case's
        // own figures against the standard rates.
        {
            const hdrs = state.rawData?.sections?.basic_nfp?.headers || [];
            const at = (n) => hdrs.findIndex(h => String(h).toLowerCase().trim() === n);
            const orig = rowRef.replacedOriginal;
            // "Original ... Commission" is the figure the report had before this
            // case replaced it. Set on every open: left alone, it kept whatever
            // the previous pop-up had shown.
            {
                const origPrice = orig ? (String(orig[at("commission price")] || "").trim() || "-") : "-";
                const kindNow = getSpecialCaseRowKind(rowRef);
                if (modalOrigNfpComm) modalOrigNfpComm.value = kindNow === "nfp" ? origPrice : "-";
                if (modalOrigBasicComm) modalOrigBasicComm.value = kindNow === "basic" ? origPrice : "-";
            }
            // The invoice's own floor, which the box returns to when hidden.
            modalNetFloorPrice.dataset.original = String(orig
                ? parseMoneyValue(orig[at("net floor price")]) || (parseFloat(data.nfp) || 0)
                : (parseFloat(data.nfp) || 0));
            if (orig) {
                setNfpBaselineRate(parseMoneyValue(orig[at("sales price")]),
                                   parseMoneyValue(orig[at("net floor price")]),
                                   parseMoneyValue(orig[at("commission price")]),
                                   data.customer);
            } else {
                setNfpBaselineRate(parseFloat(data.sales) || 0, parseFloat(data.nfp) || 0, NaN, data.customer);
            }
        }
        // Re-opening an existing case shows the list its own row allows, with
        // the saved type preselected (and kept available even if it predates
        // this filtering). Cases saved before rowKind existed fall back to the
        // clicked row so they keep behaving as they always did.
        const clickedKind = getSpecialCaseRowKind(rowRef);
        // The auto New NFP row from a Basic New Sales Price must open as
        // an NFP special case, even if it was still stored on the Basic pair.
        if (!isCustomerMode && (clickedKind === "nfp" || clickedKind === "basic")
            && state.editingPair && state.editingPair.length > 1) {
            const keep = state.editingPair.filter(r => getSpecialCaseRowKind(r) === clickedKind);
            const rest = state.editingPair.filter(r => !keep.includes(r));
            const pairIdxSplit = state.specialCasePairs.indexOf(state.editingPair);
            if (pairIdxSplit !== -1) {
                state.specialCasePairs[pairIdxSplit] = keep.length ? keep : [rowRef];
                if (rest.length) state.specialCasePairs.push(rest);
                state.editingPair = state.specialCasePairs[pairIdxSplit];
            }
        }
        state.specialCaseRowKind = isCustomerMode
            ? "all"
            : (clickedKind === "nfp" || clickedKind === "basic"
                ? clickedKind
                : (data.rowKind || clickedKind));
        if (!isCustomerMode) {
            document.querySelector("#specialCaseModal h3").textContent = specialCaseTitleForKind(state.specialCaseRowKind);
        }
        setSpecialCaseTypeOptions(
            state.specialCaseRowKind,
            (clickedKind === "nfp" && data.rowKind === "basic")
                ? "adjusted_nfp"
                : (data.specialCaseType || "adjusted_nfp")
        );
        if (modalFeeWaiver) modalFeeWaiver.value = data.feeWaiver ?? 0;
        if (modalNfpRatePct) { modalNfpRatePct.value = data.nfpRatePct ?? ""; delete modalNfpRatePct.dataset.autoFor; }
        if (modalAdjustedCashPrice) modalAdjustedCashPrice.value = data.adjustedCashPrice ?? "";
        if (modalProfitSharingPct) modalProfitSharingPct.value = data.profitSharingPct ?? 0;
        if (modalAdjustedSalesPrice) {
            // NFP form: New Sales Price always mirrors the Basic Commission
            // special case (blank when there is none), never its own copy.
            modalAdjustedSalesPrice.value = state.specialCaseRowKind === "nfp"
                ? findNewSalesPriceForCustomer(data.agent, data.customer, true)
                : (data.adjustedSalesPrice ?? "");
        }
        // Blank for cases saved before this field existed, which is exactly the
        // "use the standard rate" state they have always had.
        if (modalGanOverridePct) modalGanOverridePct.value = data.ganOverridePct ?? "";
        modalRemarks.value = data.remarks || "";
        
        onSpecialCaseTypeChange();
        confirmModalBtn.textContent = "Save Changes";
        specialCaseModal.classList.remove("hidden");
    }

    function closeModal() {
        state.pendingAddRowRef = null;
        // Dropped here too, not only when consumed: closing before the field
        // ever showed would otherwise leave it armed to steal focus from the
        // next special case opened from somewhere else entirely.
        state.focusGanOverride = false;
        // Same reasoning: the next modal opened from a Commission Price cell
        // must get the full form back, so the cut-down view ends with this one.
        state.specialCaseGanMode = false;
        specialCaseModal.classList.add("hidden");
    }

    // Modal Input & Select Listeners
    [modalSalesPrice, modalRatePct, modalSystemPrice, modalNetFloorPrice, modalFeeWaiver,
     modalAdjustedSalesPrice, modalAdjustedCashPrice, modalGanOverridePct, modalNfpRatePct].forEach(input => {
        if (input) {
            input.addEventListener("input", updateSpecialCasePreview);
        }
    });
    // A rate typed by hand is the user's, not a pre-fill to clear on a type switch.
    if (modalNfpRatePct) {
        modalNfpRatePct.addEventListener("input", () => { delete modalNfpRatePct.dataset.autoFor; });
    }
    if (modalProfitSharingPct) {
        modalProfitSharingPct.addEventListener("input", updateSpecialCasePreview);
    }
    if (modalCaseType) {
        modalCaseType.addEventListener("change", onSpecialCaseTypeChange);
    }
    if (modalRestatedTotal) {
        modalRestatedTotal.addEventListener("input", onRestatedTotalChange);
    }
    if (modalInvoiceNumberSelect) {
        modalInvoiceNumberSelect.addEventListener("change", updateRestatementPreview);
    }
    if (modalAgentSelect) {
        modalAgentSelect.addEventListener("change", (e) => {
            const selectedAgent = e.target.value;
            state.selectedSpecialCaseAgent = selectedAgent;
            if (modalAgentName) modalAgentName.value = selectedAgent;
            populateCustomerDropdown(selectedAgent, "");
            if (modalCustomerSelect && modalCustomerSelect.options.length > 1) {
                modalCustomerSelect.value = modalCustomerSelect.options[1].value;
                const selectedCust = modalCustomerSelect.value;
                state.selectedSpecialCaseCustomer = selectedCust;
                if (modalCustomerName) modalCustomerName.value = selectedCust;
                selectCustomerForSpecialCase(selectedCust);
                if (state.specialCaseMode === "customer") loadCustomerInvoicesForModal(selectedCust);
            } else {
                modalCustomerName.value = "";
            }
        });
    }
    if (modalCustomerSelect) {
        modalCustomerSelect.addEventListener("change", (e) => {
            const selectedCust = e.target.value;
            state.selectedSpecialCaseCustomer = selectedCust;
            if (modalCustomerName) modalCustomerName.value = selectedCust;
            if (selectedCust) {
                selectCustomerForSpecialCase(selectedCust);
            }
            if (state.specialCaseMode === "customer") loadCustomerInvoicesForModal(selectedCust);
        });
    }

    if (closeModalBtn) closeModalBtn.addEventListener("click", closeModal);

    // Payment slips modal close handlers
    const paymentSlipsModalEl = document.getElementById("paymentSlipsModal");
    const closePaymentSlipsBtn = document.getElementById("closePaymentSlipsBtn");
    const closePaymentSlips = () => {
        if (paymentSlipsModalEl) paymentSlipsModalEl.classList.add("hidden");
    };
    if (closePaymentSlipsBtn) closePaymentSlipsBtn.addEventListener("click", closePaymentSlips);
    if (paymentSlipsModalEl) {
        paymentSlipsModalEl.addEventListener("click", (e) => {
            if (e.target === paymentSlipsModalEl) closePaymentSlips();
        });
    }
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closePaymentSlips();
    });

    // Section Note modal close handlers
    const closeNoteModalBtn = document.getElementById("closeNoteModalBtn");
    const noteModalEl = document.getElementById("noteModal");
    if (closeNoteModalBtn) closeNoteModalBtn.addEventListener("click", closeNoteModal);
    if (noteModalEl) {
        noteModalEl.addEventListener("click", (e) => {
            if (e.target === noteModalEl) closeNoteModal();
        });
    }
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && noteModalEl && !noteModalEl.classList.contains("hidden")) {
            closeNoteModal();
        }
    });
    if (deleteModalBtn) {
        deleteModalBtn.addEventListener("click", () => {
            if (state.editingPair) {
                const capturedRow = state.editingPair[0] || state.editingPair[1];
                deleteSpecialCasePair(capturedRow);
                closeModal();
                if (typeof payoutApprovalEntry !== "undefined" && payoutApprovalEntry) {
                    closePayoutApprovalModal();
                }
            }
        });
    }
    
    if (confirmModalBtn) {
        confirmModalBtn.addEventListener("click", () => {
            const agent = state.specialCaseMode === "customer"
                ? (state.selectedSpecialCaseAgent || modalAgentName.value)
                : modalAgentName.value;
            const customer = state.specialCaseMode === "customer"
                ? (state.selectedSpecialCaseCustomer || modalCustomerName.value.trim())
                : (modalCustomerName.value.trim() || "(Unknown)");
            const pkg = modalPackageType.value.trim() || "-";
            const system = parseFloat(modalSystemPrice.value) || 0;
            const nfp = parseFloat(modalNetFloorPrice.value) || 0;
            const sales = parseFloat(modalSalesPrice.value) || 0;
            const baselineRate = parseFloat(modalBaselineRate?.value) || parseFloat(modalRatePct.value) || 3.0;
            const specialCaseType = modalCaseType ? modalCaseType.value : "adjusted_nfp";
            // A new case opens on the "Select Type of Special Case" prompt.
            // Gan Lai Soon's override has no type (the selector is hidden).
            if (!specialCaseType && !state.specialCaseGanMode) {
                alert("Please select a Type of Special Case.");
                if (modalCaseType) modalCaseType.focus();
                return;
            }
            const rate = specialCaseType === "adjusted_rate" ? (parseFloat(modalRatePct.value) || baselineRate) : baselineRate;
            let feeWaiver = 0;
            const remarks = modalRemarks.value.trim();
            const profitSharingPct = parseFloat(modalProfitSharingPct?.value) || 0;
            const adjSalesRaw = String(modalAdjustedSalesPrice?.value ?? "").trim();
            const adjustedSalesPrice = adjSalesRaw !== "" ? (parseFloat(adjSalesRaw) || 0) : null;
            // New NFP is always compared to this figure, not the original
            // invoice sales, when a new sales price was entered.
            // Adjusted Cash Price After Discount is the NFP row's own price: it
            // replaces the invoice's Cash Price (and any mirrored New Sales
            // Price) for the NFP commission and is saved on its own field.
            const adjustedCashPrice = adjustedCashPriceFor(specialCaseType);
            if (takesAdjustedCashPrice(specialCaseType) && adjustedCashPrice == null) {
                alert("Please enter the Adjusted Cash Price After Discount (RM).");
                if (modalAdjustedCashPrice) modalAdjustedCashPrice.focus();
                return;
            }
            if (isCashRateType(specialCaseType)
                && !Number.isFinite(parseFloat(modalNfpRatePct?.value))) {
                alert("Please enter the rate (%).");
                if (modalNfpRatePct) modalNfpRatePct.focus();
                return;
            }
            const salesForCalc = adjustedCashPrice != null ? adjustedCashPrice
                : (adjustedSalesPrice != null) ? adjustedSalesPrice : sales;

            if (state.specialCaseMode === "customer" && (!agent || !customer || customer === "(Unknown)")) {
                alert("Please select both an agent and a customer from the database list first.");
                return;
            }

            const restatedTotalVal = (state.specialCaseMode === "customer" && modalRestatedTotal)
                ? (parseFloat(modalRestatedTotal.value) || 0) : 0;
            const linkedInvoiceNumberVal = (state.specialCaseMode === "customer")
                ? (currentRestatementInvoiceNumber() || "") : "";
            if (state.specialCaseMode === "customer" && restatedTotalVal > 0) {
                if (!linkedInvoiceNumberVal) {
                    alert("Please choose which invoice this restated total is for.");
                    return;
                }
                // Mirrors the check special_cases_api() makes server-side --
                // checked here too so a doomed save never round-trips.
                if (!state.restatementPlacement || !state.restatementPlacement.placed) {
                    const pct = state.restatementPlacement ? state.restatementPlacement.pct_paid : 0;
                    alert(`Not yet fully paid against the restated total (${pct}% paid so far) — this case can't be placed on the report yet.`);
                    return;
                }
            }

            // Net of the RM 300 advance on a Balance row (app.py does the same).
            const advanceDeducted = state.specialCaseAdvance || 0;
            const basicComm = salesForCalc * ((rate + profitSharingPct) / 100) - advanceDeducted;
            let nfpComm = 0;
            if (specialCaseType === "fee_waiver") {
                // Waived to RM 0 (app.py does the same); feeWaiver keeps the
                // amount that took it there, for the record.
                const origNfpComm = nfpCommissionFor(salesForCalc, nfp, packagePriceFor(customer),
                                                     nfpRatesFor(""));
                feeWaiver = -origNfpComm;
                nfpComm = 0;
            } else {
                nfpComm = nfpCommissionFor(salesForCalc, nfp, packagePriceFor(customer),
                                           nfpRatesFor(specialCaseType));
            }

            // OGM override: Gan Lai Soon takes a cut of the sales price on every
            // OUM/OSA invoice (outsource_basic_commission.py), so a special case
            // booked under one of his agents has to fill his column too. The rate
            // defaults to 0.75% but is negotiated per agent, so the case can carry
            // its own. He earns nothing on his own invoices.
            const ganOverridePct = ganOverridePctFor(modalGanOverridePct?.value);
            const ganLaiSoonComm = ganOverrideApplies(agent)
                ? salesForCalc * (ganOverridePct / 100) : 0;
            const ganLaiSoonStr = ganLaiSoonComm
                ? `RM ${ganLaiSoonComm.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`
                : "-";

            const sysStr = system !== 0 ? `RM ${system.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}` : "-";
            const nfpStr = nfp !== 0 ? `RM ${nfp.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}` : "-";
            const salesStr = salesForCalc !== 0 ? `RM ${salesForCalc.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}` : "-";
            const basicCommStr = `RM ${basicComm.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
            
            let nfpCommStr = "-";
            if (specialCaseType === "fee_waiver") {
                nfpCommStr = "RM 0.00";
            } else if (nfp === 0) {
                nfpCommStr = "TBC with Finance";
            } else if (nfpComm !== 0) {
                nfpCommStr = `RM ${nfpComm.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
            }

            const headers = state.rawData.sections.basic_nfp.headers;
            
            const setRowValues = (rowArr, commType, commPriceVal) => {
                const setVal = (headerName, val) => {
                    let searchName = headerName.toLowerCase().trim();
                    let idx = headers.findIndex(h => h.toLowerCase().trim() === searchName);
                    // Fallbacks for header name variations
                    if (idx === -1 && searchName === "net floor price") {
                        idx = headers.findIndex(h => h.toLowerCase().trim() === "netfloor price");
                    }
                    if (idx === -1 && searchName === "commission") {
                        idx = headers.findIndex(h => h.toLowerCase().trim() === "commission type");
                    }
                    if (idx === -1 && searchName === "gan lai soon") {
                        idx = headers.findIndex(h => h.toLowerCase().trim() === "gan lai soon (rm)");
                    }
                    if (idx !== -1) {
                        rowArr[idx] = val;
                    }
                };
                setVal("Agent", agent);
                setVal("Customer", customer);
                setVal("Package Type", pkg);
                setVal("Property Type", pkg);
                setVal("Package", pkg);
                setVal("System Price", sysStr);
                setVal("Net Floor Price", nfpStr);
                // The restated row shows the figure this case actually used.
                // A Basic New Sales Price also restates NFP commission
                // (first change). A later NFP-cell case can change the
                // floor and restate it again (second change).
                setVal("Sales Price", salesStr);
                setVal("Commission", commType);
                setVal("Commission Price", commPriceVal);
                // The override rides on the basic commission only, never on the
                // paired Net Floor Price row.
                setVal("Gan Lai Soon", commType.toLowerCase().includes("basic") ? ganLaiSoonStr : "-");
                setVal("Remarks", remarks || "-");
            };

            // A case raised from the Net Floor Price row must not restate Basic
            // Commission, and vice versa — only the clicked row is replaced.
            // "all" (Add Special Case Customer) still creates both.
            // Raised from Gan Lai Soon's column: his override is the only thing
            // being changed, so neither commission is restated.
            const ganOnly = !!state.specialCaseGanMode;
            // "gan" is only for a case BORN from the Gan column, where there is
            // nothing else to keep. Gan-editing an existing case must preserve
            // its stored rowKind: stamping "gan" over a restating case stops the
            // injector restating it, and a hand-added customer (caseType
            // "customer") has no organic row to fall back on — the whole
            // customer would vanish from the report on the next load.
            const editingStored = state.editingPair
                ? (state.editingPair.find(r => r && r.specialCaseData) || {}).specialCaseData
                : null;
            const rowKind = ganOnly
                ? (editingStored ? editingStored.rowKind : "gan")
                : (state.specialCaseMode === "customer"
                    ? "all" : (state.specialCaseRowKind || "all"));
            // Two-step NFP commission: a New Sales Price on the Basic cell
            // auto-restates NFP from (new sales − current floor). A later
            // NFP-cell case can change the floor and restate it again.
            // Other Basic types (rate, profit sharing) stay Basic-only.
            const salesRestatesNfp = !ganOnly && rowKind === "basic"
                && adjustedSalesPrice != null;
            const wantsBasic = !ganOnly && (rowKind === "basic" || rowKind === "all");
            const wantsNfp = !ganOnly && (rowKind === "nfp" || rowKind === "all");

            // Stored as typed, so a blank stays blank and keeps tracking the
            // standard rate rather than freezing today's 0.75% into the case.
            const ganOverridePctRaw = ganOverrideApplies(agent)
                ? String(modalGanOverridePct?.value ?? "").trim() : "";

            const dataObject = {
                agent, customer, pkg, system, nfp, sales, rate, remarks, advanceDeducted,
                profitSharingPct, specialCaseType, feeWaiver, adjustedSalesPrice,
                adjustedCashPrice,
                caseType: state.specialCaseMode, rowKind,
                ganOverridePct: ganOverridePctRaw,
                nfpRatePct: (specialCaseType === "adjusted_nfp_rate" || isCashRateType(specialCaseType))
                    ? String(modalNfpRatePct?.value ?? "").trim() : "",
                restatedTotal: restatedTotalVal || null,
                linkedInvoiceNumber: linkedInvoiceNumberVal || null
            };

            // Gan-only: nothing is restated, so the row the user clicked keeps
            // its own commissions and just shows the revised override. Mirrors
            // _annotate_gan_override() in app.py, which does the same on a fresh
            // page load.
            if (ganOnly) {
                const targetRow = state.pendingAddRowRef
                    || (state.editingPair && state.editingPair[0]);
                const ganIdx = headers.findIndex(h => {
                    const n = String(h).toLowerCase().trim();
                    return n === "gan lai soon" || n === "gan lai soon (rm)";
                });
                if (targetRow && ganIdx !== -1) {
                    // The new figure replaces the cell outright; the old one
                    // stays in the special case (same as _annotate_gan_override).
                    if (ganLaiSoonStr !== "-") targetRow[ganIdx] = ganLaiSoonStr;
                    targetRow.specialCaseData = dataObject;
                }
                closeModal();
                saveSpecialCases();
                renderActiveSection();
                return;
            }

            if (state.editingPair) {
                // A pair may hold just one row when the case only replaced one
                // commission, so each side is handled independently.
                const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
                const commIdxEdit = headers.findIndex(h => {
                    const n = String(h).toLowerCase().trim();
                    return n === "commission" || n === "commission type";
                });
                state.editingPair.forEach(rowRef => {
                    if (!rowRef) return;
                    const existing = commIdxEdit !== -1
                        ? String(rowRef[commIdxEdit] || "").toLowerCase() : "";
                    const isNfpRow = existing.includes("net floor") || existing.includes("netfloor");
                    if (isNfpRow) {
                        setRowValues(rowRef, "New Net Floor Price Commission", nfpCommStr);
                        if (agentIdx !== -1) rowRef[agentIdx] = "";
                    } else {
                        setRowValues(rowRef, "New Basic Commission", basicCommStr);
                    }
                    rowRef.specialCaseData = dataObject;
                    // Update final JSON string at the end of the row array
                    if (rowRef.length > headers.length) {
                        rowRef[rowRef.length - 1] = JSON.stringify(dataObject);
                    }
                });
                // If this edit now covers a side the pair did not have,
                // add that restated row. Basic and NFP stay separate
                // assignments, so this only runs for "all" (new customer).
                const pairIsNfp = (rowRef) => {
                    if (!rowRef || commIdxEdit === -1) return false;
                    const existing = String(rowRef[commIdxEdit] || "").toLowerCase();
                    return existing.includes("net floor") || existing.includes("netfloor");
                };
                const originalRows = state.rawData.sections.basic_nfp.rows;
                const clonePairRow = () => {
                    const template = state.editingPair.find(Boolean);
                    const r = template ? [...template] : new Array(headers.length).fill("-");
                    delete r.specialCaseData;
                    while (r.length > headers.length) r.pop();
                    return r;
                };
                if (wantsNfp && !state.editingPair.some(pairIsNfp)) {
                    const nfpRow = clonePairRow();
                    setRowValues(nfpRow, "New Net Floor Price Commission", nfpCommStr);
                    if (agentIdx !== -1) nfpRow[agentIdx] = "";
                    nfpRow.specialCaseData = dataObject;
                    nfpRow.push(JSON.stringify(dataObject));
                    insertSpecialCaseRows(originalRows, null, nfpRow, headers, agent, customer);
                    state.specialCaseRowRefs.add(nfpRow);
                    state.editingPair.push(nfpRow);
                }
                if (wantsBasic && !state.editingPair.some(r => r && !pairIsNfp(r))) {
                    const basicRow = clonePairRow();
                    setRowValues(basicRow, "New Basic Commission", basicCommStr);
                    basicRow.specialCaseData = dataObject;
                    basicRow.push(JSON.stringify(dataObject));
                    insertSpecialCaseRows(originalRows, basicRow, null, headers, agent, customer);
                    state.specialCaseRowRefs.add(basicRow);
                    state.editingPair.unshift(basicRow);
                }
                if (salesRestatesNfp) {
                    const nfpData = nfpCaseDataFromSales(dataObject);
                    const existingNfpPair = findSpecialCasePairByKind(agent, customer, "nfp");
                    if (existingNfpPair) {
                        existingNfpPair.forEach(rowRef => {
                            if (!rowRef) return;
                            // An NFP case with its own Adjusted Cash Price keeps it:
                            // the Basic case's New Sales Price does not override it.
                            if (takesAdjustedCashPrice((rowRef.specialCaseData || {}).specialCaseType)) return;
                            setRowValues(rowRef, "New Net Floor Price Commission", nfpCommStr);
                            if (agentIdx !== -1) rowRef[agentIdx] = "";
                            rowRef.specialCaseData = Object.assign({}, rowRef.specialCaseData || {}, nfpData, {
                                nfp: (rowRef.specialCaseData || {}).nfp ?? nfpData.nfp,
                                specialCaseType: (rowRef.specialCaseData || {}).specialCaseType || "adjusted_nfp",
                            });
                            if (rowRef.length > headers.length) {
                                rowRef[rowRef.length - 1] = JSON.stringify(rowRef.specialCaseData);
                            }
                        });
                    } else {
                        const nfpRow = clonePairRow();
                        setRowValues(nfpRow, "New Net Floor Price Commission", nfpCommStr);
                        if (agentIdx !== -1) nfpRow[agentIdx] = "";
                        nfpRow.specialCaseData = nfpData;
                        nfpRow.push(JSON.stringify(nfpData));
                        insertSpecialCaseRows(originalRows, null, nfpRow, headers, agent, customer);
                        state.specialCaseRowRefs.add(nfpRow);
                        state.specialCasePairs.push([nfpRow]);
                    }
                }
            } else {
                const originalRows = state.rawData.sections.basic_nfp.rows;
                const agentIdx = headers.findIndex(h => h.toLowerCase().trim() === "agent");
                const customerIdx = headers.findIndex(h => h.toLowerCase().trim() === "customer");

                let templateRow = state.pendingAddRowRef || null;
                if (!templateRow) {
                    templateRow = findCurrentBasicNfpRowByCustomer(customer, agent)?.row
                        || findCurrentBasicNfpRowByCustomer(customer)?.row
                        || null;
                    if (!templateRow) {
                        let currentAgent = "";
                        for (const r of originalRows) {
                            if (agentIdx !== -1 && r[agentIdx] && String(r[agentIdx]).trim() !== "") {
                                currentAgent = String(r[agentIdx]).trim();
                            }
                            if (currentAgent.toLowerCase() === agent.toLowerCase()) {
                                const cust = customerIdx !== -1 && r[customerIdx] ? String(r[customerIdx]).trim() : "";
                                if (cust.toLowerCase() === customer.toLowerCase()) {
                                    templateRow = r;
                                    break;
                                }
                            }
                        }
                    }
                }
                state.pendingAddRowRef = null;

                const makeRow = () => {
                    const r = templateRow ? [...templateRow] : new Array(headers.length).fill("-");
                    // Drop any specialCaseData JSON copied from a template row
                    while (r.length > headers.length) r.pop();
                    return r;
                };

                let basicRow = null, nfpRow = null;
                if (wantsBasic) {
                    basicRow = makeRow();
                    setRowValues(basicRow, "New Basic Commission", basicCommStr);
                    basicRow.specialCaseData = dataObject;
                    basicRow.push(JSON.stringify(dataObject));
                }
                if (wantsNfp) {
                    nfpRow = makeRow();
                    setRowValues(nfpRow, "New Net Floor Price Commission", nfpCommStr);
                    if (agentIdx !== -1) nfpRow[agentIdx] = "";
                    nfpRow.specialCaseData = dataObject;
                    nfpRow.push(JSON.stringify(dataObject));
                }
                if (salesRestatesNfp && !nfpRow) {
                    const nfpData = nfpCaseDataFromSales(dataObject);
                    nfpRow = makeRow();
                    setRowValues(nfpRow, "New Net Floor Price Commission", nfpCommStr);
                    if (agentIdx !== -1) nfpRow[agentIdx] = "";
                    nfpRow.specialCaseData = nfpData;
                    nfpRow.push(JSON.stringify(nfpData));
                }

                insertSpecialCaseRows(originalRows, basicRow, nfpRow, headers, agent, customer);

                const created = [basicRow, nfpRow].filter(Boolean);
                created.forEach(r => state.specialCaseRowRefs.add(r));
                // A New Sales Price on Basic files two cases: Basic on the
                // Basic cell, NFP on the auto New NFP cell, so clicking that
                // NFP cell opens the NFP special-case form.
                if (salesRestatesNfp && basicRow && nfpRow) {
                    state.specialCasePairs.push([basicRow]);
                    state.specialCasePairs.push([nfpRow]);
                } else {
                    state.specialCasePairs.push(created);
                }
            }


            closeModal();
            saveSpecialCases();
            renderActiveSection();
            if (typeof payoutApprovalEntry !== "undefined" && payoutApprovalEntry) {
                closePayoutApprovalModal();
            }
        });
    }

    // -------------------------------------------------------------
    // Special Case Deletion
    // -------------------------------------------------------------
    function deleteSpecialCasePair(rowRef) {
        const pairIdx = state.specialCasePairs.findIndex(pair => pair.includes(rowRef));
        if (pairIdx === -1) return;

        const pair = state.specialCasePairs[pairIdx];
        const rows = state.rawData.sections.basic_nfp.rows;

        // Tell the server outright — omitting it from the next save no longer
        // removes it.
        const scData = (pair.find(Boolean) || {}).specialCaseData;
        if (scData && scData.agent && scData.customer) {
            pendingSpecialCaseDeletes.push({
                agent: scData.agent,
                customer: scData.customer,
                rowKind: scData.rowKind || "all",
            });
        }

        pair.forEach(r => {
            const i = rows.indexOf(r);
            // A folded case gives its place back to the row it restated.
            if (i !== -1) {
                if (r.replacedOriginal) rows.splice(i, 1, r.replacedOriginal);
                else rows.splice(i, 1);
            }
            state.specialCaseRowRefs.delete(r);
        });

        state.specialCasePairs.splice(pairIdx, 1);

        saveSpecialCases();
        renderActiveSection();
    }

    // -------------------------------------------------------------
    // Profit Sharing Modal Handler
    // -------------------------------------------------------------
    const factoryRateModal = document.getElementById("factoryRateModal");
    const factoryAgentName = document.getElementById("factoryAgentName");
    const factoryCustomerName = document.getElementById("factoryCustomerName");
    const factoryPackageType = document.getElementById("factoryPackageType");
    const factorySystemPrice = document.getElementById("factorySystemPrice");
    const factoryNetFloorPrice = document.getElementById("factoryNetFloorPrice");
    const factorySalesPrice = document.getElementById("factorySalesPrice");
    const factoryBasicCommissionRate = document.getElementById("factoryBasicCommissionRate");
    const factoryProfitSharingRate = document.getElementById("factoryProfitSharingRate");
    const factoryTargetLabel = document.getElementById("factoryTargetLabel");
    const factoryFormula = document.getElementById("factoryFormula");
    const previewFactoryComm = document.getElementById("previewFactoryComm");
    const closeFactoryModalBtn = document.getElementById("closeFactoryModalBtn");
    const saveFactoryModalBtn = document.getElementById("saveFactoryModalBtn");

    // Cache of agent -> {tier, oum_name, ogm_name} from the Agent Roles &
    // Hierarchy Data page, via /api/factory-split-hierarchy. Kept client-side
    // only for the preview breakdown below; the actual split that gets paid
    // is always computed server-side in build_commission_pack.py.
    const factorySplitHierarchyCache = new Map();

    async function fetchFactorySplitHierarchy(agent) {
        const key = String(agent || "").trim().toLowerCase();
        if (!key) return { tier: "", oum_name: null, ogm_name: null };
        if (factorySplitHierarchyCache.has(key)) return factorySplitHierarchyCache.get(key);
        try {
            const res = await fetch(`/api/factory-split-hierarchy?agent=${encodeURIComponent(agent)}`);
            const data = await res.json().catch(() => ({}));
            const result = res.ok ? data : { tier: "", oum_name: null, ogm_name: null };
            factorySplitHierarchyCache.set(key, result);
            return result;
        } catch (err) {
            console.error("Error fetching factory split hierarchy:", err);
            return { tier: "", oum_name: null, ogm_name: null };
        }
    }

    function openFactoryRateModal(rowRef, headers, agentName, customerName, target) {
        // Open in every view. The All Agents view used to be refused here
        // because its save was filed under "all"; loadFactoryRates() and
        // saveFactoryRates() now read and write each agent's own bucket.
        if (!factoryRateModal) return;

        const packageIdx = headers.findIndex(h => h.toLowerCase().trim() === "package type" || h.toLowerCase().trim() === "property type" || h.toLowerCase().trim() === "package");
        const systemIdx = headers.findIndex(h => h.toLowerCase().trim() === "system price");
        const nfpIdx = headers.findIndex(h => h.toLowerCase().trim() === "net floor price" || h.toLowerCase().trim() === "netfloor price");
        const salesIdx = headers.findIndex(h => h.toLowerCase().trim() === "sales price" || h.toLowerCase().trim() === "total amount");

        const pkg = packageIdx !== -1 ? String(rowRef[packageIdx] || "").trim() : "Factory";
        const system = systemIdx !== -1 ? parseMoneyValue(rowRef[systemIdx]) : 0;
        const nfp = nfpIdx !== -1 ? parseMoneyValue(rowRef[nfpIdx]) : 0;
        const sales = salesIdx !== -1 ? parseMoneyValue(rowRef[salesIdx]) : 0;
        const baseRate = getFactoryBaseRate(target);
        const rateData = findFactoryRate(agentName, customerName);
        const profitSharing = getFactoryProfitSharingValue(rateData, target);

        state.editingFactoryRate = {
            agent: agentName,
            customer: customerName,
            pkg,
            system,
            nfp,
            sales,
            target,
            hierarchy: null
        };

        factoryAgentName.value = agentName;
        factoryCustomerName.value = customerName;
        factoryPackageType.value = pkg;
        factorySystemPrice.value = system;
        factoryNetFloorPrice.value = nfp;
        factorySalesPrice.value = sales;
        factoryBasicCommissionRate.value = baseRate;
        factoryProfitSharingRate.value = profitSharing === null ? "" : profitSharing;
        factoryTargetLabel.textContent = target === "safwan" ? "Safwan" : "Agent";

        updateFactoryModalCalculations();
        factoryRateModal.classList.remove("hidden");

        // The split only applies to the agent's own rate, never Safwan's.
        if (target === "agent") {
            fetchFactorySplitHierarchy(agentName).then((hierarchy) => {
                if (!state.editingFactoryRate || state.editingFactoryRate.agent !== agentName) return;
                state.editingFactoryRate.hierarchy = hierarchy;
                updateFactoryModalCalculations();
            });
        }
    }

    function closeFactoryModal() {
        state.editingFactoryRate = null;
        if (factoryRateModal) factoryRateModal.classList.add("hidden");
    }

    // Mirrors the confirmed split in build_commission_pack.py's
    // fetch_outsource_basic(): applied to the WHOLE Agent Commission (base +
    // sharing), only once profit sharing is actually set.
    //   OSA -> OUM found:    OSA 70% / OUM 20% / OGM 10%
    //   OSA -> OGM directly: OSA 70% / OGM 10%, 20% unpaid
    //   OSA -> no report:    OSA 70%, 30% unpaid
    //   agent is the OUM:    OUM 20%, 80% unpaid
    function renderFactorySplitBreakdown(fullCommission, sharing, hierarchy) {
        const box = document.getElementById("factorySplitBreakdown");
        if (!box) return;
        if (!hierarchy || sharing <= 0) { box.innerHTML = ""; return; }

        const tier = String(hierarchy.tier || "").toUpperCase();
        const rows = [];
        const row = (label, amount) => rows.push(`
            <div class="preview-row">
                <span>${label}:</span>
                <strong>${formatRM(amount)}</strong>
            </div>`);

        if (tier === "OSA" || tier === "OSA 1" || tier === "OSA1") {
            row("OSA Share (70%)", fullCommission * 0.70);
            if (hierarchy.oum_name) row(`OUM Share (20%) — ${hierarchy.oum_name}`, fullCommission * 0.20);
            if (hierarchy.ogm_name) row(`OGM Share (10%) — ${hierarchy.ogm_name}`, fullCommission * 0.10);
            if (!hierarchy.oum_name && !hierarchy.ogm_name) {
                row("Unallocated (30% — no Reports To on file)", fullCommission * 0.30);
            } else if (!hierarchy.oum_name || !hierarchy.ogm_name) {
                row("Unallocated (20%)", fullCommission * 0.20);
            }
        } else if (tier === "OUM") {
            row("OUM Share (20%)", fullCommission * 0.20);
            row("Unallocated (80%)", fullCommission * 0.80);
        } else {
            box.innerHTML = "";
            return;
        }

        box.innerHTML = rows.join("");
    }

    function updateFactoryModalCalculations() {
        if (!state.editingFactoryRate) return;
        const target = state.editingFactoryRate.target;
        const baseRate = getFactoryBaseRate(target);
        const profitSharing = parseFloat(factoryProfitSharingRate.value) || 0;
        const sales = parseFloat(factorySalesPrice.value) || 0;
        const totalRate = baseRate + profitSharing;
        const commission = sales * (totalRate / 100);

        factoryBasicCommissionRate.value = baseRate;
        factoryFormula.textContent = `${baseRate.toFixed(1)}% base + ${profitSharing}% sharing`;
        previewFactoryComm.textContent = formatRM(commission);

        if (target === "agent") {
            renderFactorySplitBreakdown(commission, profitSharing, state.editingFactoryRate.hierarchy);
        } else {
            const box = document.getElementById("factorySplitBreakdown");
            if (box) box.innerHTML = "";
        }
    }

    if (factoryProfitSharingRate) {
        factoryProfitSharingRate.addEventListener("input", updateFactoryModalCalculations);
    }
    if (closeFactoryModalBtn) closeFactoryModalBtn.addEventListener("click", closeFactoryModal);
    if (saveFactoryModalBtn) {
        saveFactoryModalBtn.addEventListener("click", () => {
            if (!state.editingFactoryRate) return;
            const edit = state.editingFactoryRate;
            const rate = parseFloat(factoryProfitSharingRate.value) || 0;
            let rateData = findFactoryRate(edit.agent, edit.customer);

            if (!rateData) {
                rateData = {
                    agent: edit.agent,
                    customer: edit.customer,
                    pkg: edit.pkg,
                    system: edit.system,
                    nfp: edit.nfp,
                    sales: edit.sales
                };
                state.factoryRates.push(rateData);
            }

            rateData.pkg = edit.pkg;
            rateData.system = edit.system;
            rateData.nfp = edit.nfp;
            rateData.sales = edit.sales;
            if (edit.target === "safwan") {
                rateData.safwan_rate = rate;
            } else {
                rateData.agent_rate = rate;
            }

            closeFactoryModal();
            renderActiveSection();
            saveFactoryRates();
        });
    }

    // -------------------------------------------------------------
    // Account bar (login/admin)
    // -------------------------------------------------------------
    async function initAccountBar() {
        try {
            const res = await fetch("/api/me");
            if (!res.ok) {
                window.location.href = "/login";
                return;
            }
            const me = await res.json();
            state.isAdmin = me.role === "admin";
            const whoami = document.getElementById("accountWhoami");
            if (whoami) whoami.textContent = `${me.username} (${me.role})`;
            const adminLink = document.getElementById("adminLink");
            if (adminLink && me.role === "admin") adminLink.style.display = "flex";
        } catch (err) {
            console.error("Failed to load account info:", err);
        }
    }

    const logoutBtn = document.getElementById("logoutBtn");
    if (logoutBtn) {
        logoutBtn.addEventListener("click", async () => {
            await fetch("/logout", { method: "POST" });
            window.location.href = "/login";
        });
    }

    function getMonthName(monthVal) {
        const MONTH_NAMES = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
        ];
        if (typeof monthVal === "number") {
            return MONTH_NAMES[monthVal - 1] || MONTH_NAMES[0];
        }
        if (!monthVal) return "January";
        const str = String(monthVal).trim();
        if (!isNaN(parseInt(str))) {
            const num = parseInt(str);
            if (num >= 1 && num <= 12) return MONTH_NAMES[num - 1];
        }
        return str.charAt(0).toUpperCase() + str.slice(1);
    }

    // -------------------------------------------------------------
    // Net Floor Price List navigation
    // -------------------------------------------------------------
    // Sends the user to the Data page, on the Net Floor Price section, with
    // the list already open on the same month the report page was showing.
    function goToNfpListPage() {
        const month = String(state.activeMonth || "").padStart(2, "0");
        window.location.href = `/data?section=nfp&showNfpList=1&month=${encodeURIComponent(month)}`;
    }

    // -------------------------------------------------------------
    // Monthly Commission Slip Handler
    // -------------------------------------------------------------
    // The IC on the slip is often the first place a wrong/missing number is
    // noticed, so it is editable in place instead of sending the user to the
    // Data page's roles table. Saves to the same agent_roles record either way.
    // Records the loaded value too, so blurring an untouched field is a no-op.
    function setSlipIcValue(value) {
        const icEl = document.getElementById("slipAgentNric");
        if (!icEl) return;
        icEl.textContent = value || "-";
        icEl.dataset.saved = value || "";
    }

    // The slip prints the canonical full name, but agent_roles.ic_no lives on
    // the hierarchy row keyed by the eeAdmin name (and nicknames). Matching
    // only r.agent == displayed name misses Carol Siow / Siow Sio Chui and
    // anyone else whose Full Name differs. Hidden rows are skipped; a later
    // period that actually has the IC wins over an earlier blank one.
    function roleEffectiveStart(eff) {
        const m = /^(\d{4}-\d{2})/.exec(String(eff || "").trim());
        return m ? m[1] : "";
    }

    function roleAliasKeys(r) {
        const keys = new Set();
        const add = (v) => {
            const k = normalizeAgentKey(v);
            if (k) keys.add(k);
            const canon = normalizeAgentKey(resolveAgentName(v));
            if (canon) keys.add(canon);
        };
        add(r && r.agent);
        add(r && r.full_name);
        String((r && r.nick_name) || "").split(/[/,;]/).forEach(add);
        return keys;
    }

    function findSlipRole(roles, ...names) {
        if (!Array.isArray(roles)) return null;
        const want = new Set();
        names.forEach((n) => {
            const k = normalizeAgentKey(n);
            if (k) want.add(k);
            const canon = normalizeAgentKey(resolveAgentName(n));
            if (canon) want.add(canon);
        });
        if (!want.size) return null;
        const matches = roles.filter((r) => {
            if (!r || r.hidden === true || r.hidden === 1 || r.hidden === "1") return false;
            const aliases = roleAliasKeys(r);
            for (const k of want) {
                if (aliases.has(k)) return true;
            }
            return false;
        });
        if (!matches.length) return null;
        const ids = new Set(matches.map((r) => r.pg_bubble_id).filter(Boolean));
        const related = ids.size
            ? roles.filter((r) => r && !r.hidden && r.pg_bubble_id && ids.has(r.pg_bubble_id))
            : matches;
        const withIc = related.filter((r) => String(r.ic_no || "").trim());
        const pool = withIc.length ? withIc : matches;
        pool.sort((a, b) => roleEffectiveStart(b.effective_from)
            .localeCompare(roleEffectiveStart(a.effective_from)));
        return pool[0];
    }

    function setupSlipIcEditing(resolvedName) {
        const icEl = document.getElementById("slipAgentNric");
        const statusEl = document.getElementById("slipIcStatus");
        if (!icEl) return;
        if (statusEl) { statusEl.textContent = ""; statusEl.className = "slip-ic-status"; }

        icEl.dataset.agent = resolvedName || "";
        icEl.dataset.saved = "";
        if (!state.isAdmin || !resolvedName) {
            icEl.removeAttribute("contenteditable");
            icEl.title = "";
            return;
        }
        icEl.setAttribute("contenteditable", "true");
        icEl.title = "Click to edit — saves when you click away";

        if (icEl.dataset.bound) return;
        icEl.dataset.bound = "true";

        const setStatus = (msg, cls) => {
            if (!statusEl) return;
            statusEl.textContent = msg;
            statusEl.className = "slip-ic-status" + (cls ? " " + cls : "");
        };

        // Enter commits rather than inserting a newline into the slip.
        icEl.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); icEl.blur(); }
            if (e.key === "Escape") { icEl.textContent = icEl.dataset.saved || "-"; icEl.blur(); }
        });

        icEl.addEventListener("focus", () => {
            if (icEl.textContent.trim() === "-") icEl.textContent = "";
            setStatus("", "");
        });

        icEl.addEventListener("blur", async () => {
            const agent = icEl.dataset.agent || "";
            const value = icEl.textContent.replace(/\s+/g, " ").trim();
            icEl.textContent = value || "-";
            if (!agent) return;
            if (value === (icEl.dataset.saved || "")) return;

            setStatus("Saving…", "");
            try {
                const res = await fetch("/api/agent-ic", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ agent, ic_no: value })
                });
                const body = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(body.error || "Save failed");
                icEl.dataset.saved = value;
                rememberAgentIc(value, agent, icEl.dataset.agent, document.getElementById("slipAgentName")?.textContent);
                setStatus("Saved", "ok");
                setTimeout(() => setStatus("", ""), 2500);
            } catch (err) {
                setStatus(err.message || "Save failed", "err");
            }
        });
    }

    function openCommissionSlipModal(agentName) {
        const slipModal = document.getElementById("commissionSlipModal");
        if (!slipModal) return;

        // Show modal immediately
        slipModal.classList.remove("hidden");

        const resolvedName = resolveAgentName(agentName) || agentName;
        document.getElementById("slipAgentName").textContent = resolvedName || "-";
        setSlipIcValue(lookupAgentIc(agentName, resolvedName));
        setupSlipIcEditing(resolvedName);
        fetch("/api/agent-roles")
            .then(res => res.json())
            .then(roles => {
                // IC No comes from the Data page's roles table only — Postgres
                // never carried it as text, and since 2026-09 supplies nothing
                // but agent names. Match any of the row's name aliases, not
                // just the eeAdmin agent field, and prefer a row that has IC.
                const matched = findSlipRole(roles, resolvedName, agentName);
                if (matched) {
                    if (matched.ic_no) {
                        setSlipIcValue(matched.ic_no);
                        rememberAgentIc(matched.ic_no, agentName, resolvedName, matched.agent, matched.full_name, matched.nick_name);
                    }
                    const icEl = document.getElementById("slipAgentNric");
                    if (icEl && matched.agent) icEl.dataset.agent = matched.agent;
                }
            })
            .catch(() => {});
        document.getElementById("slipMonthLabel").textContent = `${getMonthName(state.activeMonth)} ${state.activeYear}`;
        // Today's date until a typed date is loaded for this slip.
        slipNotesState.todayText = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
        slipNotesState.dateSaved = false;
        renderSlipDate("");

        // The slip pays what the Payout Stage filter pays (user, 2026-11-26):
        // the same rows and amounts as the table, and it prints the stage so
        // a printed Advance slip cannot pass for the whole month. Other
        // Commission and referral fees are paid with the balance only.
        const stageAvailable = state.activeSection === "basic_nfp"
            && (parseInt(state.activeMonth) >= 7 || state.filters.payoutStage === "referral");
        const stage = stageAvailable ? (state.filters.payoutStage || "all") : "all";
        const stageLabels = { advance: "Advance RM300", balance: "Balance Payout", referral: "Referral", special_case: "Special Case" };
        // The stage goes in both titles (screen header and printed slip),
        // e.g. "Monthly Commission Slip — Advance RM300".
        const stageSuffix = stageLabels[stage] ? ` — ${stageLabels[stage]}` : "";
        const modalTitleEl = document.getElementById("slipModalTitle");
        if (modalTitleEl) modalTitleEl.textContent = `Monthly Commission Slip${stageSuffix}`;
        const docTitleEl = document.getElementById("slipDocTitle");
        if (docTitleEl) docTitleEl.textContent = `MONTHLY COMMISSION SLIP${stageSuffix.toUpperCase()}`;
        // Advance hides the non-advance extras; Referral shows referral detail
        // without the Basic/Other Commission columns.
        const slipItemsTable = document.getElementById("slipItemsTable");
        if (slipItemsTable) {
            slipItemsTable.classList.toggle("slip-no-extras", stage === "advance");
            slipItemsTable.classList.toggle("slip-referral-only", stage === "referral");
        }
        // ...and calls the price the advance is paid on its Commission Price.
        const salesPriceHead = document.getElementById("slipSalesPriceHead");
        if (salesPriceHead) salesPriceHead.textContent = stage === "advance" ? "Commission Price" : "Sales Price";

        const tableBody = document.getElementById("slipItemsTableBody");
        tableBody.innerHTML = "";
        // Cleared up front so an early return never shows the last agent's.
        const staleDeductionRow = document.getElementById("slipDeductionRow");
        if (staleDeductionRow) staleDeductionRow.style.display = "none";
        slipNotesState.key = null;
        slipNotesState.token++;
        setSlipNotesStatus("", "");
        const staleNotes = document.getElementById("slipNotesContent");
        if (staleNotes) {
            staleNotes.textContent = "No special notes for this period.";
            staleNotes.dataset.saved = "";
            staleNotes.removeAttribute("contenteditable");
        }
        const staleDate = document.getElementById("slipCurrentDate");
        if (staleDate) staleDate.removeAttribute("contenteditable");
        setSlipDateStatus("", "");

        const section = stage === "special_case" ? basicNfpSectionInView() : state.rawData?.sections?.basic_nfp;
        if (!section || !section.rows || !section.headers) {
            tableBody.innerHTML = `<tr><td colspan="11" style="text-align:center; padding:20px; color:#64748b;">No data loaded for ${escapeHtml(resolvedName)}.</td></tr>`;
            return;
        }

        const headers = section.headers;
        const agentIdx = headers.findIndex(h => h.toLowerCase().includes("agent") || h.toLowerCase().includes("salesperson"));
        const custIdx = headers.findIndex(h => h.toLowerCase().includes("customer") || h.toLowerCase().includes("client"));
        const pkgIdx = headers.findIndex(h => h.toLowerCase().includes("package"));
        const sysIdx = headers.findIndex(h => h.toLowerCase().includes("system price"));
        const nfpIdx = headers.findIndex(h => h.toLowerCase().includes("net floor") || h.toLowerCase().includes("netfloor"));
        const salesIdx = headers.findIndex(h => h.toLowerCase().includes("sales price") || h.toLowerCase().includes("cash price") || h.toLowerCase().includes("total amount"));
        const commIdx = headers.findIndex(h => h.toLowerCase().includes("commission type") || h.toLowerCase().trim() === "commission");
        const priceIdx = headers.findIndex(h => h.toLowerCase().includes("commission price") || h.toLowerCase().includes("commission (rm)") || h.toLowerCase().includes("commission amount"));
        const remarksIdx = headers.findIndex(h => h.toLowerCase().includes("remark"));
        const refPersonIdx = headers.findIndex(h => h.toLowerCase().includes("referral person") || h.toLowerCase().includes("referral name"));
        const refRateIdx = headers.findIndex(h => h.toLowerCase().includes("referral rate"));
        const refFeeIdx = headers.findIndex(h => h.toLowerCase().includes("referral fee"));
        const otherCommIdx = headers.findIndex(h => h.toLowerCase().includes("other comm") || h.toLowerCase().trim() === "override");
        const advanceIdx = headers.findIndex(h => h.toLowerCase().includes("rm300") || h.toLowerCase().includes("basic commission (rm"));

        // Same classification and amounts as the table and total cards.
        const stageIdx = payoutStageIndexes(headers);
        const stageFilters = stage === "advance" || stage === "balance" || stage === "referral";
        const rowInStage = (r) => !stageFilters || rowPassesPayoutStage(r, stageIdx, stage);
        const stageAmount = (r, full) => {
            if (stage === "advance") return advanceCappedValue(r, stageIdx, full);
            if (stage === "balance") return balanceRemainderValue(r, stageIdx, full);
            return full;
        };
        const paysExtras = stage !== "advance" && stage !== "referral";

        const parseVal = (v) => {
            if (!v || v === "-") return 0;
            return parseFloat(String(v).replace(/[^0-9.-]/g, "")) || 0;
        };

        const cleanAgent = (s) => String(s || "").replace(/[\*\(\)]/g, "").replace(/\b(senior|executive|ogm|oum|osa)\b/gi, "").toLowerCase().trim();
        const targetClean = cleanAgent(agentName);

        let currentAgent = "";
        const agentRows = [];
        section.rows.forEach(r => {
            const a = agentIdx !== -1 && r[agentIdx] ? String(r[agentIdx]).trim() : "";
            if (a && !a.toLowerCase().includes("total") && !a.toLowerCase().includes("summary")) {
                currentAgent = a;
            }
            const curClean = cleanAgent(currentAgent);
            if (curClean && targetClean && (curClean === targetClean || curClean.includes(targetClean) || targetClean.includes(curClean))) {
                agentRows.push(r);
            }
        });

        // Other Commission belongs to the agent NAMED in the cell -- the
        // "RM 85.00 (Sunny Tan)" sitting on Zulkarnain's row is Sunny Tan's
        // money -- and an OGM's override is a whole column named after them.
        // Same rule the Data page and the summary tables apply, so a slip can
        // never credit the agent whose row merely carries the amount. Scans
        // every row, not just this agent's: the override that belongs to them
        // is by definition written on somebody else's invoice.
        const slipOverrideCols = overrideColumnsByAgent(headers);
        const otherCommCredits = [];
        if (paysExtras && (otherCommIdx !== -1 || slipOverrideCols.length)) {
            let rowAgent = "";
            section.rows.forEach(r => {
                const a = agentIdx !== -1 && r[agentIdx] ? String(r[agentIdx]).trim() : "";
                if (a && !a.toLowerCase().includes("total") && !a.toLowerCase().includes("summary")) rowAgent = a;
                // Under Balance Payout only invoices paying their balance this
                // month carry an override, as in the summary's Other column.
                if (!rowInStage(r)) return;
                const cust = custIdx !== -1 && r[custIdx] ? String(r[custIdx]).trim() : "";
                const custLower = cust.toLowerCase();
                if (!cust || custLower.includes("total") || custLower.includes("summary")) return;
                const credit = (who, amount) => {
                    if (cleanAgent(who) === targetClean) {
                        otherCommCredits.push({ customer: cust, fromAgent: rowAgent, amount });
                    }
                };
                if (otherCommIdx !== -1) creditOtherCommissionCell(r[otherCommIdx], rowAgent, credit);
                slipOverrideCols.forEach(col => {
                    const amount = parseMoneyValue(r[col.idx]);
                    if (amount) credit(col.agent, amount);
                });
            });
        }

        let itemNo = 1;
        let totalCommSum = 0;
        const notesList = [];

        const customerGroups = new Map();
        agentRows.forEach(r => {
            const cust = custIdx !== -1 && r[custIdx] ? String(r[custIdx]).trim() : "(Unknown)";
            const custLower = cust.toLowerCase();
            if (custLower.includes("total") || custLower.includes("summary")) return;
            if (!customerGroups.has(cust)) {
                customerGroups.set(cust, []);
            }
            customerGroups.get(cust).push(r);
        });

        // An OGM sells nothing themselves -- their whole income is the override
        // column on other agents' invoices -- so "no customers" is only really
        // an empty slip when there are no credits to them either.
        if (customerGroups.size === 0 && otherCommCredits.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="11" style="text-align:center; padding:20px; color:#64748b; font-style:italic;">No customer transactions found for ${escapeHtml(resolvedName)} in ${getMonthName(state.activeMonth)} ${state.activeYear}.</td></tr>`;
            document.getElementById("slipTotalComm").textContent = "RM 0.00";
            document.getElementById("slipAmountPayable").textContent = "RM 0.00";
            return;
        }

        customerGroups.forEach((rows, customerName) => {
            const realBasicRow = rows.find(r => commIdx !== -1 && String(r[commIdx]).toLowerCase().includes("basic"));
            let basicRow = realBasicRow || rows[0];
            let nfpRow = rows.find(r => commIdx !== -1 && String(r[commIdx]).toLowerCase().includes("net floor"));

            // Under a stage, each commission line is paid only if its row is
            // in that stage. NFP is never advanced.
            const referralRow = stage === "referral"
                ? rows.find(r => rowInStage(r) && refFeeIdx !== -1 && parseVal(r[refFeeIdx]) > 0)
                : null;
            const basicPays = stage === "referral" ? false
                : !stageFilters || (!!realBasicRow && rowInStage(realBasicRow));
            if (stageFilters && nfpRow && (stage === "advance" || stage === "referral" || !rowInStage(nfpRow))) nfpRow = undefined;

            // Only what this customer's invoice credits to THIS agent. An
            // amount on their row naming someone else is that person's.
            const otherCommVal = otherCommCredits
                .filter(c => c.customer === customerName && cleanAgent(c.fromAgent) === targetClean)
                .reduce((sum, c) => sum + c.amount, 0);

            const refFee = stage === "referral" && referralRow ? parseVal(referralRow[refFeeIdx]) : 0;
            if (!basicPays && !nfpRow && !otherCommVal && !refFee) return;

            const sysPrice = sysIdx !== -1 ? parseVal(basicRow[sysIdx]) : 0;
            const salesPrice = salesIdx !== -1 ? parseVal(basicRow[salesIdx]) : 0;
            const basicCommFull = priceIdx !== -1 ? parseVal(basicRow[priceIdx]) : 0;
            const basicCommVal = basicPays ? stageAmount(basicRow, basicCommFull) : 0;
            const pkg = pkgIdx !== -1 ? String(basicRow[pkgIdx] || "").trim() : "";

            let basicRate = salesPrice > 0 ? ((basicCommFull / salesPrice) * 100) : getDefaultBasicRateForPackage(pkg, agentName);
            if (isNaN(basicRate)) basicRate = 3.0;

            // The RM 300 advance is a flat tranche, not a percentage of the
            // sale, so dividing it by the sales price invents a rate that
            // nobody agreed to (RM 300 on a RM 30k invoice reads as 1.00%,
            // not the 5% the agent is actually on). When the line is paying
            // the advance -- its commission amount matches the Basic
            // Commission (RM300) cell -- the rate column stays blank.
            const advanceVal = advanceIdx !== -1 ? parseVal(basicRow[advanceIdx]) : 0;
            const isAdvanceLine = stage === "advance" || (stage === "all" && advanceVal > 0 && basicCommVal > 0
                && Math.abs(advanceVal - basicCommVal) < 0.005);
            // A balance that is less than the full commission is what is left
            // after an advance paid this month.
            const isBalanceRemainder = stage === "balance" && Math.abs(basicCommVal - basicCommFull) >= 0.005;
            const basicLabel = !basicPays ? "-" : isAdvanceLine ? "Advance" : isBalanceRemainder ? "Balance" : "Basic";

            const remarks = remarksIdx !== -1 && basicRow[remarksIdx] ? String(basicRow[remarksIdx]).trim() : "";
            if (remarks && remarks !== "-") {
                notesList.push(`Item No. ${itemNo} - ${remarks}`);
            }

            // Referral is paid with the balance, so an Advance slip leaves it out.
            const showRef = stage === "referral" ? !!referralRow : paysExtras && basicPays;
            const referralSourceRow = stage === "referral" ? referralRow : basicRow;
            const refPerson = showRef && refPersonIdx !== -1 && referralSourceRow[refPersonIdx] ? String(referralSourceRow[refPersonIdx]).trim() : "-";
            const refRate = showRef && refRateIdx !== -1 ? parseVal(referralSourceRow[refRateIdx]) : 0;
            const displayedRefFee = stage === "referral" ? refFee
                : showRef && refFeeIdx !== -1 ? parseVal(basicRow[refFeeIdx]) : 0;

            totalCommSum += basicCommVal + otherCommVal + (stage === "referral" ? refFee : 0);

            const tr1 = document.createElement("tr");
            tr1.innerHTML = `
                <td style="text-align: center;">${itemNo}</td>
                <td><b>${escapeHtml(customerName)}</b></td>
                <td class="numeric">${sysPrice > 0 ? formatRM(sysPrice) : "-"}</td>
                <td class="numeric">${salesPrice > 0 ? formatRM(salesPrice) : "-"}</td>
                <td style="text-align: center;">${basicLabel}</td>
                <td style="text-align: center;">${!basicPays || isAdvanceLine ? "-" : basicRate.toFixed(2) + "%"}</td>
                <td class="numeric" style="font-weight: 700;">${basicPays ? formatRM(basicCommVal) : "-"}</td>
                <td style="text-align: center;">${escapeHtml(refPerson)}</td>
                <td style="text-align: center;">${refRate > 0 ? refRate.toFixed(1) + "%" : "-"}</td>
                <td class="numeric">${displayedRefFee > 0 ? formatRM(displayedRefFee) : "-"}</td>
                <td class="numeric">${otherCommVal > 0 ? formatRM(otherCommVal) : "-"}</td>
            `;
            tableBody.appendChild(tr1);

            const nfpCommVal = nfpRow && priceIdx !== -1 ? parseVal(nfpRow[priceIdx]) : 0;
            // An advance pays no Net Floor Price commission -- NFP is earned
            // at the balance -- so an advance line has no NFP line under it.
            // Kept only if it does carry an amount: a commission no bigger than
            // the advance reads as an advance line even when the invoice
            // cleared both stages this month, and its NFP is then owed.
            if (nfpRow && !(isAdvanceLine && nfpCommVal === 0)) {
                const nfpVal = nfpIdx !== -1 ? parseVal(nfpRow[nfpIdx]) : 0;
                totalCommSum += nfpCommVal;

                let nfpRateStr = "25.0%";
                if (salesPrice < nfpVal) nfpRateStr = "20.0%";

                const tr2 = document.createElement("tr");
                tr2.style.backgroundColor = "#f8fafc";
                tr2.innerHTML = `
                    <td style="text-align: center;"></td>
                    <td></td>
                    <td class="numeric">${nfpVal > 0 ? formatRM(nfpVal) : "-"}</td>
                    <td class="numeric">${nfpVal > 0 ? formatRM(nfpVal) : "-"}</td>
                    <td style="text-align: center;">Net Floor Price</td>
                    <td style="text-align: center;">${nfpRateStr}</td>
                    <td class="numeric" style="font-weight: 700; color: ${nfpCommVal < 0 ? '#dc2626' : '#0f172a'};">${formatRM(nfpCommVal)}</td>
                    <td style="text-align: center;">-</td>
                    <td style="text-align: center;">-</td>
                    <td style="text-align: center;">-</td>
                    <td style="text-align: center;">-</td>
                `;
                tableBody.appendChild(tr2);
            }

            itemNo++;
        });

        // Overrides earned on OTHER agents' invoices. Those customers are not
        // this agent's, so they get their own line items rather than being
        // folded into a customer group that does not belong to them -- and
        // without these the money would simply vanish from every slip.
        const externalCredits = otherCommCredits.filter(c => cleanAgent(c.fromAgent) !== targetClean);
        externalCredits.forEach(c => {
            totalCommSum += c.amount;
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td style="text-align: center;">${itemNo}</td>
                <td><b>${escapeHtml(c.customer)}</b></td>
                <td class="numeric">-</td>
                <td class="numeric">-</td>
                <td style="text-align: center;">Override from ${escapeHtml(resolveAgentName(c.fromAgent))}</td>
                <td style="text-align: center;">-</td>
                <td class="numeric">-</td>
                <td style="text-align: center;">-</td>
                <td style="text-align: center;">-</td>
                <td class="numeric">-</td>
                <td class="numeric" style="font-weight: 700;">${formatRM(c.amount)}</td>
            `;
            tableBody.appendChild(tr);
            itemNo++;
        });

        if (itemNo === 1) {
            const stageText = stageLabels[stage] ? ` under ${stageLabels[stage]}` : "";
            tableBody.innerHTML = `<tr><td colspan="11" style="text-align:center; padding:20px; color:#64748b; font-style:italic;">Nothing payable for ${escapeHtml(resolvedName)}${escapeHtml(stageText)} in ${getMonthName(state.activeMonth)} ${state.activeYear}.</td></tr>`;
        }

        document.getElementById("slipTotalComm").textContent = formatRM(totalCommSum);

        // Notes start as the ones built from Remarks; notes an admin typed on
        // this slip (same agent, month and stage) replace them once loaded.
        slipNotesState.key = {
            year: String(state.activeYear), month: String(state.activeMonth),
            agent: resolvedName, stage
        };
        slipNotesState.builtLines = notesList.slice();
        slipNotesState.total = totalCommSum;
        slipNotesState.hasSaved = false;
        renderSlipNotes(notesList);
        setupSlipNotesEditing();
        setupSlipDateEditing();
        loadSavedSlipNotes();
    }

    // -------------------------------------------------------------
    // Editable slip date: saved with the slip's notes (same agent, month and
    // Payout Stage). Blank, or today's date typed back, returns to today.
    // -------------------------------------------------------------
    function renderSlipDate(savedText) {
        const el = document.getElementById("slipCurrentDate");
        if (!el) return;
        el.textContent = savedText || slipNotesState.todayText || "-";
        el.dataset.saved = el.textContent;
    }

    function setSlipDateStatus(msg, cls) {
        const el = document.getElementById("slipDateStatus");
        if (!el) return;
        el.textContent = msg;
        el.className = "slip-ic-status" + (cls ? " " + cls : "");
    }

    async function saveSlipDate(text) {
        const key = slipNotesState.key;
        if (!key) return;
        const value = (!text || text === slipNotesState.todayText) ? "" : text;
        if (!value && !slipNotesState.dateSaved) { renderSlipDate(""); return; }
        setSlipDateStatus("Saving…", "");
        try {
            const res = await fetch("/api/slip-notes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...key, slip_date: value })
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || "Save failed");
            slipNotesState.dateSaved = !!value;
            renderSlipDate(value);
            setSlipDateStatus(value ? "Saved" : "Back to today", "ok");
            setTimeout(() => setSlipDateStatus("", ""), 2500);
        } catch (err) {
            setSlipDateStatus(err.message || "Save failed", "err");
        }
    }

    function setupSlipDateEditing() {
        const el = document.getElementById("slipCurrentDate");
        if (!el) return;
        setSlipDateStatus("", "");
        if (!state.isAdmin || !slipNotesState.key) {
            el.removeAttribute("contenteditable");
            el.title = "";
            return;
        }
        el.setAttribute("contenteditable", "true");
        el.title = "Click to edit the date — saves when you click away. Clear it to go back to today.";
        if (el.dataset.bound) return;
        el.dataset.bound = "true";
        el.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); el.blur(); }
            if (e.key === "Escape") { el.textContent = el.dataset.saved || ""; el.blur(); }
        });
        el.addEventListener("blur", () => {
            const text = el.textContent.replace(/\s+/g, " ").trim();
            if (text === (el.dataset.saved || "")) { el.textContent = text; return; }
            saveSlipDate(text);
        });
    }

    // -------------------------------------------------------------
    // Editable slip notes. Saved per agent + month + Payout Stage in the
    // slip_notes table and shown on the slip only -- the table's Remarks are
    // never changed. Clearing the box goes back to the notes from Remarks.
    // -------------------------------------------------------------
    const slipNotesState = { key: null, builtLines: [], total: 0, hasSaved: false, token: 0 };

    function slipNotesLines(text) {
        return String(text || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    }

    function setSlipNotesStatus(msg, cls) {
        const el = document.getElementById("slipNotesStatus");
        if (!el) return;
        el.textContent = msg;
        el.className = "slip-ic-status" + (cls ? " " + cls : "");
    }

    // A Notes line that mentions a deduction carries its amount, e.g.
    // "Deduction RM 200 (panel damage)": those amounts go in a Deduction row
    // under the total and come off Amount Payable.
    function applySlipDeduction(lines) {
        const deductionSum = lines.reduce((sum, note) => sum + slipDeductionAmount(note), 0);
        const deductionRow = document.getElementById("slipDeductionRow");
        if (deductionRow) deductionRow.style.display = deductionSum > 0 ? "" : "none";
        const deductionEl = document.getElementById("slipDeduction");
        if (deductionEl) deductionEl.textContent = `- ${formatRM(deductionSum)}`;
        const payableEl = document.getElementById("slipAmountPayable");
        if (payableEl) payableEl.textContent = formatRM(slipNotesState.total - deductionSum);
    }

    function renderSlipNotes(lines) {
        const el = document.getElementById("slipNotesContent");
        if (el) {
            el.innerHTML = lines.length > 0
                ? lines.map(n => `<div>${escapeHtml(n)}</div>`).join("")
                : "No special notes for this period.";
            el.dataset.saved = lines.join("\n");
        }
        applySlipDeduction(lines);
    }

    async function loadSavedSlipNotes() {
        const key = slipNotesState.key;
        const token = ++slipNotesState.token;
        setSlipNotesStatus("", "");
        try {
            const res = await fetch("/api/slip-notes?" + new URLSearchParams(key).toString());
            const body = await res.json().catch(() => ({}));
            if (token !== slipNotesState.token || !res.ok) return;
            if (body.saved && body.saved.slip_date) {
                slipNotesState.dateSaved = true;
                renderSlipDate(body.saved.slip_date);
            }
            if (body.saved && body.saved.notes) {
                slipNotesState.hasSaved = true;
                renderSlipNotes(slipNotesLines(body.saved.notes));
                setSlipNotesStatus("Edited", "");
            }
        } catch (_) { /* the Remarks notes stay */ }
    }

    async function saveSlipNotes(lines) {
        const key = slipNotesState.key;
        if (!key) return;
        // Typing the Remarks notes back, or clearing the box, removes the
        // saved notes so the slip follows Remarks again.
        const same = lines.join("\n") === slipNotesState.builtLines.join("\n");
        const notes = (!lines.length || same) ? "" : lines.join("\n");
        if (!notes && !slipNotesState.hasSaved) { renderSlipNotes(lines.length ? lines : slipNotesState.builtLines); return; }
        setSlipNotesStatus("Saving…", "");
        try {
            const res = await fetch("/api/slip-notes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...key, notes })
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || "Save failed");
            slipNotesState.hasSaved = !!notes;
            renderSlipNotes(notes ? lines : slipNotesState.builtLines);
            setSlipNotesStatus(notes ? "Saved" : "Back to Remarks", "ok");
            setTimeout(() => setSlipNotesStatus(slipNotesState.hasSaved ? "Edited" : "", ""), 2500);
        } catch (err) {
            setSlipNotesStatus(err.message || "Save failed", "err");
        }
    }

    function setupSlipNotesEditing() {
        const el = document.getElementById("slipNotesContent");
        if (!el) return;
        if (!state.isAdmin) {
            el.removeAttribute("contenteditable");
            el.title = "";
            return;
        }
        el.setAttribute("contenteditable", "true");
        el.title = "Click to edit — one note per line; saves when you click away. Clear it to go back to Remarks.";
        if (el.dataset.bound) return;
        el.dataset.bound = "true";

        el.addEventListener("focus", () => {
            if (!el.dataset.saved) el.textContent = "";
        });
        // The Deduction row and Amount Payable follow the notes as you type.
        el.addEventListener("input", () => applySlipDeduction(slipNotesLines(el.innerText)));
        el.addEventListener("keydown", (e) => {
            if (e.key === "Escape") { renderSlipNotes(slipNotesLines(el.dataset.saved)); el.blur(); }
        });
        el.addEventListener("blur", () => {
            const lines = slipNotesLines(el.innerText);
            if (lines.join("\n") === (el.dataset.saved || "")) {
                renderSlipNotes(lines);
                return;
            }
            saveSlipNotes(lines);
        });
    }

    // The amount a slip note deducts: 0 unless the remark mentions a
    // deduction. Prefers the figures written with "RM"; without one, takes
    // the last number in the remark. Always counted as a positive deduction.
    function slipDeductionAmount(note) {
        const remark = String(note || "").replace(/^Item No\. \d+ - /, "");
        if (!/deduct/i.test(remark)) return 0;
        const toNum = (s) => Math.abs(parseFloat(String(s).replace(/[^0-9.]/g, "")) || 0);
        const rm = remark.match(/RM\s*-?\s*[\d,]+(?:\.\d+)?/gi);
        if (rm) return rm.reduce((sum, s) => sum + toNum(s), 0);
        const nums = remark.match(/\d[\d,]*(?:\.\d+)?/g);
        return nums ? toNum(nums[nums.length - 1]) : 0;
    }

    const closeSlipModalBtn = document.getElementById("closeSlipModalBtn");
    const printSlipBtn = document.getElementById("printSlipBtn");
    const commissionSlipModal = document.getElementById("commissionSlipModal");

    if (closeSlipModalBtn && commissionSlipModal) {
        closeSlipModalBtn.addEventListener("click", () => {
            commissionSlipModal.classList.add("hidden");
        });
        commissionSlipModal.addEventListener("click", (e) => {
            if (e.target === commissionSlipModal) {
                commissionSlipModal.classList.add("hidden");
            }
        });
    }
    if (printSlipBtn) {
        printSlipBtn.addEventListener("click", () => {
            window.print();
        });
    }

    // -------------------------------------------------------------
    // Application Entry Point
    // -------------------------------------------------------------
    loadSavedViewState();
    syncViewControls();
    normalizeActiveSection();
    enforceAnpAgentTypeLock();
    renderSectionTabs();
    initEventListeners();
    renderSectionTotalCards();

    const sessionActive = initUserSession();
    initAccountBar();
    initContestMonths();
    // Load the agent full-name map before the first data render so every table
    // shows canonical full names from the outset.
    initAgentNameMap().finally(() =>
        // The saved referral rates ride along with the first load: the table
        // carries only the resulting fee, so the editor needs them to show a
        // rate back when someone reopens a row.
        loadReferralOverrides().finally(() =>
            invalidateStaleCommissionCacheOnServerRestart().finally(() => fetchData())
        )
    );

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
        const containers = Array.from(document.querySelectorAll(".table-container"))
            .filter(c => c.offsetWidth > 0 && c.offsetHeight > 0 && c.scrollWidth > c.clientWidth);
        if (!containers.length) return;
        let target = containers.find(c => {
            const rect = c.getBoundingClientRect();
            return rect.top < window.innerHeight && rect.bottom > 0;
        }) || containers[0];
        const scrollAmount = e.key === "ArrowLeft" ? -180 : 180;
        target.scrollBy({ left: scrollAmount, behavior: "smooth" });
        e.preventDefault();
    });
});


