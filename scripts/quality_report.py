#!/usr/bin/env python3
"""Weekly quality report for a project run by the my-agents team.

Reads three sources and writes docs/reports/quality/{summary.json, report.md, index.html}:
  1. metrics/cycles.jsonl          one line per agent cycle (written by run-cycle, step 8)
  2. GitHub REST API               merged PRs, issues labelled "escaped", CI runs on the default branch
  3. docs/reports/mutation.json    optional {"score": 0.63, "date": "..."} from the mutation job

Standard library only. Usage:
  python3 quality_report.py                       # in CI: uses GITHUB_REPOSITORY and GITHUB_TOKEN
  python3 quality_report.py --repo owner/name     # locally, with GH_TOKEN or GITHUB_TOKEN set
  python3 quality_report.py --offline             # cycles file only, no GitHub calls
  python3 quality_report.py --sample              # synthetic demo data, clearly marked as such
"""
import argparse, datetime as dt, html, json, os, random, re, statistics, sys, urllib.parse, urllib.request

# Targets are starting hypotheses; override them in docs/quality-targets.json.
TARGETS = {
    "escaped_defect_rate": {"max": 0.05},
    "first_pass_rate": {"min": 0.60},
    "mean_rounds": {"max": 1.0},
    "escalation_rate": {"max": 0.15},
    "weakening_attempts": {"max": 0},
    "ci_success_rate": {"min": 0.90},
    "change_failure_rate": {"max": 0.10},
    "mutation_score": {"min": 0.60},
}

UTC = dt.timezone.utc


