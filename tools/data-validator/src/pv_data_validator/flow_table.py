"""Side-by-side flow table from sim-validate reports (one column per report, e.g. seeds 1-160 and
161-320), gaps ranked by the largest |z| across the reports.

    python -m pv_data_validator.flow_table A.json B.json [--labels 1-160,161-320] [--base X.json,Y.json]

With --base (the matching baseline reports, same order) each cell shows "base → now".
"""

from __future__ import annotations

import argparse
import json
import re

Z_RE = re.compile(r"z=([+-]?\d+(?:\.\d+)?)")


def _rows(report: dict) -> dict[str, dict]:
    out = {}
    for m in report["metrics"]:
        if m["metric"] == "flow":
            out[m["dims"]["measure"]] = m
        elif m["metric"] == "plant_time_s" and m["dims"] == {"stat": "mean"}:
            out["plant_time_mean_s"] = m
    return out


def _z(m: dict | None) -> float | None:
    if not m:
        return None
    hit = Z_RE.search(m.get("note") or "")
    return float(hit.group(1)) if hit else None


def _fmt(v, unit) -> str:
    if v is None:
        return "—"
    return f"{v:.1f}s" if unit == "s" else f"{v:.3f}"


def table(reports: list[dict], labels: list[str], bases: list[dict] | None = None) -> str:
    rows = [_rows(r) for r in reports]
    brows = [_rows(b) for b in bases] if bases else None
    keys = sorted({k for r in rows for k in r})

    def rank(k):
        zs = [abs(z) for z in (_z(r.get(k)) for r in rows) if z is not None]
        return -(max(zs) if zs else -1)

    head = "| # | Measure | VCT | VCT 95% CI | " + " | ".join(f"Sim {l}" for l in labels) + " | z | In band |"
    lines = [head, "|" + "---|" * (6 + len(labels))]
    for i, k in enumerate(sorted(keys, key=rank), 1):
        ref = next((r[k] for r in rows if k in r), {})
        unit = ref.get("unit", "rate")
        real = ref.get("realRate")
        ci = ref.get("realWilson")
        cells = []
        for j, r in enumerate(rows):
            m = r.get(k)
            now = _fmt(m.get("simValue") if m else None, unit)
            if brows is not None:
                b = brows[j].get(k)
                now = f"{_fmt(b.get('simValue') if b else None, unit)} → {now}"
            cells.append(now)
        zs = [_z(r.get(k)) for r in rows]
        band = ["✅" if (r.get(k) or {}).get("withinTolerance") else ("—" if (r.get(k) or {}).get("withinTolerance") is None else "❌") for r in rows]
        lines.append(f"| {i} | {k} | {_fmt(real, unit)} | "
                     + ("—" if not ci else f"[{_fmt(ci[0], unit)}, {_fmt(ci[1], unit)}]") + " | "
                     + " | ".join(cells) + " | " + " / ".join("—" if z is None else f"{z:+.1f}" for z in zs)
                     + " | " + " ".join(band) + " |")
    return "\n".join(lines) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("reports", nargs="+")
    ap.add_argument("--labels")
    ap.add_argument("--base")
    a = ap.parse_args(argv)
    reports = [json.load(open(p, encoding="utf-8")) for p in a.reports]
    labels = a.labels.split(",") if a.labels else [str(i + 1) for i in range(len(reports))]
    bases = [json.load(open(p, encoding="utf-8")) for p in a.base.split(",")] if a.base else None
    print(table(reports, labels, bases), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
