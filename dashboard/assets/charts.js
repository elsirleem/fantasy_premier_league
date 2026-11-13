/* A tiny dependency-free SVG chart kit for the FPL dashboard.
 *
 * Every chart re-renders at its container's real pixel width (ResizeObserver),
 * so text stays legible on phones instead of being scaled down with a viewBox.
 * All text from data is inserted with textContent — manager and team names come
 * from other FPL users and are untrusted.
 */
(function (global) {
  "use strict";
  var SVGNS = "http://www.w3.org/2000/svg";
  var MINUS = "−";

  // ---- DOM helpers ---------------------------------------------------------
  function setAttrs(el, attrs) {
    if (!attrs) return el;
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "text") el.textContent = String(v);
      else if (k === "class") el.setAttribute("class", v);
      else if (k === "style" && typeof v === "object") {
        Object.keys(v).forEach(function (p) { if (v[p] !== null && v[p] !== undefined) el.style.setProperty(p, v[p]); });
      } else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    });
    return el;
  }
  function append(el, kids) {
    kids.forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      if (Array.isArray(c)) { append(el, c); return; }
      el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
    });
    return el;
  }
  function h(tag, attrs) {
    return append(setAttrs(document.createElement(tag), attrs), [].slice.call(arguments, 2));
  }
  function s(tag, attrs) {
    return append(setAttrs(document.createElementNS(SVGNS, tag), attrs), [].slice.call(arguments, 2));
  }

  // ---- number formatting ---------------------------------------------------
  function trim1(x) { return String(Math.round(x * 10) / 10); }
  function fmtInt(n) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    return Math.round(n).toLocaleString("en-GB").replace("-", MINUS);
  }
  function fmtCompact(n) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    var a = Math.abs(n), sign = n < 0 ? MINUS : "";
    if (a >= 1e6) return sign + trim1(a / 1e6) + "M";
    if (a >= 1e4) return sign + trim1(a / 1e3) + "K";
    return fmtInt(n);
  }
  function fmtDec(n, dp) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    return Number(n).toFixed(dp === undefined ? 1 : dp).replace("-", MINUS);
  }
  function fmtSigned(n, dp) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    var r = dp ? Number(Math.abs(n).toFixed(dp)) : Math.round(Math.abs(n));
    if (r === 0) return dp ? (0).toFixed(dp) : "0";
    var body = dp ? Math.abs(n).toFixed(dp) : fmtInt(Math.abs(n));
    return (n > 0 ? "+" : MINUS) + body;
  }
  function fmtPrice(m) { return m === null || m === undefined ? "—" : "£" + Number(m).toFixed(1) + "m"; }

  // ---- scales & ticks ------------------------------------------------------
  function linear(d0, d1, r0, r1) {
    var span = (d1 - d0) || 1;
    return function (v) { return r0 + ((v - d0) / span) * (r1 - r0); };
  }
  function logScale(d0, d1, r0, r1) {
    var l0 = Math.log10(d0), l1 = Math.log10(d1), span = (l1 - l0) || 1;
    return function (v) { return r0 + ((Math.log10(Math.max(v, 1e-9)) - l0) / span) * (r1 - r0); };
  }
  function niceStep(span, count) {
    var raw = span / Math.max(1, count);
    var mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    var n = raw / mag;
    return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
  }
  function niceDomain(min, max, count) {
    if (min === max) { max = min + 1; }
    var step = niceStep(max - min, count || 4);
    return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step: step };
  }
  function ticksOf(dom) {
    var out = [];
    for (var v = dom.min; v <= dom.max + dom.step / 2; v += dom.step) out.push(Number(v.toFixed(10)));
    return out;
  }
  function logTicks(min, max) {
    // 1-2-5 per decade; within a narrow range (under ~1.5 decades) add 3 and 7 so the axis isn't bare
    var mults = Math.log10(max / min) < 1.5 ? [1, 1.5, 2, 3, 5, 7] : [1, 2, 5];
    var out = [];
    for (var e = Math.floor(Math.log10(min)) - 1; e <= Math.ceil(Math.log10(max)) + 1; e++) {
      mults.forEach(function (m) { var v = m * Math.pow(10, e); if (v >= min && v <= max) out.push(v); });
    }
    return out;
  }
  function textWidth(str, px) { return String(str).length * (px || 11) * 0.6; }

  function roundedBar(x, y, w, hgt, r) {
    // rounded data-end (top), square at the baseline
    r = Math.max(0, Math.min(r, w / 2, hgt));
    return "M" + x + "," + (y + hgt) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y +
      "H" + (x + w - r) + "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) + "V" + (y + hgt) + "Z";
  }

  // ---- tooltip (one per page) ----------------------------------------------
  var tipEl = null;
  function tip() {
    if (!tipEl) {
      tipEl = h("div", { class: "tooltip", role: "status", "aria-live": "polite" });
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function showTip(clientX, clientY, content) {
    var t = tip();
    t.replaceChildren(content);
    t.classList.add("show");
    var r = t.getBoundingClientRect();
    var x = clientX + 14, y = clientY + 14;
    if (x + r.width > window.innerWidth - 8) x = clientX - r.width - 14;
    if (y + r.height > window.innerHeight - 8) y = clientY - r.height - 14;
    t.style.left = Math.max(8, x) + "px";
    t.style.top = Math.max(8, y) + "px";
  }
  function showTipAt(el, content) {
    var r = el.getBoundingClientRect();
    showTip(r.left + r.width / 2, r.top + Math.min(r.height, 40) / 2, content);
  }
  function hideTip() { if (tipEl) tipEl.classList.remove("show"); }
  /* rows: [{value, label, key (css colour), keyType: ''|'rect'|'dot'}] — value leads, label follows */
  function tipContent(title, rows, note) {
    return h("div", null,
      title ? h("div", { class: "tt-title", text: title }) : null,
      (rows || []).map(function (r) {
        return h("div", { class: "tt-row" },
          r.key ? h("span", { class: "tt-key " + (r.keyType || ""), style: { background: r.key } }) : null,
          h("span", { class: "tt-value", text: r.value }),
          r.label ? h("span", { class: "tt-label", text: r.label }) : null);
      }),
      note ? h("div", { class: "tt-note", text: note }) : null);
  }

  // ---- responsive rendering ------------------------------------------------
  function responsive(container, render) {
    var lastW = -1, queued = false;
    function go(force) {
      var w = Math.floor(container.clientWidth);
      if (w > 0 && (force === true || w !== lastW)) { lastW = w; render(w); }
    }
    function later() {  // render on the next frame, outside the observer callback
      if (queued) return;
      queued = true;
      global.requestAnimationFrame(function () { queued = false; go(); });
    }
    if (global.ResizeObserver) new ResizeObserver(later).observe(container);
    else global.addEventListener("resize", later);
    go();
    return { refresh: function () { go(true); } };
  }

  function legend(items) {
    return h("div", { class: "legend" }, items.map(function (it) {
      var keyClass = it.type === "line" ? "line" + (it.dashed ? " dashed" : "") : it.type === "dot" ? "dot" : "swatch";
      return h("span", { class: "key" },
        h("span", { class: keyClass, style: { background: it.color, color: it.color } }),
        it.label);
    }));
  }

  // keyboard: ← → move the crosshair / highlighted mark, Esc clears
  function keyNav(container, count, getIdx, setIdx) {
    container.addEventListener("keydown", function (ev) {
      var i = getIdx();
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
        ev.preventDefault();
        if (i === null) i = ev.key === "ArrowRight" ? 0 : count() - 1;
        else i = Math.max(0, Math.min(count() - 1, i + (ev.key === "ArrowRight" ? 1 : -1)));
        setIdx(i, true);
      } else if (ev.key === "Escape") { setIdx(null); }
    });
    container.addEventListener("blur", function () { setIdx(null); });
  }

  // ---- line chart ------------------------------------------------------------
  /* o: {x:[...], xLabel(v), series:[{id,name,values,color,width,dashed,muted,endLabel,labelPriority,marker}],
   *     height, yLog, yInvert, yMinZero, yFormat, zeroLine, tooltipTitle(i), tooltipRows(i,activeSeries),
   *     ariaLabel, xTickMin} */
  function lineChart(container, o) {
    container.classList.add("chart");
    container.setAttribute("tabindex", "0");
    container.setAttribute("role", "group");
    if (o.ariaLabel) container.setAttribute("aria-label", o.ariaLabel + " (use arrow keys to step through gameweeks)");
    var idx = null, geom = null;

    function render(W) {
      var H = o.height || 240, n = o.x.length;
      var series = typeof o.series === "function" ? o.series() : o.series;
      var all = [];
      series.forEach(function (sr) { sr.values.forEach(function (v) { if (v !== null && v !== undefined) all.push(v); }); });
      if (!all.length) { container.replaceChildren(h("div", { class: "empty", text: "No data yet." })); return; }
      var fmt = o.yFormat || fmtCompact;

      var y, ticks;
      var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
      if (o.yLog) {
        lo = Math.max(1, lo / 1.25); hi = hi * 1.25;
        ticks = logTicks(lo, hi);
      } else {
        if (o.yMinZero) lo = Math.min(0, lo);
        var dom = niceDomain(lo, hi, o.yTicks || 4);
        lo = dom.min; hi = dom.max; ticks = ticksOf(dom);
      }
      var tickW = Math.max.apply(null, ticks.map(function (t) { return textWidth(fmt(t)); }).concat([12]));
      var labels = series.filter(function (sr) { return sr.endLabel; });
      var labelW = labels.length ? Math.max.apply(null, labels.map(function (sr) { return textWidth(sr.endLabel, 12); })) + 14 : 10;
      labelW = Math.min(labelW, W * 0.32);
      var padL = tickW + 10, padR = labelW, padT = 10, padB = 24;
      var iw = Math.max(40, W - padL - padR), ih = H - padT - padB;
      var x = linear(0, Math.max(1, (o.xDomain || n) - 1), padL, padL + iw);
      y = o.yLog ? logScale(lo, hi, o.yInvert ? padT : padT + ih, o.yInvert ? padT + ih : padT)
                 : linear(lo, hi, o.yInvert ? padT : padT + ih, o.yInvert ? padT + ih : padT);

      var svg = s("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, "aria-hidden": "true" });
      ticks.forEach(function (t) {
        var ty = Math.round(y(t)) + 0.5;
        svg.appendChild(s("line", { class: "gridline", x1: padL, x2: padL + iw, y1: ty, y2: ty }));
        svg.appendChild(s("text", { class: "axis-label", x: padL - 8, y: ty + 4, "text-anchor": "end", text: fmt(t) }));
      });
      if (o.zeroLine && lo < 0 && hi > 0) {
        var zy = Math.round(y(0)) + 0.5;
        svg.appendChild(s("line", { class: "zero-line", x1: padL, x2: padL + iw, y1: zy, y2: zy }));
      }
      // x labels, thinned to fit
      var maxLabels = Math.max(2, Math.floor(iw / (o.xTickMin || 40)));
      var step = Math.max(1, Math.ceil(n / maxLabels));
      for (var i = 0; i < n; i += step) {
        svg.appendChild(s("text", { class: "axis-label", x: x(i), y: H - 6, "text-anchor": "middle", text: o.xLabel ? o.xLabel(o.x[i]) : o.x[i] }));
      }

      // series: muted first so emphasis draws on top
      var ordered = series.slice().sort(function (a, b) { return (a.muted ? 0 : 1) - (b.muted ? 0 : 1); });
      ordered.forEach(function (sr) {
        var d = "", pen = false;
        sr.values.forEach(function (v, i) {
          if (v === null || v === undefined) { pen = false; return; }
          d += (pen ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1);
          pen = true;
        });
        if (!d) return;
        svg.appendChild(s("path", {
          d: d, fill: "none", "stroke-width": sr.width || 2, "stroke-linejoin": "round", "stroke-linecap": "round",
          "stroke-dasharray": sr.dashed ? "5 4" : null, style: { stroke: sr.color },
        }));
        if (sr.marker !== false && !sr.muted) {
          var li = lastIndex(sr.values);
          if (li >= 0) svg.appendChild(s("circle", { cx: x(li), cy: y(sr.values[li]), r: 4, "stroke-width": 2, style: { fill: sr.color, stroke: "var(--surface-1)" } }));
        }
      });

      // end labels, highest priority first; a label that would collide is dropped (tooltip carries it)
      var placed = [];
      labels.slice().sort(function (a, b) { return (b.labelPriority || 0) - (a.labelPriority || 0); }).forEach(function (sr) {
        var li = lastIndex(sr.values);
        if (li < 0) return;
        var ly = y(sr.values[li]);
        if (placed.some(function (p) { return Math.abs(p - ly) < 14; })) return;
        placed.push(ly);
        svg.appendChild(s("text", { class: "end-label" + (sr.muted ? " secondary" : ""), x: x(li) + 8, y: ly + 4, text: sr.endLabel }));
      });

      // crosshair layer
      var cross = s("g", { style: { display: "none" } });
      var cline = s("line", { class: "crosshair", y1: padT, y2: padT + ih });
      cross.appendChild(cline);
      var dots = series.map(function (sr) {
        var c = s("circle", { r: 4, "stroke-width": 2, style: { fill: sr.color, stroke: "var(--surface-1)" } });
        cross.appendChild(c);
        return c;
      });
      svg.appendChild(cross);
      var overlay = s("rect", { class: "hit", x: padL - 6, y: 0, width: iw + 12, height: H });
      svg.appendChild(overlay);
      overlay.addEventListener("pointermove", function (ev) {
        var r = svg.getBoundingClientRect();
        var px = ev.clientX - r.left;
        var i = Math.round((px - padL) / (iw / Math.max(1, (o.xDomain || n) - 1)));
        setIdx(Math.max(0, Math.min(n - 1, i)), false, ev);
      });
      overlay.addEventListener("pointerleave", function () { setIdx(null); });

      geom = { x: x, y: y, cross: cross, cline: cline, dots: dots, series: series, svg: svg };
      container.replaceChildren(svg);
      if (idx !== null) setIdx(idx, true);
    }

    function setIdx(i, fromKey, ev) {
      idx = i;
      if (!geom) return;
      if (i === null) { geom.cross.style.display = "none"; hideTip(); return; }
      var cx = geom.x(i);
      geom.cross.style.display = "";
      geom.cline.setAttribute("x1", cx); geom.cline.setAttribute("x2", cx);
      geom.series.forEach(function (sr, k) {
        var v = sr.values[i];
        var dot = geom.dots[k];
        if (v === null || v === undefined || sr.hideDot) { dot.style.display = "none"; return; }
        dot.style.display = "";
        dot.setAttribute("cx", cx); dot.setAttribute("cy", geom.y(v));
      });
      var content = o.tooltipRows
        ? tipContent(o.tooltipTitle ? o.tooltipTitle(i) : null, o.tooltipRows(i), o.tooltipNote ? o.tooltipNote(i) : null)
        : tipContent(o.tooltipTitle ? o.tooltipTitle(i) : null, geom.series.filter(function (sr) {
            return sr.values[i] !== null && sr.values[i] !== undefined;
          }).map(function (sr) {
            return { value: (o.yFormat || fmtInt)(sr.values[i]), label: sr.name, key: sr.color };
          }));
      var r = geom.svg.getBoundingClientRect();
      if (ev && !fromKey) showTip(ev.clientX, ev.clientY, content);
      else showTip(r.left + cx, r.top + 20, content);
    }

    keyNav(container, function () { return o.x.length; }, function () { return idx; }, setIdx);
    var resp = responsive(container, render);
    return { update: function () { resp.refresh(); } };
  }

  function lastIndex(values) {
    for (var i = values.length - 1; i >= 0; i--) if (values[i] !== null && values[i] !== undefined) return i;
    return -1;
  }

  // ---- column chart ------------------------------------------------------------
  /* o: {x, xLabel, values, color, refValues, annotations, height, yFormat, labelMax, tooltip(i) -> node, ariaLabel} */
  function columnChart(container, o) {
    container.classList.add("chart");
    container.setAttribute("tabindex", "0");
    container.setAttribute("role", "group");
    if (o.ariaLabel) container.setAttribute("aria-label", o.ariaLabel + " (use arrow keys to step through gameweeks)");
    var idx = null, geom = null;

    function render(W) {
      var H = o.height || 220, n = o.values.length;
      var hasNotes = (o.annotations || []).some(Boolean);
      var vals = o.values.concat((o.refValues || []).filter(function (v) { return v !== null && v !== undefined; }));
      var dom = niceDomain(0, Math.max.apply(null, vals.concat([1])), 4);
      var ticks = ticksOf(dom), fmt = o.yFormat || fmtInt;
      var tickW = Math.max.apply(null, ticks.map(function (t) { return textWidth(fmt(t)); }));
      var padL = tickW + 10, padR = 6, padT = 14, padB = hasNotes ? 42 : 24;
      var iw = W - padL - padR, ih = H - padT - padB;
      var band = iw / Math.max(1, n), barW = Math.max(3, Math.min(24, band * 0.62));
      var y = linear(0, dom.max, padT + ih, padT);

      var svg = s("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, "aria-hidden": "true" });
      ticks.forEach(function (t) {
        var ty = Math.round(y(t)) + 0.5;
        svg.appendChild(s("line", { class: t === 0 ? "baseline" : "gridline", x1: padL, x2: padL + iw, y1: ty, y2: ty }));
        svg.appendChild(s("text", { class: "axis-label", x: padL - 8, y: ty + 4, "text-anchor": "end", text: fmt(t) }));
      });
      var maxI = o.values.indexOf(Math.max.apply(null, o.values));
      var labelStep = Math.max(1, Math.ceil(n / Math.floor(iw / 34)));
      var bars = [];
      o.values.forEach(function (v, i) {
        var cx = padL + band * i + band / 2;
        var top = y(v), bh = (padT + ih) - top;
        var bar = s("path", { class: "mark-hover", d: bh > 0 ? roundedBar(cx - barW / 2, top, barW, bh, 4) : "", style: { fill: o.color } });
        svg.appendChild(bar);
        bars.push(bar);
        if (o.labelMax && i === maxI && v > 0) {
          svg.appendChild(s("text", { class: "data-label", x: cx, y: top - 6, "text-anchor": "middle", text: fmt(v) }));
        }
        if (i % labelStep === 0 || i === n - 1) {
          svg.appendChild(s("text", { class: "axis-label", x: cx, y: padT + ih + 16, "text-anchor": "middle", text: o.xLabel ? o.xLabel(o.x[i]) : o.x[i] }));
        }
        var note = (o.annotations || [])[i];
        if (note) {
          var tw = textWidth(note, 10) + 10;
          svg.appendChild(s("rect", { x: cx - tw / 2, y: padT + ih + 24, width: tw, height: 15, rx: 7.5, style: { fill: "var(--page-plane)", stroke: "var(--border-strong)" } }));
          svg.appendChild(s("text", { x: cx, y: padT + ih + 35, "text-anchor": "middle", style: { fill: "var(--text-secondary)", "font-size": "10px", "font-weight": "700" }, text: note }));
        }
      });
      (o.refValues || []).forEach(function (v, i) {
        if (v === null || v === undefined) return;
        var cx = padL + band * i + band / 2, ry = Math.round(y(v)) + 0.5;
        var half = Math.min(band / 2 - 1, barW / 2 + 5);
        svg.appendChild(s("line", { x1: cx - half, x2: cx + half, y1: ry, y2: ry, "stroke-width": 5, "stroke-linecap": "round", style: { stroke: "var(--surface-1)" } }));
        svg.appendChild(s("line", { x1: cx - half, x2: cx + half, y1: ry, y2: ry, "stroke-width": 2, "stroke-linecap": "round", style: { stroke: o.refColor || "var(--text-primary)" } }));
      });
      o.values.forEach(function (v, i) {
        var hit = s("rect", { class: "hit", x: padL + band * i, y: padT, width: band, height: ih + 2 });
        hit.addEventListener("pointerenter", function (ev) { setIdx(i, false, ev); });
        hit.addEventListener("pointermove", function (ev) { if (o.tooltip) showTip(ev.clientX, ev.clientY, o.tooltip(i)); });
        hit.addEventListener("pointerleave", function () { setIdx(null); });
        svg.appendChild(hit);
      });
      geom = { bars: bars, svg: svg, band: band, padL: padL, padT: padT };
      container.replaceChildren(svg);
    }

    function setIdx(i, fromKey, ev) {
      idx = i;
      if (!geom) return;
      geom.bars.forEach(function (b, k) { b.classList.toggle("dim", i !== null && k !== i); });
      if (i === null) { hideTip(); return; }
      if (!o.tooltip) return;
      if (ev && !fromKey) showTip(ev.clientX, ev.clientY, o.tooltip(i));
      else {
        var r = geom.svg.getBoundingClientRect();
        showTip(r.left + geom.padL + geom.band * (i + 0.5), r.top + geom.padT, o.tooltip(i));
      }
    }
    keyNav(container, function () { return o.values.length; }, function () { return idx; }, setIdx);
    responsive(container, render);
  }

  // ---- scatter -----------------------------------------------------------------
  /* o: {points:[{x,y,group,label,id}], groups:{key:{color,r,order,ring}}, xFormat, yFormat, xTitle, yTitle,
   *     labelIds:[ids to direct-label], tooltip(p) -> node, height, ariaLabel} */
  function scatter(container, o) {
    container.classList.add("chart");
    var hover = null, geom = null;

    function render(W) {
      var H = o.height || 340, pts = o.points;
      if (!pts.length) { container.replaceChildren(h("div", { class: "empty", text: "No players match this filter." })); return; }
      var xd = niceDomain(Math.min.apply(null, pts.map(function (p) { return p.x; })),
                          Math.max.apply(null, pts.map(function (p) { return p.x; })), Math.max(3, Math.floor(W / 110)));
      var yd = niceDomain(0, Math.max.apply(null, pts.map(function (p) { return p.y; })), 4);
      var fx = o.xFormat || fmtDec, fy = o.yFormat || fmtInt;
      var padL = Math.max.apply(null, ticksOf(yd).map(function (t) { return textWidth(fy(t)); })) + 12;
      var padR = 12, padT = 10, padB = 40;
      var iw = W - padL - padR, ih = H - padT - padB;
      var x = linear(xd.min, xd.max, padL, padL + iw), y = linear(yd.min, yd.max, padT + ih, padT);

      var svg = s("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": o.ariaLabel || "Scatter plot" });
      ticksOf(yd).forEach(function (t) {
        var ty = Math.round(y(t)) + 0.5;
        svg.appendChild(s("line", { class: t === 0 ? "baseline" : "gridline", x1: padL, x2: padL + iw, y1: ty, y2: ty }));
        svg.appendChild(s("text", { class: "axis-label", x: padL - 8, y: ty + 4, "text-anchor": "end", text: fy(t) }));
      });
      ticksOf(xd).forEach(function (t) {
        var tx = Math.round(x(t)) + 0.5;
        svg.appendChild(s("line", { class: "gridline", x1: tx, x2: tx, y1: padT, y2: padT + ih }));
        svg.appendChild(s("text", { class: "axis-label", x: tx, y: padT + ih + 16, "text-anchor": "middle", text: fx(t) }));
      });
      if (o.xTitle) svg.appendChild(s("text", { class: "axis-label", x: padL + iw, y: H - 4, "text-anchor": "end", text: o.xTitle }));
      if (o.yTitle) svg.appendChild(s("text", { class: "axis-label", x: padL + 4, y: padT + 10, text: o.yTitle }));

      var sorted = pts.slice().sort(function (a, b) { return (o.groups[a.group].order || 0) - (o.groups[b.group].order || 0); });
      sorted.forEach(function (p) {
        var g = o.groups[p.group];
        p._x = x(p.x); p._y = y(p.y);
        svg.appendChild(s("circle", { cx: p._x, cy: p._y, r: g.r || 4, "stroke-width": g.ring === false ? 0 : 2,
          style: { fill: g.color, stroke: "var(--surface-1)", opacity: g.opacity || 1 } }));
      });
      // selective direct labels, skipping any that would collide
      var boxes = [];
      (o.labelIds || []).forEach(function (id) {
        var p = pts.find(function (q) { return q.id === id; });
        if (!p) return;
        var w = textWidth(p.label, 11.5), lx = p._x + 7, ly = p._y - 7;
        if (lx + w > padL + iw) lx = p._x - 7 - w;
        var box = { x: lx, y: ly - 11, w: w, h: 13 };
        if (boxes.some(function (b) { return box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h; })) return;
        boxes.push(box);
        svg.appendChild(s("text", { class: "end-label", x: lx, y: ly, style: { "font-size": "11.5px" }, text: p.label }));
      });

      var ring = s("circle", { r: 8, fill: "none", "stroke-width": 2, style: { stroke: "var(--text-primary)", display: "none" } });
      svg.appendChild(ring);
      var overlay = s("rect", { class: "hit", x: padL, y: padT, width: iw, height: ih });
      svg.appendChild(overlay);
      overlay.addEventListener("pointermove", function (ev) {
        var r = svg.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top;
        var best = null, bd = 24 * 24;  // nearest point within 24px
        pts.forEach(function (p) {
          var d = (p._x - px) * (p._x - px) + (p._y - py) * (p._y - py);
          if (d < bd) { bd = d; best = p; }
        });
        if (!best) { ring.style.display = "none"; hideTip(); return; }
        ring.setAttribute("cx", best._x); ring.setAttribute("cy", best._y); ring.style.display = "";
        showTip(ev.clientX, ev.clientY, o.tooltip(best));
      });
      overlay.addEventListener("pointerleave", function () { ring.style.display = "none"; hideTip(); });
      container.replaceChildren(svg);
    }
    var resp = responsive(container, render);
    return { update: function (points, labelIds) { o.points = points; o.labelIds = labelIds; resp.refresh(); } };
  }

  // ---- sparkline -----------------------------------------------------------------
  function sparkline(container, values, opts) {
    opts = opts || {};
    responsive(container, function (W) {
      var H = 30, vals = values.filter(function (v) { return v !== null && v !== undefined; });
      if (vals.length < 2) { container.replaceChildren(); return; }
      var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
      var x = linear(0, values.length - 1, 3, W - 5);
      var y = opts.invert ? linear(lo, hi, 4, H - 4) : linear(lo, hi, H - 4, 4);
      if (opts.log) {
        y = opts.invert ? logScale(lo, hi, 4, H - 4) : logScale(lo, hi, H - 4, 4);
      }
      var d = values.map(function (v, i) { return (i ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1); }).join("");
      var li = values.length - 1;
      container.replaceChildren(s("svg", { class: "spark", width: W, height: H, viewBox: "0 0 " + W + " " + H, "aria-hidden": "true" },
        s("path", { d: d, fill: "none", "stroke-width": 1.5, "stroke-linejoin": "round", "stroke-linecap": "round", style: { stroke: "var(--context-1)" } }),
        s("circle", { cx: x(li), cy: y(values[li]), r: 3.5, "stroke-width": 2, style: { fill: "var(--series-1)", stroke: "var(--surface-1)" } })));
    });
  }

  global.Charts = {
    h: h, s: s, fmtInt: fmtInt, fmtCompact: fmtCompact, fmtDec: fmtDec, fmtSigned: fmtSigned, fmtPrice: fmtPrice,
    showTip: showTip, showTipAt: showTipAt, hideTip: hideTip, tipContent: tipContent, legend: legend,
    lineChart: lineChart, columnChart: columnChart, scatter: scatter, sparkline: sparkline, responsive: responsive,
  };
})(window);