def parse_time(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


def week_of(t):
    y, w, _ = t.isocalendar()
    return f"{y}-W{w:02d}"


# ---------------------------------------------------------------- sources
def load_cycles(path):
    rows = []
    if not os.path.exists(path):
        return rows
    for n, line in enumerate(open(path, encoding="utf-8"), 1):
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
            r["_t"] = parse_time(r["date"])
            rows.append(r)
        except (ValueError, KeyError) as e:
            print(f"warning: {path}:{n} skipped ({e})", file=sys.stderr)
    return rows


def gh(repo, path, token, params=None):
    """GET every page of a GitHub REST list endpoint."""
    out, page = [], 1
    while True:
        q = dict(params or {}, per_page=100, page=page)
        url = f"https://api.github.com/repos/{repo}/{path}?{urllib.parse.urlencode(q)}"
        req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": "my-agents-quality-report"})
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.load(resp)
        items = data.get("workflow_runs", data) if isinstance(data, dict) else data
        out += items
        if len(items) < 100 or page >= 20:
            return out
        page += 1


def load_github(repo, token, since, default_branch):
    prs = [p for p in gh(repo, "pulls", token, {"state": "closed", "sort": "updated", "direction": "desc"})
           if p.get("merged_at") and parse_time(p["merged_at"]) >= since]
    issues = [i for i in gh(repo, "issues", token, {"state": "all", "labels": "escaped", "since": since.isoformat()})
              if "pull_request" not in i]
    runs = gh(repo, "actions/runs", token, {"branch": default_branch, "created": f">={since.date().isoformat()}"})
    merged = [{"number": p["number"], "merged_at": p["merged_at"], "title": p["title"]} for p in prs]
    escaped = []
    for i in issues:
        m = re.search(r"#(\d+)", (i.get("body") or "").split("###")[1] if "###" in (i.get("body") or "") else (i.get("body") or ""))
        escaped.append({"number": i["number"], "title": i["title"], "created_at": i["created_at"],
                        "closed_at": i.get("closed_at"), "caused_by_pr": int(m.group(1)) if m else None})
    ci = [{"conclusion": r.get("conclusion"), "started": r.get("run_started_at") or r.get("created_at"),
           "updated": r.get("updated_at"), "name": r.get("name")} for r in runs if r.get("status") == "completed"]
    return merged, escaped, ci


# ---------------------------------------------------------------- sample data
def sample(weeks, now):
    """Synthetic data that improves over time, for previewing the dashboard."""
    rnd = random.Random(7)
    cycles, merged, escaped, ci = [], [], [], []
    pr = 100
    for w in range(weeks):
        start = now - dt.timedelta(weeks=weeks - w)
        skill = w / max(1, weeks - 1)
        version = "2.0.0" if w < weeks // 2 else "2.1.0"
        for _ in range(rnd.randint(4, 7)):
            t = start + dt.timedelta(hours=rnd.randint(1, 160))
            rounds = max(0, int(rnd.gauss(1.6 - 1.2 * skill, 0.8)))
            verdict = "OWNER DECISION" if rounds >= 2 and rnd.random() < 0.35 else "ACCEPTED"
            pr += 1
            cycles.append({"cycle_id": f"c{pr}", "date": t.isoformat(), "task": "sample task", "pr": pr,
                           "plugin_version": version, "rounds": min(rounds, 3), "verdict": verdict,
                           "breaker_findings": {"critical": int(rnd.random() < 0.1), "high": rnd.randint(0, 2),
                                                "medium": rnd.randint(0, 3), "low": rnd.randint(0, 2)},
                           "review_mustfix": rnd.randint(0, 3), "weakening_attempts": int(rnd.random() < 0.15 * (1 - skill)),
                           "requirements": {"in_scope": 4, "proven": 4 if verdict == "ACCEPTED" else 3},
                           "tokens": {"new": rnd.randint(150, 900) * 1000, "cached": rnd.randint(500, 3000) * 1000},
                           "wall_minutes": rnd.randint(25, 140), "_t": t})
            if verdict == "ACCEPTED":
                merged.append({"number": pr, "merged_at": (t + dt.timedelta(hours=3)).isoformat(), "title": "sample"})
                if rnd.random() < 0.14 - 0.11 * skill:
                    c = t + dt.timedelta(days=rnd.randint(1, 5))
                    escaped.append({"number": 900 + pr, "title": "sample escaped defect", "created_at": c.isoformat(),
                                    "closed_at": (c + dt.timedelta(hours=rnd.randint(2, 40))).isoformat(), "caused_by_pr": pr})
        for _ in range(rnd.randint(10, 18)):
            t = start + dt.timedelta(hours=rnd.randint(1, 160))
            ok = rnd.random() < 0.82 + 0.14 * skill
            ci.append({"conclusion": "success" if ok else "failure", "started": t.isoformat(),
                       "updated": (t + dt.timedelta(minutes=rnd.randint(6, 14))).isoformat(), "name": "ci"})
    return cycles, merged, escaped, ci, {"score": 0.58 + 0.08 * rnd.random(), "date": now.date().isoformat()}


# ---------------------------------------------------------------- metrics
def ratio(a, b):
    return a / b if b else None


def compute(cycles, merged, escaped, ci, mutation, since):
    cyc = [c for c in cycles if c["_t"] >= since]
    first_pass = [c for c in cyc if c.get("verdict") == "ACCEPTED" and c.get("rounds", 0) == 0]
    escalated = [c for c in cyc if c.get("verdict") == "OWNER DECISION"]
    caused = {e["caused_by_pr"] for e in escaped if e.get("caused_by_pr")}
    restore = [(parse_time(e["closed_at"]) - parse_time(e["created_at"])).total_seconds() / 3600
               for e in escaped if e.get("closed_at")]
    ci_dur = [(parse_time(r["updated"]) - parse_time(r["started"])).total_seconds() / 60 for r in ci if r["updated"] and r["started"]]
    sev = {k: sum(c.get("breaker_findings", {}).get(k, 0) for c in cyc) for k in ("critical", "high", "medium", "low")}
    req_in = sum(c.get("requirements", {}).get("in_scope", 0) for c in cyc)
    req_ok = sum(c.get("requirements", {}).get("proven", 0) for c in cyc)
    tokens = [c["tokens"]["new"] for c in cyc if isinstance(c.get("tokens", {}).get("new"), (int, float))]
    k = {
        "cycles": len(cyc),
        "merged_prs": len(merged),
        "escaped_defects": len(escaped),
        "escaped_defect_rate": ratio(len(escaped), len(merged)),
        "change_failure_rate": ratio(len([p for p in merged if p["number"] in caused]), len(merged)),
        "median_hours_to_restore": statistics.median(restore) if restore else None,
        "first_pass_rate": ratio(len(first_pass), len(cyc)),
        "mean_rounds": statistics.mean([c.get("rounds", 0) for c in cyc]) if cyc else None,
        "escalation_rate": ratio(len(escalated), len(cyc)),
        "weakening_attempts": sum(c.get("weakening_attempts", 0) for c in cyc),
        "requirement_proof_rate": ratio(req_ok, req_in),
        "breaker_findings": sev,
        "median_new_tokens_per_cycle": statistics.median(tokens) if tokens else None,
        "ci_runs": len(ci),
        "ci_success_rate": ratio(len([r for r in ci if r["conclusion"] == "success"]), len(ci)),
        "ci_median_minutes": statistics.median(ci_dur) if ci_dur else None,
        "mutation_score": (mutation or {}).get("score"),
    }
    weeks = {}
    for c in cyc:
        w = weeks.setdefault(week_of(c["_t"]), {"cycles": 0, "first_pass": 0, "rounds": 0, "findings": 0, "merged": 0, "escaped": 0})
        w["cycles"] += 1
        w["first_pass"] += c in first_pass
        w["rounds"] += c.get("rounds", 0)
        w["findings"] += sum(c.get("breaker_findings", {}).values())
    for p in merged:
        weeks.setdefault(week_of(parse_time(p["merged_at"])), {"cycles": 0, "first_pass": 0, "rounds": 0, "findings": 0, "merged": 0, "escaped": 0})["merged"] += 1
    for e in escaped:
        weeks.setdefault(week_of(parse_time(e["created_at"])), {"cycles": 0, "first_pass": 0, "rounds": 0, "findings": 0, "merged": 0, "escaped": 0})["escaped"] += 1
    keys = sorted(weeks)
    def roll(i, a, b):
        win = [weeks[x] for x in keys[max(0, i - 3): i + 1]]
        return ratio(sum(w[a] for w in win), sum(w[b] for w in win))
    for i, wk in enumerate(keys):
        weeks[wk]["fp_roll"] = roll(i, "first_pass", "cycles")
        weeks[wk]["esc_roll"] = roll(i, "escaped", "merged")
        weeks[wk]["find_roll"] = roll(i, "findings", "cycles")
    weekly = [{"week": wk, **v, "first_pass_rate": ratio(v["first_pass"], v["cycles"]),
               "escaped_defect_rate": ratio(v["escaped"], v["merged"]),
               "findings_per_cycle": ratio(v["findings"], v["cycles"])} for wk, v in sorted(weeks.items())]
    versions = {}
    for c in cyc:
        v = versions.setdefault(c.get("plugin_version", "unknown"), [])
        v.append(c)
    by_version = [{"version": ver, "cycles": len(cs),
                   "first_pass_rate": ratio(len([c for c in cs if c in first_pass]), len(cs)),
                   "mean_rounds": statistics.mean([c.get("rounds", 0) for c in cs]),
                   "escaped": len([c for c in cs if c.get("pr") in caused])} for ver, cs in sorted(versions.items())]
    return k, weekly, by_version


def low_data(k):
    return k["cycles"] < 10 or k["merged_prs"] < 20


def status(name, value, targets):
    t = targets.get(name)
    if value is None or not t:
        return "none", "No data" if value is None else "No target"
    if "max" in t:
        if value <= t["max"]:
            return "good", "On target"
        return ("warning", "Near target") if value <= t["max"] * 1.5 + 0.0001 else ("critical", "Off target")
    if value >= t["min"]:
        return "good", "On target"
    return ("warning", "Near target") if value >= t["min"] * 0.85 else ("critical", "Off target")


# ---------------------------------------------------------------- output
def pct(v):
    return "–" if v is None else f"{v * 100:.0f}%"


def num(v, d=1):
    return "–" if v is None else (f"{v:.{d}f}" if isinstance(v, float) else str(v))


def target_text(name, targets):
    t = targets.get(name, {})
    if not t:
        return ""
    is_pct = name.endswith("rate") or name == "mutation_score"
    v = t.get("max", t.get("min"))
    return ("≤ " if "max" in t else "≥ ") + (pct(v) if is_pct else num(v))


def markdown(k, weekly, by_version, targets, repo, since, is_sample):
    rows = [("Escaped defect rate", pct(k["escaped_defect_rate"]), "escaped_defect_rate"),
            ("Change failure rate", pct(k["change_failure_rate"]), "change_failure_rate"),
            ("First-pass acceptance", pct(k["first_pass_rate"]), "first_pass_rate"),
            ("Mean fix rounds", num(k["mean_rounds"]), "mean_rounds"),
            ("Escalation rate", pct(k["escalation_rate"]), "escalation_rate"),
            ("Test-weakening attempts", num(k["weakening_attempts"]), "weakening_attempts"),
            ("CI success on default branch", pct(k["ci_success_rate"]), "ci_success_rate"),
            ("Mutation score", pct(k["mutation_score"]), "mutation_score")]
    out = [f"# Quality report: {repo}", "",
           ("> **Sample data** – generated for a preview, not real measurements.\n" if is_sample else ""),
           (f"> **Too little data to trust the rates** ({k['cycles']} cycles, {k['merged_prs']} merged PRs; about 10 and 20 needed).\n" if low_data(k) else ""),
           f"Window: since {since.date()} · cycles: {k['cycles']} · merged PRs: {k['merged_prs']} · escaped defects: {k['escaped_defects']}", "",
           "| Metric | Value | Target | Status |", "|---|---|---|---|"]
    for label, val, key in rows:
        out.append(f"| {label} | {val} | {target_text(key, targets)} | {status(key, k[key], targets)[1]} |")
    out += ["", f"Median time to restore: {num(k['median_hours_to_restore'])} h · CI median duration: {num(k['ci_median_minutes'])} min · "
            f"Median new tokens per cycle: {num(k['median_new_tokens_per_cycle'], 0)}",
            f"Breaker findings: critical {k['breaker_findings']['critical']}, high {k['breaker_findings']['high']}, "
            f"medium {k['breaker_findings']['medium']}, low {k['breaker_findings']['low']}", "",
            "## By plugin version", "", "| Version | Cycles | First-pass | Mean rounds | Escaped |", "|---|---|---|---|---|"]
    out += [f"| {v['version']} | {v['cycles']} | {pct(v['first_pass_rate'])} | {num(v['mean_rounds'])} | {v['escaped']} |" for v in by_version]
    out += ["", "## Weekly", "", "| Week | Cycles | First-pass | Mean rounds | Breaker findings / cycle | Merged | Escaped | Escaped rate |", "|---|---|---|---|---|---|---|---|"]
    out += [f"| {w['week']} | {w['cycles']} | {pct(w['first_pass_rate'])} | {num(ratio(w['rounds'], w['cycles']))} | {num(w['findings_per_cycle'])} | "
            f"{w['merged']} | {w['escaped']} | {pct(w['escaped_defect_rate'])} |" for w in weekly]
    return "\n".join(out) + "\n"


def line_chart(title, sub, points, target, fmt, cid):
    """One series over weeks: 2px line, 8px markers, dashed target, crosshair tooltip via data attributes."""
    W, H, L, R, T, B = 420, 210, 40, 12, 14, 30
    vals = [v for _, v in points if v is not None]
    top = max(vals + [target or 0, 0.0001]) * 1.15
    xs = [L + i * (W - L - R) / max(1, len(points) - 1) for i in range(len(points))]
    y = lambda v: T + (H - T - B) * (1 - v / top)
    grid = "".join(f'<line x1="{L}" x2="{W - R}" y1="{y(top * f / 1.15):.1f}" y2="{y(top * f / 1.15):.1f}" class="grid"/>'
                   f'<text x="{L - 6}" y="{y(top * f / 1.15) + 4:.1f}" class="tick" text-anchor="end">{fmt(top * f / 1.15)}</text>'
                   for f in (0, 0.5, 1))
    path = " ".join(f"{'M' if i == 0 or points[i - 1][1] is None else 'L'}{xs[i]:.1f},{y(v):.1f}"
                    for i, (_, v) in enumerate(points) if v is not None)
    dots = "".join(f'<circle cx="{xs[i]:.1f}" cy="{y(v):.1f}" r="4" class="dot"/>' for i, (_, v) in enumerate(points) if v is not None)
    hits = "".join(f'<rect x="{xs[i] - (W - L - R) / max(1, len(points) - 1) / 2:.1f}" y="{T}" width="{(W - L - R) / max(1, len(points) - 1):.1f}" '
                   f'height="{H - T - B}" class="hit" tabindex="0" data-x="{xs[i]:.1f}" data-label="{html.escape(wk)}" data-value="{html.escape(fmt(v) if v is not None else "no data")}"/>'
                   for i, (wk, v) in enumerate(points))
    xl = "".join(f'<text x="{xs[i]:.1f}" y="{H - 8}" class="tick" text-anchor="{"end" if i == len(points) - 1 else "start" if i == 0 else "middle"}">{html.escape(wk[-3:])}</text>'
                 for i, (wk, _) in enumerate(points) if i % max(1, len(points) // 6) == 0 or i == len(points) - 1)
    tl = (f'<line x1="{L}" x2="{W - R}" y1="{y(target):.1f}" y2="{y(target):.1f}" class="target"/>'
          f'<text x="{W - R}" y="{y(target) - 5:.1f}" class="tick" text-anchor="end">target {fmt(target)}</text>') if target is not None else ""
    return (f'<figure class="card chart" id="{cid}"><figcaption><h3>{html.escape(title)}</h3><p>{html.escape(sub)}</p></figcaption>'
            f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="{html.escape(title)}">{grid}{tl}<path d="{path}" class="line"/>{dots}{xl}'
            f'<line class="xhair" x1="0" x2="0" y1="{T}" y2="{H - B}"/>{hits}</svg></figure>')


def dashboard(k, weekly, by_version, targets, repo, since, is_sample, generated):
    icons = {"good": "✓", "warning": "!", "critical": "✕", "none": "–"}
    tiles = [("Escaped defect rate", pct(k["escaped_defect_rate"]), "escaped_defect_rate", f"{k['escaped_defects']} escaped of {k['merged_prs']} merged PRs"),
             ("First-pass acceptance", pct(k["first_pass_rate"]), "first_pass_rate", f"Judge accepted with no fix round, {k['cycles']} cycles"),
             ("Mean fix rounds", num(k["mean_rounds"]), "mean_rounds", "Rounds before the Judge accepted"),
             ("Escalation rate", pct(k["escalation_rate"]), "escalation_rate", "Cycles that needed an owner decision"),
             ("Test-weakening attempts", num(k["weakening_attempts"]), "weakening_attempts", "Caught by the Judge"),
             ("CI success on main", pct(k["ci_success_rate"]), "ci_success_rate", f"{k['ci_runs']} runs, median {num(k['ci_median_minutes'])} min"),
             ("Change failure rate", pct(k["change_failure_rate"]), "change_failure_rate", f"Median restore {num(k['median_hours_to_restore'])} h"),
             ("Mutation score", pct(k["mutation_score"]), "mutation_score", "Share of injected bugs the tests catch")]
    tile_html = ""
    for label, val, key, note in tiles:
        st, word = status(key, k[key], targets)
        tile_html += (f'<div class="card tile"><p class="label">{label}</p><p class="value">{val}</p>'
                      f'<p class="status s-{st}"><span aria-hidden="true">{icons[st]}</span> {word}'
                      f'<span class="tgt"> · target {target_text(key, targets)}</span></p><p class="note">{html.escape(note)}</p></div>')
    fp = [(w["week"], w["fp_roll"]) for w in weekly]
    er = [(w["week"], w["esc_roll"]) for w in weekly]
    fc = [(w["week"], w["find_roll"]) for w in weekly]
    charts = (line_chart("First-pass acceptance", "Share of cycles the Judge accepted with no fix round. Rolling 4 weeks.", fp, targets["first_pass_rate"]["min"], pct, "c1")
              + line_chart("Escaped defect rate", "Production bugs labelled escaped ÷ PRs merged. Rolling 4 weeks.", er, targets["escaped_defect_rate"]["max"], pct, "c2")
              + line_chart("Breaker findings per cycle", "All severities, rolling 4 weeks. Fewer findings with flat escapes: better Makers. With rising escapes: a weaker Breaker.", fc, None, lambda v: f"{v:.1f}", "c3"))
    ver = "".join(f"<tr><td>{html.escape(v['version'])}</td><td>{v['cycles']}</td><td>{pct(v['first_pass_rate'])}</td><td>{num(v['mean_rounds'])}</td><td>{v['escaped']}</td></tr>" for v in by_version)
    wk = "".join(f"<tr><td>{w['week']}</td><td>{w['cycles']}</td><td>{pct(w['first_pass_rate'])}</td><td>{num(ratio(w['rounds'], w['cycles']))}</td>"
                 f"<td>{num(w['findings_per_cycle'])}</td><td>{w['merged']}</td><td>{w['escaped']}</td><td>{pct(w['escaped_defect_rate'])}</td></tr>" for w in weekly)
    sev = k["breaker_findings"]
    banner = '<p class="sample" role="note"><strong>Sample data.</strong> Generated to preview the dashboard, not real measurements.</p>' if is_sample else ""
    if low_data(k):
        banner += f'<p class="sample" role="note"><strong>Too little data to trust the rates.</strong> {k["cycles"]} cycles and {k["merged_prs"]} merged PRs in the window; rates become meaningful from about 10 cycles and 20 merged PRs.</p>'
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Quality Dashboard</title><style>
:root{{color-scheme:light;--page:#f9f9f9;--surface:#ffffff;--ink:#191919;--ink2:#666666;--grid:#e7e7e7;--series:#257de0;--good:#0aac23;--warning:#fbb315;--critical:#dc3c3d;--goodtext:#006c10;--warntext:#8a5a00;--crittext:#b32a2b}}
@media (prefers-color-scheme:dark){{:root:not([data-theme=light]){{color-scheme:dark;--page:#0b0b0b;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;--series:#338ced;--goodtext:#0aac23;--warntext:#fbb315;--crittext:#eb6263}}}}
:root[data-theme=dark]{{color-scheme:dark;--page:#0b0b0b;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;--series:#338ced;--goodtext:#0aac23;--warntext:#fbb315;--crittext:#eb6263}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--page);color:var(--ink);font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}}
main{{max-width:1200px;margin:0 auto;padding:28px 16px 48px}}h1{{font-size:26px;margin:0 0 4px}}h2{{font-size:18px;margin:32px 0 12px}}h3{{font-size:15px;margin:0}}
.meta,.note,figcaption p,.tick{{color:var(--ink2)}}.meta{{margin:0 0 20px}}.sample{{background:var(--surface);border:1px dashed var(--ink2);border-radius:8px;padding:10px 14px}}
.tiles{{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}}.card{{background:var(--surface);border:1px solid var(--grid);border-radius:10px;padding:14px 16px}}
.label{{margin:0;font-weight:600}}.value{{margin:4px 0;font-size:32px;font-weight:650;font-variant-numeric:tabular-nums}}.status{{margin:0;font-weight:600}}.tgt{{font-weight:400;color:var(--ink2)}}.note{{margin:4px 0 0;font-size:13px}}
.s-good{{color:var(--goodtext)}}.s-warning{{color:var(--warntext)}}.s-critical{{color:var(--crittext)}}.s-none{{color:var(--ink2)}}
.charts{{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}}figure{{margin:0;position:relative}}figcaption p{{margin:2px 0 8px;font-size:13px}}svg{{width:100%;height:auto;display:block}}
.grid{{stroke:var(--grid);stroke-width:1}}.tick{{font-size:12px;fill:var(--ink2)}}.line{{fill:none;stroke:var(--series);stroke-width:2;stroke-linejoin:round}}.dot{{fill:var(--series);stroke:var(--surface);stroke-width:2}}
.target{{stroke:var(--ink2);stroke-width:1;stroke-dasharray:4 4}}.hit{{fill:transparent;cursor:crosshair;outline:none}}.xhair{{stroke:var(--ink2);stroke-width:1;opacity:0}}
.tip{{position:absolute;pointer-events:none;background:var(--ink);color:var(--surface);padding:6px 10px;border-radius:6px;font-size:13px;display:none;white-space:nowrap}}.tip strong{{display:block;font-size:15px}}
.scroll{{overflow-x:auto}}table{{border-collapse:collapse;width:100%;background:var(--surface);font-variant-numeric:tabular-nums}}th,td{{text-align:left;padding:7px 10px;border-bottom:1px solid var(--grid);white-space:nowrap}}th{{color:var(--ink2);font-weight:600}}
</style></head><body><main>
<h1>Quality Dashboard</h1><p class="meta">{html.escape(repo)} · since {since.date()} · generated {generated}</p>{banner}
<h2>Outcome and process</h2><div class="tiles">{tile_html}</div>
<h2>Trends</h2><div class="charts">{charts}</div>
<h2>By plugin version</h2><p class="meta">Did the Healer's and the plugin's changes help? Compare versions.</p>
<div class="scroll"><table><thead><tr><th>Version</th><th>Cycles</th><th>First-pass</th><th>Mean rounds</th><th>Escaped defects</th></tr></thead><tbody>{ver}</tbody></table></div>
<h2>Breaker findings</h2><p class="meta">Critical {sev['critical']} · High {sev['high']} · Medium {sev['medium']} · Low {sev['low']} · Requirements proven {pct(k['requirement_proof_rate'])} · Median new tokens per cycle {num(k['median_new_tokens_per_cycle'], 0)}</p>
<h2>Weekly table</h2><div class="scroll"><table><thead><tr><th>Week</th><th>Cycles</th><th>First-pass</th><th>Mean rounds</th><th>Findings / cycle</th><th>Merged</th><th>Escaped</th><th>Escaped rate</th></tr></thead><tbody>{wk}</tbody></table></div>
</main><script>
document.querySelectorAll('figure.chart').forEach(function(fig){{
  var svg=fig.querySelector('svg'),x=fig.querySelector('.xhair'),tip=document.createElement('div');tip.className='tip';fig.appendChild(tip);
  function show(r){{x.setAttribute('x1',r.dataset.x);x.setAttribute('x2',r.dataset.x);x.style.opacity=1;tip.textContent='';
    var s=document.createElement('strong');s.textContent=r.dataset.value;tip.appendChild(s);tip.appendChild(document.createTextNode(r.dataset.label));tip.style.display='block';
    var b=svg.getBoundingClientRect(),f=fig.getBoundingClientRect(),px=b.left-f.left+(+r.dataset.x/svg.viewBox.baseVal.width)*b.width;tip.style.left=Math.min(px+10,f.width-tip.offsetWidth-4)+'px';tip.style.top=(b.top-f.top+12)+'px';}}
  function hide(){{x.style.opacity=0;tip.style.display='none';}}
  svg.querySelectorAll('.hit').forEach(function(r){{r.addEventListener('pointerenter',function(){{show(r)}});r.addEventListener('focus',function(){{show(r)}});r.addEventListener('pointerleave',hide);r.addEventListener('blur',hide);}});
}});
</script></body></html>
"""


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "local/project"))
    ap.add_argument("--branch", default=os.environ.get("DEFAULT_BRANCH", "main"))
    ap.add_argument("--cycles", default="metrics/cycles.jsonl")
    ap.add_argument("--mutation", default="docs/reports/mutation.json")
    ap.add_argument("--targets", default="docs/quality-targets.json")
    ap.add_argument("--weeks", type=int, default=12)
    ap.add_argument("--out", default="docs/reports/quality")
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--sample", action="store_true")
    a = ap.parse_args()

    now = dt.datetime.now(UTC)
    since = now - dt.timedelta(weeks=a.weeks)
    targets = dict(TARGETS)
    if os.path.exists(a.targets):
        targets.update(json.load(open(a.targets)))
    if a.sample:
        cycles, merged, escaped, ci, mutation = sample(a.weeks, now)
        repo = a.repo if a.repo != "local/project" else "sample/project"
    else:
        cycles = load_cycles(a.cycles)
        mutation = json.load(open(a.mutation)) if os.path.exists(a.mutation) else None
        merged, escaped, ci = ([], [], []) if a.offline else load_github(a.repo, os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN"), since, a.branch)
        repo = a.repo
    k, weekly, by_version = compute(cycles, merged, escaped, ci, mutation, since)
    os.makedirs(a.out, exist_ok=True)
    generated = now.strftime("%Y-%m-%d %H:%M UTC")
    json.dump({"repo": repo, "since": since.isoformat(), "generated": generated, "sample": a.sample, "kpis": k,
               "weekly": weekly, "by_version": by_version, "targets": targets}, open(os.path.join(a.out, "summary.json"), "w"), indent=2)
    open(os.path.join(a.out, "report.md"), "w").write(markdown(k, weekly, by_version, targets, repo, since, a.sample))
    open(os.path.join(a.out, "index.html"), "w").write(dashboard(k, weekly, by_version, targets, repo, since, a.sample, generated))
    print(f"wrote {a.out}/index.html, report.md, summary.json ({k['cycles']} cycles, {k['merged_prs']} merged PRs, {k['escaped_defects']} escaped)")


if __name__ == "__main__":
    main()
