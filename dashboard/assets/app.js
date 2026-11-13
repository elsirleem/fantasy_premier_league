/* FPL analytics dashboard — reads ./data/dashboard.json (written by the Python
 * pipeline) and renders five views. No framework, no chart library. */
(function () {
  "use strict";
  var C = window.Charts, h = C.h;
  var fmtInt = C.fmtInt, fmtDec = C.fmtDec, fmtSigned = C.fmtSigned, fmtPrice = C.fmtPrice, fmtCompact = C.fmtCompact;

  var CHIP_SHORT = { wildcard: "WC", freehit: "FH", bboost: "BB", "3xc": "TC", manager: "AM" };
  var CHIP_LONG = { wildcard: "Wildcard", freehit: "Free Hit", bboost: "Bench Boost", "3xc": "Triple Captain", manager: "Assistant Manager" };
  var STATUS = {
    a: { cls: "good", icon: "✓", label: "Available" },
    d: { cls: "warning", icon: "!", label: "Doubtful" },
    i: { cls: "critical", icon: "×", label: "Injured" },
    s: { cls: "serious", icon: "S", label: "Suspended" },
    u: { cls: "critical", icon: "–", label: "Unavailable" },
    n: { cls: "serious", icon: "–", label: "Not eligible" },
  };
  var FDR_WORD = { 1: "very easy", 2: "easy", 3: "medium", 4: "hard", 5: "very hard" };
  var POSITIONS = ["GKP", "DEF", "MID", "FWD"];

  // ---- theme -------------------------------------------------------------
  var root = document.documentElement;
  try { var stored = localStorage.getItem("fpl-theme"); if (stored) root.setAttribute("data-theme", stored); } catch (e) {}
  document.getElementById("theme-toggle").addEventListener("click", function () {
    var dark = root.getAttribute("data-theme") === "dark" ||
      (!root.getAttribute("data-theme") && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var next = dark ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { localStorage.setItem("fpl-theme", next); } catch (e) {}
  });

  // ---- load ----------------------------------------------------------------
  fetch("./data/dashboard.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(init)
    .catch(function (err) {
      document.getElementById("team-name").textContent = "No data yet";
      document.getElementById("manager-sub").textContent =
        "Run the pipeline to generate dashboard/data/dashboard.json, then reload.";
      console.error(err);
    });

  function init(d) {
    renderHeader(d);
    setupTabs(d);
    renderOverview(d, document.getElementById("tab-overview"));
    renderGameweek(d, document.getElementById("tab-gameweek"));
    renderLeagues(d, document.getElementById("tab-leagues"));
    renderMarket(d, document.getElementById("tab-market"));
    renderSeasons(d, document.getElementById("tab-seasons"));
  }

  // ---- shared bits ---------------------------------------------------------
  function panel(title, sub) {
    var p = h("section", { class: "panel" });
    var head = h("div", { class: "panel-head" }, h("div", null, h("h2", { text: title }), sub ? h("p", { class: "panel-sub", text: sub }) : null));
    p.appendChild(head);
    p.head = head;
    return p;
  }
  function tile(label, value, delta, deltaClass, extra) {
    var t = h("div", { class: "stat-tile" },
      h("div", { class: "label", text: label }),
      h("div", { class: "value" }, value),
      delta ? h("div", { class: "delta " + (deltaClass || ""), text: delta }) : null);
    if (extra) t.appendChild(extra);
    return t;
  }
  function statusPill(code) {
    var st = STATUS[code] || STATUS.d;
    return h("span", { class: "status " + st.cls }, h("span", { class: "icon", "aria-hidden": "true", text: st.icon }), st.label);
  }
  function posPill(pos) { return h("span", { class: "pos-pill", text: pos }); }
  function fdrChip(f, compact) {
    var opp = f.opponent + (compact ? (f.is_home ? " (H)" : " (A)") : (f.is_home ? " (H)" : " (A)"));
    return h("span", { class: "fdr fdr-" + f.difficulty, title: "Difficulty " + f.difficulty + " (" + FDR_WORD[f.difficulty] + ")", text: opp });
  }
  function fixtureChips(gwCell) {
    if (!gwCell || !gwCell.fixtures.length) return h("span", { class: "fdr blank", text: "Blank" });
    return h("span", { class: "fdr-stack" }, gwCell.fixtures.map(function (f) { return fdrChip(f, true); }));
  }
  function tableView(headers, rows, numericFrom) {
    var nf = numericFrom === undefined ? 1 : numericFrom;
    return h("details", { class: "table-view" },
      h("summary", { text: "View as table" }),
      h("div", { class: "table-scroll" },
        h("table", { class: "data-table" },
          h("thead", null, h("tr", null, headers.map(function (t, i) { return h("th", { class: i >= nf ? "num" : null, text: t }); }))),
          h("tbody", null, rows.map(function (r) {
            return h("tr", null, r.map(function (c, i) { return h("td", { class: i >= nf ? "num" : null, text: c }); }));
          })))));
  }
  function el(id) { return document.getElementById(id); }

  // ---- header & tabs ---------------------------------------------------------
  function renderHeader(d) {
    var s = d.summary;
    document.title = (s.team_name || "My FPL team") + " · FPL analytics";
    el("eyebrow").textContent = "Fantasy Premier League · " + (d.season || "");
    el("team-name").textContent = s.team_name || "My FPL team";
    var updated = new Date(d.generated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    var sub = el("manager-sub");
    sub.replaceChildren(
      (s.manager_name || "") + " · Gameweek " + d.current_gameweek + " · updated " + updated + " · ",
      h("a", { href: "https://fantasy.premierleague.com/entry/" + encodeURIComponent(d.entry_id) + "/event/" + encodeURIComponent(d.current_gameweek),
               target: "_blank", rel: "noopener", text: "view on FPL" }));
    if (d.is_demo) el("demo-banner").hidden = false;
  }

  function setupTabs(d) {
    var plan = d.gameweek_plan;
    var gwTab = document.querySelector('[data-tab="gameweek"]');
    gwTab.textContent = plan ? "GW" + plan.gameweek + " plan" : "Next gameweek";
    var tabs = [].slice.call(document.querySelectorAll(".tab"));
    function show(name, focus) {
      if (!tabs.some(function (t) { return t.dataset.tab === name; })) name = "overview";
      tabs.forEach(function (t) {
        var on = t.dataset.tab === name;
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
        el("tab-" + t.dataset.tab).hidden = !on;
        if (on && focus) t.focus();
      });
      C.hideTip();
    }
    tabs.forEach(function (t, i) {
      t.addEventListener("click", function () {
        history.replaceState(null, "", "#" + t.dataset.tab);
        show(t.dataset.tab);
      });
      t.addEventListener("keydown", function (ev) {
        if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
        var next = tabs[(i + (ev.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        history.replaceState(null, "", "#" + next.dataset.tab);
        show(next.dataset.tab, true);
      });
    });
    window.addEventListener("hashchange", function () { show(location.hash.slice(1)); });
    show(location.hash.slice(1) || "overview");
  }

  // =====================================================================
  // Overview
  // =====================================================================
  function renderOverview(d, root) {
    var s = d.summary, trend = d.rank_trend || [];
    var last = trend[trend.length - 1] || {};
    var vsAvg = last.average_points !== null && last.average_points !== undefined ? s.gameweek_points - last.average_points : null;
    var rankDelta = s.rank_change_last_gw;

    var spPoints = h("div"), spRank = h("div");
    var grid = h("div", { class: "stat-grid" },
      tile("Gameweek " + s.current_gameweek + " points", fmtInt(s.gameweek_points),
           vsAvg === null ? null : fmtSigned(vsAvg) + " vs the average (" + fmtInt(last.average_points) + ")",
           vsAvg === null ? "" : vsAvg >= 0 ? "good" : "bad", spPoints),
      tile("Overall rank", fmtInt(s.overall_rank),
           rankDelta === undefined ? null : (rankDelta >= 0 ? "▲ " : "▼ ") + fmtInt(Math.abs(rankDelta)) + " places this gameweek",
           rankDelta >= 0 ? "good" : "bad", spRank),
      tile("Total points", fmtInt(s.total_points),
           d.seasons && d.seasons.current && d.seasons.current.top_percent !== null
             ? "Top " + fmtDec(d.seasons.current.top_percent, 1) + "% of " + fmtCompact(d.total_players) + " managers" : null),
      tile("Team value", fmtPrice(s.team_value), fmtPrice(s.bank) + " in the bank"),
      tile("Bench points", fmtInt(s.total_bench_points_wasted),
           fmtDec(s.total_bench_points_wasted / Math.max(1, trend.length), 1) + " per gameweek left on the bench"),
      tile("Best gameweek", h("span", null, fmtInt(s.best_gameweek.points), " ", h("small", { text: "pts · GW" + s.best_gameweek.gw })),
           "Worst: " + s.worst_gameweek.points + " pts in GW" + s.worst_gameweek.gw)
    );
    root.appendChild(grid);
    C.sparkline(spPoints, trend.map(function (r) { return r.points; }));
    C.sparkline(spRank, trend.map(function (r) { return r.overall_rank; }), { invert: true, log: true });

    // gameweek points vs average
    var p1 = panel("Gameweek points vs. the average",
      "Your score each gameweek (columns) against the game-wide average manager (marker). Chips played are tagged under the gameweek.");
    p1.appendChild(C.legend([
      { label: "Your points", color: "var(--series-1)" },
      { label: "Average manager", color: "var(--text-primary)", type: "line" },
    ]));
    var c1 = h("div");
    p1.appendChild(c1);
    C.columnChart(c1, {
      x: trend.map(function (r) { return r.gameweek; }), xLabel: function (g) { return "GW" + g; },
      values: trend.map(function (r) { return r.points; }), color: "var(--series-1)",
      refValues: trend.map(function (r) { return r.average_points; }),
      annotations: trend.map(function (r) { return r.chip ? CHIP_SHORT[r.chip] || r.chip : null; }),
      height: 250, labelMax: true, ariaLabel: "Gameweek points versus the average manager",
      tooltip: function (i) {
        var r = trend[i];
        var rows = [{ value: fmtInt(r.points) + " pts", label: "you", key: "var(--series-1)", keyType: "rect" }];
        if (r.average_points !== null && r.average_points !== undefined) rows.push({ value: fmtInt(r.average_points) + " pts", label: "average", key: "var(--text-primary)" });
        if (r.highest_points) rows.push({ value: fmtInt(r.highest_points) + " pts", label: "top score" });
        rows.push({ value: fmtInt(r.bench_points), label: "on your bench" });
        if (r.transfer_cost) rows.push({ value: MINUS() + r.transfer_cost, label: "transfer hit" });
        return C.tipContent("Gameweek " + r.gameweek + (r.chip ? " · " + (CHIP_LONG[r.chip] || r.chip) : ""), rows);
      },
    });
    p1.appendChild(tableView(["Gameweek", "Points", "Average", "Top score", "Bench", "Chip"], trend.map(function (r) {
      return ["GW" + r.gameweek, fmtInt(r.points), fmtInt(r.average_points), fmtInt(r.highest_points), fmtInt(r.bench_points), r.chip ? CHIP_LONG[r.chip] || r.chip : "—"];
    })));
    root.appendChild(p1);

    // rank + bench
    var row = h("div", { class: "grid-2" });
    var p2 = panel("Overall rank", "Higher on the chart is better. Log scale, so climbing from 2M to 1M looks as big as 200K to 100K.");
    var c2 = h("div");
    p2.appendChild(c2);
    C.lineChart(c2, {
      x: trend.map(function (r) { return r.gameweek; }), xLabel: function (g) { return "GW" + g; },
      series: [{ id: "rank", name: "Overall rank", values: trend.map(function (r) { return r.overall_rank; }), color: "var(--series-1)",
                 endLabel: fmtCompact(s.overall_rank) }],
      yLog: true, yInvert: true, height: 230, ariaLabel: "Overall rank by gameweek",
      tooltipTitle: function (i) { return "Gameweek " + trend[i].gameweek; },
      tooltipRows: function (i) {
        var r = trend[i], prev = trend[i - 1];
        var rows = [{ value: fmtInt(r.overall_rank), label: "overall rank", key: "var(--series-1)" }];
        if (prev) {
          var ch = prev.overall_rank - r.overall_rank;
          rows.push({ value: (ch >= 0 ? "▲ " : "▼ ") + fmtInt(Math.abs(ch)), label: ch >= 0 ? "places climbed" : "places dropped" });
        }
        rows.push({ value: fmtInt(r.points) + " pts", label: "that gameweek" });
        return rows;
      },
    });
    p2.appendChild(tableView(["Gameweek", "Overall rank", "Points"], trend.map(function (r) {
      return ["GW" + r.gameweek, fmtInt(r.overall_rank), fmtInt(r.points)];
    })));
    var p3 = panel("Points left on the bench", "What your four substitutes scored and didn’t count (auto-subs excluded).");
    var c3 = h("div");
    p3.appendChild(c3);
    var bench = d.bench_waste || [];
    C.columnChart(c3, {
      x: bench.map(function (r) { return r.gameweek; }), xLabel: function (g) { return "GW" + g; },
      values: bench.map(function (r) { return r.bench_points; }), color: "var(--series-2)", height: 230, labelMax: true,
      ariaLabel: "Bench points by gameweek",
      tooltip: function (i) {
        var r = bench[i];
        return C.tipContent("Gameweek " + r.gameweek, [
          { value: fmtInt(r.bench_points) + " pts", label: "on the bench", key: "var(--series-2)", keyType: "rect" },
          { value: fmtInt(r.cumulative_bench_points) + " pts", label: "season total so far" }]);
      },
    });
    p3.appendChild(tableView(["Gameweek", "Bench points", "Season total"], bench.map(function (r) {
      return ["GW" + r.gameweek, fmtInt(r.bench_points), fmtInt(r.cumulative_bench_points)];
    })));
    row.appendChild(p2); row.appendChild(p3);
    root.appendChild(row);

    // squad pitch
    var sq = d.current_squad;
    var hasPts = sq.starting_xi.length && sq.starting_xi[0].gw_points !== undefined;
    var p4 = panel("Gameweek " + d.current_gameweek + " squad",
      hasPts ? "Points each player scored (captain’s shown before doubling)." : "Your most recent starting XI and bench.");
    p4.appendChild(pitch(sq.starting_xi, sq.bench, function (p) {
      return {
        name: p.web_name, team: p.team_short || p.team_name,
        badge: p.role === "Captain" ? "c" : p.role === "Vice-Captain" ? "v" : null,
        value: hasPts ? p.gw_points : fmtPrice(p.price_m), unit: hasPts ? "pts" : "",
      };
    }));
    root.appendChild(p4);
  }

  function MINUS() { return "−"; }

  function pitch(xi, bench, describe, extra) {
    var wrap = h("div");
    var field = h("div", { class: "pitch" });
    POSITIONS.forEach(function (pos) {
      var line = xi.filter(function (p) { return p.position === pos; });
      if (!line.length) return;
      field.appendChild(h("div", { class: "pitch-row" }, line.map(function (p) { return pCard(describe(p), extra && extra(p)); })));
    });
    wrap.appendChild(field);
    if (bench && bench.length) {
      wrap.appendChild(h("div", { class: "bench-strip" }, h("span", { class: "bench-title", text: "Bench" }),
        bench.map(function (p) { return pCard(describe(p), extra && extra(p)); })));
    }
    return wrap;
  }
  function pCard(info, extraNode) {
    return h("div", { class: "p-card" + (info.badge === "c" ? " cap" : "") },
      info.badge ? h("span", { class: "badge " + info.badge, "aria-label": info.badge === "c" ? "Captain" : "Vice-captain", text: info.badge.toUpperCase() }) : null,
      h("div", { class: "nm", text: info.name }),
      h("div", { class: "tm", text: info.team }),
      h("div", { class: "pts" }, String(info.value), info.unit ? h("small", { text: " " + info.unit }) : null),
      extraNode ? h("div", { class: "fx" }, extraNode) : null);
  }

  // =====================================================================
  // Next gameweek: captaincy, lineup, transfers, fixtures
  // =====================================================================
  function renderGameweek(d, root) {
    var plan = d.gameweek_plan;
    if (!plan) {
      root.appendChild(panel("Season complete", "There are no more deadlines this season — the plan returns when next season’s fixtures are published."));
      return;
    }
    var gw = plan.gameweek;
    var horizon = plan.horizon_gameweeks || [];
    var hzLabel = horizon.length ? "GW" + horizon[0] + "–" + horizon[horizon.length - 1] : "";
    var byId = {};
    plan.captaincy.forEach(function (p) { byId[p.id] = p; });

    // tiles
    var dl = plan.deadline_time ? new Date(plan.deadline_time) : null;
    var grid = h("div", { class: "stat-grid" },
      tile("GW" + gw + " deadline",
           dl ? dl.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "—",
           dl ? dl.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) + " · " + untilText(dl) : null),
      tile("Free transfers", plan.free_transfers === null ? "Unlimited" : String(plan.free_transfers),
           plan.free_transfers === null ? "pre-season" : "estimated · you can bank up to " + plan.max_banked_free_transfers),
      tile("In the bank", fmtPrice(plan.bank_m), plan.pending_transfers.length ? "after this week’s transfers" : "money to spend"),
      tile("Chips left", plan.chips_available.length ? h("span", { style: { "font-size": "17px" }, text: plan.chips_available.map(function (c) { return c.label; }).join(", ") }) : "None",
           plan.chips_available.length ? "until GW" + plan.chips_available[0].until_gw : "all played this half"),
      tile("Suggested XI projection", h("span", null, fmtDec(plan.lineup.xp_total, 1), " ", h("small", { text: "xP" })),
           plan.lineup.formation + " · captain’s points doubled")
    );
    root.appendChild(grid);

    // captaincy + lineup
    var row = h("div", { class: "grid-2-wide" });
    var cap = panel("Captain pick",
      "Projected points (xP) for GW" + gw + ", ranked across your squad. The suggested captain is highlighted; your captain doubles whatever he scores.");
    var maxXp = Math.max.apply(null, plan.captaincy.map(function (p) { return p.xp_next; }).concat([1]));
    var list = h("div", { class: "meter-list", role: "list" });
    plan.captaincy.forEach(function (p) {
      var cls = "meter-row" + (p.suggested_role === "C" ? " emph" : p.suggested_role === "V" ? " second" : "") + (p.in_suggested_xi ? "" : " benched");
      var gwCell = p.fixtures[0];
      var r = h("div", { class: cls, role: "listitem", tabindex: "0" },
        h("div", { class: "who" },
          h("div", { class: "name" },
            h("span", { class: "n", text: p.web_name }),
            p.suggested_role ? h("span", { class: "badge " + p.suggested_role.toLowerCase(), "aria-label": p.suggested_role === "C" ? "Suggested captain" : "Suggested vice-captain", text: p.suggested_role }) : null,
            p.was_captain ? h("span", { class: "badge was", title: "Your GW" + d.current_gameweek + " captain", "aria-label": "Your last captain", text: "C" }) : null),
          h("div", { class: "meta" }, posPill(p.position), p.team_short, fixtureChips(gwCell),
            p.availability < 1 ? statusPill(p.status === "a" ? "d" : p.status) : null,
            p.in_suggested_xi ? null : h("span", { text: "bench" }))),
        h("div", { class: "track" }, h("div", { class: "bar", style: { width: (p.xp_next / maxXp * 100).toFixed(1) + "%" } })),
        h("div", { class: "val", text: fmtDec(p.xp_next, 1) }));
      var tipFor = function () {
        var rows = [
          { value: fmtDec(p.xp_next, 2) + " xP", label: "GW" + gw + " projection", key: "var(--series-1)", keyType: "rect" },
          { value: fmtDec(p.xp_next * 2, 1) + " xP", label: "as captain" },
          { value: p.fpl_ep_next === null ? "—" : fmtDec(p.fpl_ep_next, 1), label: "FPL’s own estimate" },
          { value: fmtDec(p.form, 1), label: "form" },
          { value: Math.round(p.start_rate * 100) + "%", label: "games started" },
          { value: Math.round(p.availability * 100) + "%", label: "chance of playing" },
          { value: fmtDec(p.xp_horizon, 1) + " xP", label: hzLabel },
        ];
        return C.tipContent(p.web_name + " · " + p.team_short, rows, p.news || null);
      };
      r.addEventListener("pointermove", function (ev) { C.showTip(ev.clientX, ev.clientY, tipFor()); });
      r.addEventListener("pointerleave", C.hideTip);
      r.addEventListener("focus", function () { C.showTipAt(r, tipFor()); });
      r.addEventListener("blur", C.hideTip);
      list.appendChild(r);
    });
    var top = plan.captaincy.filter(function (p) { return p.in_suggested_xi; });
    var close = top.filter(function (p) { return top.length && top[0].xp_next - p.xp_next <= 0.5; });
    if (close.length > 1) {
      cap.appendChild(h("div", { class: "verdict", style: { "margin-bottom": "12px" } },
        h("strong", { text: "Close call. " }),
        close.map(function (p) { return p.web_name; }).join(", ").replace(/, ([^,]*)$/, " and $1") +
        " are within " + fmtDec(top[0].xp_next - close[close.length - 1].xp_next, 1) +
        " xP of each other — well inside the model’s margin of error. Favour the higher ceiling (attackers haul bigger) or the safer minutes."));
    }
    cap.appendChild(list);
    var note = h("p", { class: "panel-note" });
    note.append("Badges: ", h("span", { class: "badge c", text: "C" }), " suggested captain · ",
      h("span", { class: "badge v", text: "V" }), " vice · ", h("span", { class: "badge was", text: "C" }),
      " your GW" + d.current_gameweek + " captain.");
    var tc = plan.chips_available.filter(function (c) { return c.name === "3xc"; })[0];
    if (tc) note.append(" Triple Captain is still available (until GW" + tc.until_gw + ") — it’s worth most in a double gameweek.");
    cap.appendChild(note);

    var lu = panel("Suggested lineup", "Best legal XI by projected points, bench ordered for auto-subs (keeper first).");
    var lineupRows = plan.lineup.starting_xi.map(function (id) { return byId[id]; }).filter(Boolean);
    var benchRows = plan.lineup.bench.map(function (id) { return byId[id]; }).filter(Boolean);
    lu.appendChild(pitch(lineupRows, benchRows, function (p) {
      return { name: p.web_name, team: p.team_short, badge: p.suggested_role ? p.suggested_role.toLowerCase() : null,
               value: fmtDec(p.xp_next, 1), unit: "xP" };
    }, function (p) { return fixtureChips(p.fixtures[0]); }));
    row.appendChild(cap); row.appendChild(lu);
    root.appendChild(row);

    root.appendChild(transferPlanner(plan, hzLabel));
    root.appendChild(fixtureTicker(plan));
    root.appendChild(modelNotes(plan));
  }

  function untilText(date) {
    var ms = date - Date.now();
    if (ms <= 0) return "passed — data is stale";
    var hours = Math.floor(ms / 36e5), days = Math.floor(hours / 24);
    if (days >= 2) return "in " + days + " days";
    if (days === 1) return "in 1 day " + (hours % 24) + "h";
    return "in " + hours + "h " + Math.floor((ms % 36e5) / 6e4) + "m";
  }

  // ---- transfer planner -------------------------------------------------------
  // A hit isn't "this move or nothing" but "pay 4 now, or wait for a free transfer":
  // the first move past your bank waits one week, the next two, ... so a hit is only
  // worth it if the xP gained in those weeks beats its cost (mirrors transfers.hit_worth_it).
  function weeksEarly(i, free) { return i - free + 1; }
  function earlyGain(m, weeks) {
    if (!m.in.xp_by_gw || !m.out.xp_by_gw) return m.gain;
    var g = 0;
    for (var k = 0; k < weeks && k < m.in.xp_by_gw.length; k++) g += m.in.xp_by_gw[k] - m.out.xp_by_gw[k];
    return g;
  }
  function evaluatePlan(moves, ft, plan) {
    var free = ft === null ? Infinity : ft;
    var atCap = ft !== null && ft >= plan.max_banked_free_transfers;
    var out = [], used = 0;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], isFree = i < free;
      var worth = isFree ? m.gain >= (atCap && i === 0 ? 0.05 : plan.roll_threshold)
                         : earlyGain(m, weeksEarly(i, free)) > plan.hit_cost;
      if (!worth) break;
      out.push(m);
      used++;
    }
    var hits = Math.max(0, used - (free === Infinity ? used : free));
    var net = out.reduce(function (a, m) { return a + m.gain; }, 0) - hits * plan.hit_cost;
    return { recommended: used, hits: hits, net: net, free: free, atCap: atCap };
  }
  function gwSpan(plan, weeks) {
    var g0 = plan.gameweek, g1 = plan.gameweek + weeks - 1;
    return weeks <= 1 ? "GW" + g0 : "GW" + g0 + "–" + g1;
  }

  function transferPlanner(plan, hzLabel) {
    var p = panel("Transfer planner",
      "Like-for-like swaps ranked by projected points gained over " + hzLabel + ", within your bank and the three-per-club rule. Each move assumes the ones above it.");
    var moves = plan.transfer_plan || [];
    var ft = plan.free_transfers;

    var out = h("output", { "aria-live": "polite" });
    var minus = h("button", { type: "button", "aria-label": "One fewer free transfer", text: "−" });
    var plus = h("button", { type: "button", "aria-label": "One more free transfer", text: "+" });
    var controls = h("div", { class: "planner-controls" },
      h("span", { class: "control-label" }, "Free transfers", h("span", { class: "stepper" }, minus, out, plus)),
      h("span", { class: "control-label", text: "Bank " + fmtPrice(plan.bank_m) }),
      h("span", { class: "control-label muted", text: ft === null ? "Pre-season: transfers are unlimited" : "Estimated from your transfer history — adjust if it’s off" }));
    p.appendChild(controls);
    if (plan.pending_transfers.length) {
      p.appendChild(h("p", { class: "panel-note", style: { "margin-top": "-6px", "margin-bottom": "12px" },
        text: "Already made for GW" + plan.gameweek + ": " + plan.pending_transfers.map(function (t) { return t.out + " → " + t.in; }).join(", ") + ". Projections use your updated squad." }));
    }
    var verdict = h("div", { class: "verdict", role: "status" });
    var list = h("div", { class: "moves" });
    p.appendChild(verdict);
    p.appendChild(list);

    var scaleMax = Math.max.apply(null, moves.map(function (m) { return Math.max(m.in.xp_horizon, m.out.xp_horizon); }).concat([1]));
    var wildcard = plan.chips_available.some(function (c) { return c.name === "wildcard"; });

    function draw(nFree) {
      out.textContent = nFree === null ? "∞" : String(nFree);
      minus.disabled = nFree === null || nFree <= 0;
      plus.disabled = nFree === null || nFree >= plan.max_banked_free_transfers;
      var ev = evaluatePlan(moves, nFree, plan);

      // verdict
      verdict.replaceChildren();
      if (!moves.length) {
        verdict.append(h("strong", { text: "No upgrade found." }), " Nothing affordable projects better than your current players over " + hzLabel + ".");
      } else if (ev.recommended === 0) {
        var best = moves[0];
        if (nFree === 0 || nFree === null) {
          verdict.append(h("strong", { text: "Hold." }), " The best move (" + best.out.web_name + " → " + best.in.web_name + ", " + fmtSigned(best.gain, 1) + " xP) doesn’t beat a −" + plan.hit_cost + " hit.");
        } else {
          verdict.append(h("strong", { text: "Roll the transfer." }), " The best move only gains " + fmtSigned(best.gain, 1) + " xP — bank it and start GW" + (plan.gameweek + 1) + " with " + Math.min(plan.max_banked_free_transfers, nFree + 1) + ".");
        }
      } else {
        var freeUsed = ev.recommended - ev.hits;
        var txt = "Make " + ev.recommended + " transfer" + (ev.recommended === 1 ? "" : "s") + ": ";
        txt += (nFree === null ? "all free" : freeUsed + " free") + (ev.hits ? " + " + ev.hits + " hit" + (ev.hits === 1 ? "" : "s") + " (−" + ev.hits * plan.hit_cost + ")" : "");
        verdict.append(h("strong", { text: txt }), " → " + fmtSigned(ev.net, 1) + " xP net over " + hzLabel + ".");
        var small = [];
        if (nFree !== null && !ev.hits) {
          var left = nFree - ev.recommended;
          small.push("You’d carry " + Math.min(plan.max_banked_free_transfers, left + 1) + " free transfer" + (left + 1 === 1 ? "" : "s") + " into GW" + (plan.gameweek + 1) + ".");
        }
        if (ev.hits >= 2 && wildcard) small.push("With " + ev.hits + " hits on the table, your Wildcard (available until GW" + plan.chips_available.filter(function (c) { return c.name === "wildcard"; })[0].until_gw + ") may be the cheaper route.");
        var skipped = moves.length - ev.recommended;
        if (skipped > 0 && nFree !== null && ev.recommended >= nFree) {
          small.push((skipped === 1 ? "The next move isn’t" : "The other " + skipped + " moves aren’t") +
            " worth −" + plan.hit_cost + " now: " + (skipped === 1 ? "it gains" : "each gains") +
            " less than " + plan.hit_cost + " xP before a free transfer would come round for " + (skipped === 1 ? "it" : "them") + ". Queue them for next week.");
        }
        if (small.length) verdict.appendChild(h("div", { class: "small", text: small.join(" ") }));
      }

      // moves
      list.replaceChildren();
      moves.forEach(function (m, i) {
        var rec = i < ev.recommended;
        var isFree = i < (nFree === null ? Infinity : nFree);
        var tag = rec ? (isFree ? h("span", { class: "tag solid", text: "Free" }) : h("span", { class: "tag solid", text: "−" + plan.hit_cost + " hit" }))
                      : h("span", { class: "tag", text: isFree ? "Optional" : "Wait" });
        var early = null;
        if (!isFree) {
          // a skipped move would be the next extra transfer after the recommended hits
          var wk = rec ? weeksEarly(i, nFree) : ev.hits + 1;
          early = h("div", { class: "muted", style: { "font-size": "11px", "margin-top": "3px" },
            text: fmtSigned(earlyGain(m, wk), 1) + " in " + gwSpan(plan, wk) });
        }
        var pos = function (v) { return (v / scaleMax * 100).toFixed(1) + "%"; };
        var lo = Math.min(m.out.xp_horizon, m.in.xp_horizon), hi = Math.max(m.out.xp_horizon, m.in.xp_horizon);
        list.appendChild(h("div", { class: "move" + (rec ? " rec" : " skip") },
          h("div", { class: "step", text: String(m.step) }),
          h("div", { class: "swap" },
            h("div", { class: "line" }, h("span", { class: "dir", text: "OUT" }), h("span", { class: "nm", text: m.out.web_name }),
              h("span", { class: "meta", text: m.out.position + " · " + m.out.team_short + " · sell " + fmtPrice(m.out.selling_price_m) })),
            h("div", { class: "line" }, h("span", { class: "dir", text: "IN" }), h("span", { class: "nm", text: m.in.web_name }),
              h("span", { class: "meta", text: m.in.team_short + " · " + fmtPrice(m.in.price_m) + (m.in.selected_by_percent !== null ? " · " + fmtDec(m.in.selected_by_percent, 1) + "% owned" : "") })),
            m.alternatives && m.alternatives.length ? h("div", { class: "alts", text: "Also: " + m.alternatives.map(function (a) {
              return a.web_name + " (" + a.team_short + ", " + fmtPrice(a.price_m) + ", " + fmtSigned(a.gain, 1) + ")";
            }).join(" · ") }) : null),
          h("div", { class: "dumbbell", role: "img", "aria-label": m.out.web_name + " " + fmtDec(m.out.xp_horizon, 1) + " xP to " + m.in.web_name + " " + fmtDec(m.in.xp_horizon, 1) + " xP" },
            h("div", { class: "rail" }),
            h("div", { class: "span", style: { left: pos(lo), width: "calc(" + pos(hi) + " - " + pos(lo) + ")" } }),
            h("div", { class: "pt out", style: { left: pos(m.out.xp_horizon) } }),
            h("div", { class: "pt in", style: { left: pos(m.in.xp_horizon) } }),
            h("div", { class: "lbl", style: { left: pos(m.out.xp_horizon) }, text: fmtDec(m.out.xp_horizon, 1) }),
            h("div", { class: "lbl", style: { left: pos(m.in.xp_horizon) }, text: fmtDec(m.in.xp_horizon, 1) })),
          h("div", { class: "gain" }, h("div", { class: "g", text: fmtSigned(m.gain, 1) }), h("div", { class: "t" }, tag), early)));
      });
    }
    var current = ft;
    minus.addEventListener("click", function () { current = Math.max(0, current - 1); draw(current); });
    plus.addEventListener("click", function () { current = Math.min(plan.max_banked_free_transfers, current + 1); draw(current); });
    draw(current);

    p.appendChild(h("div", { class: "legend", style: { "margin-top": "12px" } },
      h("span", { class: "key" }, h("span", { class: "dot", style: { background: "var(--context-1)" } }), "Player out: xP " + hzLabel),
      h("span", { class: "key" }, h("span", { class: "dot", style: { background: "var(--series-1)" } }), "Player in: xP " + hzLabel)));
    p.appendChild(h("p", { class: "panel-note", text: "A free transfer is suggested when it gains at least " + fmtDec(plan.roll_threshold, 1) +
      " xP over the window (otherwise rolling it is worth more). A hit is only suggested when the points it gains before a free transfer would come round " +
      "(one week for the first extra move, two for the next…) beat the " + plan.hit_cost + "-point cost — shown under each extra move." }));
    return p;
  }

  // ---- fixture ticker ----------------------------------------------------------
  function fixtureTicker(plan) {
    var t = plan.fixture_ticker;
    var p = panel("Fixture difficulty, next " + t.gameweeks.length + " gameweeks",
      "Every club’s run, easiest first (FPL’s difficulty ratings; a blank counts as hardest, a double as a bonus).");
    var mode = "all";
    var filters = h("div", { class: "filter-row" }, h("span", { class: "filter-label", text: "Show" }));
    var body = h("div", { class: "table-scroll" });
    [["all", "All clubs"], ["own", "Your clubs"]].forEach(function (f) {
      var b = h("button", { class: "seg", type: "button", "aria-pressed": f[0] === mode ? "true" : "false", text: f[1] });
      b.addEventListener("click", function () {
        mode = f[0];
        [].forEach.call(filters.querySelectorAll(".seg"), function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        draw();
      });
      filters.appendChild(b);
    });
    p.appendChild(filters);
    var legendRow = h("div", { class: "fdr-legend", style: { "margin-bottom": "10px" } },
      h("span", { text: "Easier" }), [1, 2, 3, 4, 5].map(function (k) { return h("span", { class: "fdr fdr-" + k, text: String(k) }); }),
      h("span", { text: "Harder" }), h("span", { style: { "margin-left": "14px" } },
        h("span", { style: { display: "inline-block", width: "7px", height: "7px", "border-radius": "50%", background: "var(--series-2)", "margin-right": "6px" } }), "in your squad"));
    p.appendChild(legendRow);
    p.appendChild(body);

    function draw() {
      var rows = t.teams.filter(function (r) { return mode === "all" || r.in_squad; });
      var table = h("table", { class: "ticker" },
        h("thead", null, h("tr", null, h("th", { class: "team-h", text: "Club" }),
          t.gameweeks.map(function (g) { return h("th", { text: "GW" + g }); }), h("th", { class: "num", text: "Avg" }))),
        h("tbody", null, rows.map(function (r) {
          return h("tr", { class: r.in_squad ? "own-row" : null },
            h("td", { class: "team" }, r.short_name, r.in_squad ? h("span", { class: "own", title: "In your squad", "aria-label": "in your squad" }) : null),
            r.gameweeks.map(function (cell) {
              var fx = cell.fixtures;
              var label = fx.length ? fx.map(function (f) { return f.opponent + (f.is_home ? " at home" : " away") + ", difficulty " + f.difficulty; }).join("; ") : "blank gameweek";
              var td = h("td", { class: "cell", "aria-label": "GW" + cell.gw + ": " + label },
                fx.length ? h("div", { class: "in" }, fx.map(function (f) {
                  return h("span", { class: "fdr fdr-" + f.difficulty + (fx.length > 1 ? " half" : ""), text: f.opponent + (f.is_home ? " (H)" : " (A)") });
                })) : h("span", { class: "fdr blank", style: { width: "100%", height: "100%" }, text: "—" }));
              td.addEventListener("pointermove", function (ev) {
                C.showTip(ev.clientX, ev.clientY, C.tipContent(r.team + " · GW" + cell.gw, fx.length ? fx.map(function (f) {
                  return { value: f.opponent + (f.is_home ? " (H)" : " (A)"), label: "difficulty " + f.difficulty + " — " + FDR_WORD[f.difficulty],
                           key: "var(--fdr-" + f.difficulty + ")", keyType: "rect" };
                }) : [{ value: "Blank", label: "no fixture" }]));
              });
              td.addEventListener("pointerleave", C.hideTip);
              return td;
            }),
            h("td", { class: "avg", text: fmtDec(r.avg_difficulty, 1) }));
        })));
      body.replaceChildren(table);
    }
    draw();
    return p;
  }

  function modelNotes(plan) {
    var m = plan.model;
    var p = panel("How the projections work");
    var fdr = m.fdr_factor;
    p.appendChild(h("details", { class: "table-view" }, h("summary", { text: "Show the model" }),
      h("div", { style: { "font-size": "13.5px", color: "var(--text-secondary)", "max-width": "78ch" } },
        h("p", null, h("strong", { text: "xP = base rate × start rate × availability × fixture factor" }), ", summed over a gameweek’s fixtures (a blank scores 0, a double counts twice)."),
        h("ul", null,
          h("li", { text: "Base rate: " + Math.round(m.form_weight * 100) + "% recent form + " + Math.round((1 - m.form_weight) * 100) + "% season points per game." }),
          h("li", { text: "Start rate: share of the club’s matches the player started — rotation risk." }),
          h("li", { text: "Availability: FPL’s chance of playing next round; flagged players are assumed back over " + m.recovery_gameweeks + " gameweeks." }),
          h("li", { text: "Fixture factor (difficulty 1→5): defenders & keepers ×" + [1, 2, 3, 4, 5].map(function (k) { return fdr.defensive[k]; }).join(" / ") +
            "; midfielders & forwards ×" + [1, 2, 3, 4, 5].map(function (k) { return fdr.attacking[k]; }).join(" / ") +
            "; home ×" + m.home_factor.home + ", away ×" + m.home_factor.away + "." })),
        h("p", { text: "It’s a transparent heuristic, not a betting model — FPL’s own estimate is shown alongside in each captain tooltip for a second opinion." }))));
    return p;
  }

  // =====================================================================
  // Mini-leagues
  // =====================================================================
  function renderLeagues(d, root) {
    var leagues = d.mini_leagues || [];
    if (!leagues.length) {
      root.appendChild(panel("Mini-leagues", "You’re not in any private classic leagues yet — join one on the FPL site and the next pipeline run will pick it up."));
      return;
    }
    var filters = h("div", { class: "filter-row" }, h("span", { class: "filter-label", text: "League" }));
    var body = h("div", { class: "vstack" });
    root.appendChild(filters);
    root.appendChild(body);
    var buttons = leagues.map(function (lg, i) {
      var b = h("button", { class: "seg", type: "button", "aria-pressed": i === 0 ? "true" : "false", text: lg.name });
      b.addEventListener("click", function () {
        buttons.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        draw(lg);
      });
      filters.appendChild(b);
      return b;
    });

    function draw(lg) {
      body.replaceChildren();
      var you = lg.standings.filter(function (r) { return r.is_you; })[0];
      var above = lg.standings.filter(function (r) { return r.total > lg.your_total; }).sort(function (a, b) { return a.total - b.total; })[0];
      var move = lg.your_last_rank ? lg.your_last_rank - lg.your_rank : 0;
      body.appendChild(h("div", { class: "stat-grid" },
        tile("Your position", h("span", null, fmtInt(lg.your_rank), lg.size ? h("small", { text: " of " + fmtInt(lg.size) }) : null),
             move ? (move > 0 ? "▲ " : "▼ ") + Math.abs(move) + " this gameweek" : "no change this gameweek", move > 0 ? "good" : move < 0 ? "bad" : ""),
        tile("Gap to the leader", lg.your_rank === 1 ? "Leading" : fmtSigned(lg.gap_to_leader) + " pts",
             lg.your_rank === 1 ? "by " + fmtInt(Math.abs(secondGap(lg))) + " pts" : lg.leader_name),
        tile("Gap to the place above", above ? fmtSigned(lg.your_total - above.total) + " pts" : "—", above ? above.entry_name : "nobody above you"),
        tile("Your GW" + d.current_gameweek + " score", you ? fmtInt(you.event_total) : "—",
             you ? "league best this week: " + fmtInt(Math.max.apply(null, lg.standings.map(function (r) { return r.event_total || 0; }))) : null)));

      var row = h("div", { class: "grid-2-wide" });
      var raceP = panel("The race", "Each rival’s points gap to you, gameweek by gameweek (" + (lg.start_event > 1 ? "from GW" + lg.start_event + ", when the league started" : "since GW1") + "). Above the line = ahead of you. Hover a manager in the table to pick them out.");
      var race = lg.race;
      var highlight = null;
      var mine = race.series[0].cumulative;
      var seriesFor = function () {
        return race.series.map(function (sr) {
          var vals = sr.cumulative.map(function (v, i) { return v === null || mine[i] === null ? null : v - mine[i]; });
          var isHi = highlight === sr.entry;
          return {
            id: sr.entry, name: sr.is_you ? "You" : sr.entry_name, values: vals,
            color: sr.is_you ? "var(--series-1)" : isHi ? "var(--series-2)" : "var(--context-1)",
            width: sr.is_you ? 2.5 : isHi ? 2.5 : 1.5, muted: !sr.is_you && !isHi,
            endLabel: sr.is_you ? "You" : (isHi || sr.rank === 1) ? clip(sr.entry_name, 16) : null,
            labelPriority: sr.is_you ? 3 : isHi ? 2 : 1, marker: sr.is_you || isHi,
          };
        });
      };
      raceP.appendChild(C.legend([
        { label: "You", color: "var(--series-1)", type: "line" },
        { label: "Rivals", color: "var(--context-1)", type: "line" },
        { label: "Selected rival", color: "var(--series-2)", type: "line" },
      ]));
      var cEl = h("div");
      raceP.appendChild(cEl);
      var chart = C.lineChart(cEl, {
        x: race.gameweeks, xLabel: function (g) { return "GW" + g; }, series: seriesFor,
        height: 300, yFormat: function (v) { return fmtSigned(v); }, ariaLabel: "Points gap to you for tracked rivals",
        tooltipTitle: function (i) { return "GW" + race.gameweeks[i] + " · points gap to you"; },
        tooltipRows: function (i) {
          return seriesFor().filter(function (sr) { return sr.values[i] !== null; })
            .sort(function (a, b) { return b.values[i] - a.values[i]; })
            .map(function (sr) { return { value: sr.name === "You" ? "0" : fmtSigned(sr.values[i]), label: sr.name, key: sr.color }; });
        },
      });
      raceP.appendChild(tableView(["Manager"].concat(race.gameweeks.map(function (g) { return "GW" + g; })),
        race.series.map(function (sr) {
          return [sr.is_you ? "You" : sr.entry_name].concat(sr.cumulative.map(function (v) { return fmtInt(v); }));
        })));

      var tableP = panel("Standings", lg.size ? fmtInt(lg.size) + " managers" + (lg.standings.length < lg.size ? " · top 10 and the places around you" : "") : null);
      var tracked = {};
      race.series.forEach(function (sr) { tracked[sr.entry] = true; });
      var tbody = h("tbody");
      var prevRank = 0;
      lg.standings.forEach(function (r) {
        if (prevRank && r.rank > prevRank + 1 && lg.standings.indexOf(r) >= 10) {
          tbody.appendChild(h("tr", { class: "gap-row" }, h("td", { colspan: "5", text: "⋯" })));
        }
        prevRank = r.rank;
        var mv = r.movement;
        var tr = h("tr", { class: r.is_you ? "you" : null, tabindex: tracked[r.entry] && !r.is_you ? "0" : null },
          h("td", { class: "num" }, String(r.rank), " ",
            mv ? h("span", { class: mv > 0 ? "move-up" : "move-down", "aria-label": (mv > 0 ? "up " : "down ") + Math.abs(mv), text: (mv > 0 ? "▲" : "▼") + Math.abs(mv) }) : null),
          h("td", { class: "clip" }, h("div", { class: "player-cell" },
            h("span", { text: r.entry_name + (r.is_you ? " (you)" : "") }), h("span", { class: "sub", text: r.player_name }))),
          h("td", { class: "num", text: fmtInt(r.event_total) }),
          h("td", { class: "num", text: fmtInt(r.total) }),
          h("td", { class: "num", text: r.is_you ? "—" : fmtSigned(r.gap) }));
        if (tracked[r.entry] && !r.is_you) {
          var on = function () { highlight = r.entry; chart.update(); };
          var off = function () { highlight = null; chart.update(); };
          tr.addEventListener("pointerenter", on); tr.addEventListener("pointerleave", off);
          tr.addEventListener("focus", on); tr.addEventListener("blur", off);
          tr.style.cursor = "pointer";
        }
        tbody.appendChild(tr);
      });
      tableP.appendChild(h("div", { class: "table-scroll" }, h("table", { class: "data-table" },
        h("thead", null, h("tr", null, h("th", { class: "num", text: "#" }), h("th", { text: "Team" }), h("th", { class: "num", text: "GW" }),
          h("th", { class: "num", text: "Total" }), h("th", { class: "num", text: "Gap" }))), tbody)));
      tableP.appendChild(h("p", { class: "panel-note", text: "Gap = their total minus yours. Rows you can hover are charted in the race." }));
      row.appendChild(raceP); row.appendChild(tableP);
      body.appendChild(row);
    }
    draw(leagues[0]);
  }
  function secondGap(lg) {
    var others = lg.standings.filter(function (r) { return !r.is_you; });
    return others.length ? lg.your_total - Math.max.apply(null, others.map(function (r) { return r.total; })) : 0;
  }
  function clip(str, n) { str = String(str || ""); return str.length > n ? str.slice(0, n - 1) + "…" : str; }

  // =====================================================================
  // Player market
  // =====================================================================
  function renderMarket(d, root) {
    var land = d.value_landscape || [];
    var injuries = d.injury_watch || [];
    var pos = "ALL";
    var filters = h("div", { class: "filter-row" }, h("span", { class: "filter-label", text: "Position" }));
    ["ALL"].concat(POSITIONS).forEach(function (k) {
      var b = h("button", { class: "seg", type: "button", "aria-pressed": k === pos ? "true" : "false", text: k === "ALL" ? "All" : k });
      b.addEventListener("click", function () {
        pos = k;
        [].forEach.call(filters.querySelectorAll(".seg"), function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        draw();
      });
      filters.appendChild(b);
    });
    root.appendChild(filters);

    var sc = panel("Price vs. points", "Every available player with 90+ minutes. Top value picks for the filter are highlighted; your squad is marked so you can see who’s earning their price.");
    sc.appendChild(C.legend([
      { label: "Top value picks", color: "var(--series-1)", type: "dot" },
      { label: "Your squad", color: "var(--series-2)", type: "dot" },
      { label: "Other players", color: "var(--context-2)", type: "dot" },
    ]));
    var scEl = h("div");
    sc.appendChild(scEl);
    root.appendChild(sc);

    var vt = panel("Value picks", "Blended score: 60% points per £m (season) + 40% form per £m (recent). xP is the projection for the next five gameweeks.");
    var vtBody = h("tbody");
    vt.appendChild(h("div", { class: "table-scroll" }, h("table", { class: "data-table" },
      h("thead", null, h("tr", null, ["Player", "Price", "Points", "Form", "Pts/£m", "xP 5 GW", "Value score"].map(function (t, i) {
        return h("th", { class: i ? "num" : null, text: t });
      }))), vtBody)));
    root.appendChild(vt);

    var row = h("div", { class: "grid-2" });
    var df = panel("Differentials", "Owned by 10% or fewer, ranked by form — the picks that move your rank when they haul.");
    var dfBody = h("tbody");
    df.appendChild(h("div", { class: "table-scroll" }, h("table", { class: "data-table" },
      h("thead", null, h("tr", null, ["Player", "Price", "Form", "xP 5 GW", "Owned"].map(function (t, i) { return h("th", { class: i ? "num" : null, text: t }); }))), dfBody)));
    var inj = panel("Injury watch", "Flagged players owned by at least 1% of managers — yours first.");
    var injBody = h("tbody");
    inj.appendChild(h("div", { class: "table-scroll" }, h("table", { class: "data-table" },
      h("thead", null, h("tr", null, ["Player", "Status", "Chance", "Owned"].map(function (t, i) { return h("th", { class: i > 1 ? "num" : null, text: t }); }))), injBody)));
    row.appendChild(df); row.appendChild(inj);
    root.appendChild(row);

    var scatter = null;
    function playerCell(p, extra) {
      return h("div", { class: "player-cell" },
        h("span", null, p.web_name, p.in_squad ? h("span", { title: "In your squad", "aria-label": "in your squad", style: { display: "inline-block", width: "7px", height: "7px", "border-radius": "50%", background: "var(--series-2)", "margin-left": "6px", "vertical-align": "1px" } }) : null),
        h("span", { class: "sub", text: [p.team_name, p.position].concat(extra || []).join(" · ") }));
    }

    function draw() {
      var pool = land.filter(function (p) { return pos === "ALL" || p.position === pos; });
      var picks = pool.slice().sort(function (a, b) { return b.value_score - a.value_score; }).slice(0, 15);
      var pickIds = {};
      picks.forEach(function (p) { pickIds[p.id] = true; });
      var pts = pool.map(function (p) {
        return { id: p.id, x: p.price_m, y: p.total_points, label: p.web_name, data: p,
                 group: p.in_squad ? "squad" : pickIds[p.id] ? "pick" : "other" };
      });
      var labelIds = picks.filter(function (p) { return !p.in_squad; }).slice(0, 6).map(function (p) { return p.id; });
      if (!scatter) {
        scatter = C.scatter(scEl, {
          points: pts, labelIds: labelIds, height: 360, xTitle: "Price (£m)", yTitle: "Total points",
          xFormat: function (v) { return "£" + fmtDec(v, 1); }, ariaLabel: "Scatter of price against total points",
          groups: {
            other: { color: "var(--context-2)", r: 3.5, order: 0, ring: false },
            pick: { color: "var(--series-1)", r: 5, order: 1 },
            squad: { color: "var(--series-2)", r: 5, order: 2 },
          },
          tooltip: function (pt) {
            var p = pt.data;
            return C.tipContent(p.web_name + " · " + p.team_name + " · " + p.position, [
              { value: fmtPrice(p.price_m), label: "price" },
              { value: fmtInt(p.total_points) + " pts", label: fmtDec(p.points_per_million, 1) + " per £m" },
              { value: fmtDec(p.form, 1), label: "form" },
              { value: fmtDec(p.value_score, 2), label: "value score" },
              { value: p.xp_horizon === null || p.xp_horizon === undefined ? "—" : fmtDec(p.xp_horizon, 1) + " xP", label: "next 5 GWs" },
              { value: fmtDec(p.selected_by_percent, 1) + "%", label: "owned" },
            ], p.in_squad ? "In your squad" : null);
          },
        });
      } else scatter.update(pts, labelIds);

      vtBody.replaceChildren.apply(vtBody, picks.map(function (p) {
        return h("tr", null,
          h("td", null, playerCell(p)),
          h("td", { class: "num", text: fmtPrice(p.price_m) }),
          h("td", { class: "num", text: fmtInt(p.total_points) }),
          h("td", { class: "num", text: fmtDec(p.form, 1) }),
          h("td", { class: "num", text: fmtDec(p.points_per_million, 1) }),
          h("td", { class: "num", text: p.xp_horizon === null || p.xp_horizon === undefined ? "—" : fmtDec(p.xp_horizon, 1) }),
          h("td", { class: "num", text: fmtDec(p.value_score, 2) }));
      }));
      if (!picks.length) vtBody.replaceChildren(h("tr", null, h("td", { colspan: "7", class: "empty", text: "No players match this filter." })));

      var diffs = pool.filter(function (p) { return p.selected_by_percent <= 10; })
        .sort(function (a, b) { return b.form - a.form || b.total_points - a.total_points; }).slice(0, 10);
      dfBody.replaceChildren.apply(dfBody, diffs.map(function (p) {
        return h("tr", null, h("td", null, playerCell(p)),
          h("td", { class: "num", text: fmtPrice(p.price_m) }),
          h("td", { class: "num", text: fmtDec(p.form, 1) }),
          h("td", { class: "num", text: p.xp_horizon === null || p.xp_horizon === undefined ? "—" : fmtDec(p.xp_horizon, 1) }),
          h("td", { class: "num", text: fmtDec(p.selected_by_percent, 1) + "%" }));
      }));
      if (!diffs.length) dfBody.replaceChildren(h("tr", null, h("td", { colspan: "5", class: "empty", text: "No differentials under 10% ownership for this filter." })));

      var inj2 = injuries.filter(function (p) { return pos === "ALL" || p.position === pos; }).slice(0, 14);
      injBody.replaceChildren.apply(injBody, inj2.map(function (p) {
        var chance = p.chance_of_playing_next_round === null || p.chance_of_playing_next_round === undefined ? "—" : p.chance_of_playing_next_round + "%";
        var tr = h("tr", null,
          h("td", { class: "clip" }, playerCell(p, p.news ? [p.news] : [])),
          h("td", null, statusPill(p.status)),
          h("td", { class: "num", text: chance }),
          h("td", { class: "num", text: fmtDec(p.selected_by_percent, 1) + "%" }));
        if (p.news) tr.title = p.news;
        return tr;
      }));
      if (!inj2.length) injBody.replaceChildren(h("tr", null, h("td", { colspan: "4", class: "empty", text: "No injury doubts for this filter." })));
    }
    draw();
  }

  // =====================================================================
  // Seasons
  // =====================================================================
  function renderSeasons(d, root) {
    var se = d.seasons;
    if (!se) { root.appendChild(panel("Seasons", "No season data yet.")); return; }
    var cur = se.current, past = se.past || [];
    var best = past.length ? past.reduce(function (a, b) { return b.total_points > a.total_points ? b : a; }) : null;
    var bestPct = past.filter(function (p) { return p.top_percent !== null; }).reduce(function (a, b) { return !a || b.top_percent < a.top_percent ? b : a; }, null);
    var lastSeason = past[past.length - 1];

    root.appendChild(h("div", { class: "stat-grid" },
      tile("On pace for", h("span", null, fmtInt(cur.projected_total), " ", h("small", { text: "pts" })),
           best ? fmtSigned(cur.projected_total - best.total_points) + " vs your best season (" + fmtInt(best.total_points) + ")" : "after " + cur.gameweeks_played + " gameweeks",
           best ? (cur.projected_total >= best.total_points ? "good" : "bad") : ""),
      tile("Points per gameweek", fmtDec(cur.avg_per_gw, 1),
           lastSeason ? fmtSigned(cur.avg_per_gw - lastSeason.avg_per_gw, 1) + " vs " + lastSeason.season + " (" + fmtDec(lastSeason.avg_per_gw, 1) + ")" : null,
           lastSeason ? (cur.avg_per_gw >= lastSeason.avg_per_gw ? "good" : "bad") : ""),
      tile("Overall rank", cur.top_percent === null ? fmtInt(cur.overall_rank) : "Top " + fmtDec(cur.top_percent, 1) + "%",
           bestPct ? (cur.top_percent !== null && cur.top_percent < bestPct.top_percent ? "Best yet — previous best top " + fmtDec(bestPct.top_percent, 0) + "% (" + bestPct.season + ")"
                                                                                       : "Best finish: top " + fmtDec(bestPct.top_percent, 0) + "% (" + bestPct.season + ")") : fmtInt(cur.overall_rank),
           bestPct && cur.top_percent !== null ? (cur.top_percent < bestPct.top_percent ? "good" : "") : ""),
      tile("Seasons tracked", String(past.length + 1), past.length ? "since " + past[0].season : "this is your first")));

    var row = h("div", { class: "grid-2-wide" });
    var pp = panel("Cumulative points vs. past seasons",
      "This season so far, the pace it’s on, and each past season at its average pace (the API only keeps past seasons’ final totals; week-by-week curves are archived from now on).");
    var gws = se.pace.gameweeks;
    var curVals = se.pace.current;
    var lastIdx = -1;
    curVals.forEach(function (v, i) { if (v !== null) lastIdx = i; });
    var projVals = gws.map(function (g, i) {
      if (lastIdx < 0 || i < lastIdx) return null;
      return Math.round(curVals[lastIdx] + cur.avg_per_gw * (i - lastIdx));
    });
    var greys = ["var(--context-1)", "var(--context-2)", "var(--context-2)"];
    var series = [
      { id: "cur", name: cur.season, values: curVals, color: "var(--series-1)", width: 2.5, endLabel: null },
      { id: "proj", name: "on pace", values: projVals, color: "var(--series-1-soft)", width: 2, dashed: true, endLabel: cur.season + " pace · " + fmtInt(projVals[projVals.length - 1]), labelPriority: 3, marker: true },
    ];
    se.pace.comparisons.forEach(function (c, k) {
      series.push({ id: c.season, name: c.season + (c.kind === "actual" ? "" : " (avg pace)"), values: c.cumulative, color: greys[k] || greys[2], width: 1.5, muted: true,
                    endLabel: c.season + " · " + fmtInt(c.cumulative[c.cumulative.length - 1]), labelPriority: 2 - k * 0.1 });
    });
    pp.appendChild(C.legend([
      { label: "This season", color: "var(--series-1)", type: "line" },
      { label: "Projected at current pace", color: "var(--series-1-soft)", type: "line", dashed: true },
      { label: "Past seasons (average pace)", color: "var(--context-1)", type: "line" },
    ]));
    var cEl = h("div");
    pp.appendChild(cEl);
    C.lineChart(cEl, {
      x: gws, xLabel: function (g) { return "GW" + g; }, series: series, height: 300, yMinZero: true, xTickMin: 46,
      ariaLabel: "Cumulative points by gameweek, this season versus past seasons",
      tooltipTitle: function (i) { return "Gameweek " + gws[i]; },
      tooltipRows: function (i) {
        var rows = [];
        if (curVals[i] !== null) rows.push({ value: fmtInt(curVals[i]) + " pts", label: cur.season, key: "var(--series-1)" });
        else if (projVals[i] !== null) rows.push({ value: fmtInt(projVals[i]) + " pts", label: cur.season + " projected", key: "var(--series-1-soft)" });
        series.slice(2).forEach(function (sr) { rows.push({ value: fmtInt(sr.values[i]) + " pts", label: sr.name, key: sr.color }); });
        return rows;
      },
    });
    pp.appendChild(tableView(["Gameweek", cur.season].concat(se.pace.comparisons.map(function (c) { return c.season + (c.kind === "actual" ? "" : " (avg pace)"); })),
      gws.map(function (g, i) {
        return ["GW" + g, curVals[i] !== null ? fmtInt(curVals[i]) : projVals[i] !== null ? "~" + fmtInt(projVals[i]) : "—"]
          .concat(se.pace.comparisons.map(function (c) { return fmtInt(c.cumulative[i]); }));
      })));

    var fin = panel("Finishing position", "Share of all managers you finished ahead of. This season is where you stand today.");
    var rows = past.map(function (p) { return { season: p.season, pct: p.top_percent, rank: p.rank, total: p.total_points, current: false }; })
      .concat([{ season: cur.season, pct: cur.top_percent, rank: cur.overall_rank, total: cur.total_points, current: true }]);
    rows.forEach(function (r) {
      var ahead = r.pct === null ? null : Math.max(0, 100 - r.pct);
      fin.appendChild(h("div", { class: "season-row " + (r.current ? "current" : "past") },
        h("div", { class: "s" }, r.season, h("small", { text: r.current ? "so far" : fmtInt(r.total) + " pts" })),
        h("div", { class: "track", role: "img", "aria-label": ahead === null ? "no rank data" : "ahead of " + fmtDec(ahead, 1) + "% of managers" },
          ahead === null ? null : h("div", { class: "fill", style: { width: ahead + "%" } })),
        h("div", { class: "fig" }, h("strong", { text: r.pct === null ? "—" : "Top " + fmtDec(r.pct, r.pct < 10 ? 1 : 0) + "%" }),
          h("div", { text: "rank " + fmtInt(r.rank) }))));
    });
    row.appendChild(pp); row.appendChild(fin);
    root.appendChild(row);
  }
})();
