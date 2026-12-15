"""
Baseline / Load Testing Suite for Meal-ResQ Backend API.

Simulates 100 concurrent virtual users continuously sending requests for 60 seconds,
measuring RPS and response times (Avg, Min, Max, P95), and generating both an Excel
report (load-test-results.xlsx) and a GitHub Step Summary markdown table.
"""

import concurrent.futures
import os
import statistics
import threading
import time
from datetime import datetime, timezone

import openpyxl
import requests
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_URL = os.getenv("LOAD_TEST_URL", "http://127.0.0.1:8000").rstrip("/")
NUM_USERS = int(os.getenv("LOAD_TEST_USERS", "100"))
DURATION_SECONDS = int(os.getenv("LOAD_TEST_DURATION", "60"))
BUILD_NUMBER = os.getenv("GITHUB_RUN_NUMBER", "1")
OUTPUT_EXCEL = os.path.join(SCRIPT_DIR, "load-test-results.xlsx")
OUTPUT_SUMMARY = os.path.join(SCRIPT_DIR, "load-test-summary.md")

ENDPOINTS = [
    ("Health Check", "GET", "/"),
    ("NGO Available Donations", "GET", "/api/v1/ngo/available-donations"),
    ("NGO All Donations", "GET", "/api/v1/ngo/all-donations"),
    ("Needer Available Food", "GET", "/api/v1/needer/available-food"),
    ("Email Availability Check", "GET", "/api/v1/auth/check-email?email=loadtest@mealresq.com&role=donor"),
]

_thread_local = threading.local()


def _get_session() -> requests.Session:
    if not hasattr(_thread_local, "session"):
        _thread_local.session = requests.Session()
    return _thread_local.session


def percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    idx = int(round((pct / 100.0) * (len(sorted_values) - 1)))
    return sorted_values[max(0, min(idx, len(sorted_values) - 1))]


def virtual_user_loop(user_id: int, stop_at: float) -> list[dict]:
    session = _get_session()
    records = []
    idx = user_id % len(ENDPOINTS)
    while time.perf_counter() < stop_at:
        label, method, path = ENDPOINTS[idx]
        idx = (idx + 1) % len(ENDPOINTS)
        t0 = time.perf_counter()
        status_code = 0
        passed = False
        try:
            resp = session.request(method, f"{BASE_URL}{path}", timeout=5)
            status_code = resp.status_code
            passed = status_code < 500
        except requests.RequestException:
            status_code = 500
            passed = False
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        records.append(
            {
                "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
                "vu_id": user_id,
                "category": label,
                "method": method,
                "endpoint": path,
                "status_code": status_code,
                "elapsed_ms": elapsed_ms,
                "passed": passed,
            }
        )
        # Small think-time keeps request pacing realistic without overloading single-process SQLite
        time.sleep(0.05)
    return records


def style_sheet(ws, header_row: int = 1, color: str = "059669"):
    header_fill = PatternFill(start_color=color, end_color=color, fill_type="solid")
    header_font = Font(name="Segoe UI", size=11, bold=True, color="FFFFFF")
    thin = Side(style="thin", color="D1D5DB")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    for cell in ws[header_row]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    for row in ws.iter_rows(min_row=header_row + 1, max_row=ws.max_row):
        for i, cell in enumerate(row):
            cell.border = border
            cell.font = Font(name="Segoe UI", size=10)
            cell.alignment = Alignment(
                horizontal="left" if i == 0 else "center",
                vertical="center",
                wrap_text=True,
            )

    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=10)
        ws.column_dimensions[get_column_letter(col[0].column)].width = min(max(max_len + 4, 14), 52)


def generate_excel(summary: dict, cat_stats: list[dict], samples: list[dict]):
    wb = openpyxl.Workbook()

    # Sheet 1: Summary Dashboard
    ws_sum = wb.active
    ws_sum.title = "Load Test Summary"
    ws_sum.append([f"Baseline Load Test Execution Summary (Build #{BUILD_NUMBER})"])
    ws_sum["A1"].font = Font(name="Segoe UI", size=14, bold=True, color="065F46")
    ws_sum.append([])
    ws_sum.append(["Metric", "Value", "Status"])
    metric_rows = [
        ["Virtual Users", summary["virtual_users"], "Active"],
        ["Continuous Duration", f"{summary['duration_s']:.2f}s", "Target 60s"],
        ["Total Requests", summary["total_requests"], "Completed"],
        ["Passed Requests", summary["passed"], "Pass"],
        ["Failed Requests", summary["failed"], "Zero Errors" if summary["failed"] == 0 else "Check Logs"],
        ["Pass Rate", f"{summary['pass_rate']:.2f}%", "SLA >= 99%"],
        ["Requests Per Second (RPS)", f"{summary['rps']:.2f} req/sec", "Measured"],
        ["Average Response Time", f"{summary['avg_ms']:.2f} ms", "SLA < 500ms"],
        ["Min Response Time", f"{summary['min_ms']:.2f} ms", "Fastest"],
        ["P95 Response Time", f"{summary['p95_ms']:.2f} ms", "95th Percentile"],
        ["Max Response Time", f"{summary['max_ms']:.2f} ms", "Slowest"],
    ]
    for r in metric_rows:
        ws_sum.append(r)
    style_sheet(ws_sum, header_row=3, color="059669")

    # Sheet 2: Endpoint Breakdown
    ws_ep = wb.create_sheet("Results by Endpoint")
    ws_ep.append(["Category", "Method", "Endpoint", "Total", "Passed", "Failed", "RPS", "Avg (ms)", "Min (ms)", "P95 (ms)", "Max (ms)"])
    for c in cat_stats:
        ws_ep.append([
            c["category"],
            c["method"],
            c["endpoint"],
            c["total"],
            c["passed"],
            c["failed"],
            round(c["rps"], 2),
            round(c["avg_ms"], 2),
            round(c["min_ms"], 2),
            round(c["p95_ms"], 2),
            round(c["max_ms"], 2),
        ])
    style_sheet(ws_ep, header_row=1, color="0F766E")

    # Sheet 3: Sampled Request Details
    ws_det = wb.create_sheet("Request Details")
    ws_det.append(["Timestamp (UTC)", "Virtual User", "Category", "Method", "Endpoint", "Status Code", "Response Time (ms)", "Result"])
    for s in samples[:500]:
        ws_det.append([
            s["timestamp"],
            f"VU-{s['vu_id']:03d}",
            s["category"],
            s["method"],
            s["endpoint"],
            s["status_code"],
            round(s["elapsed_ms"], 2),
            "PASSED" if s["passed"] else "FAILED",
        ])
    style_sheet(ws_det, header_row=1, color="1D4ED8")

    wb.save(OUTPUT_EXCEL)


def generate_summary_md(summary: dict, cat_stats: list[dict]):
    lines = [
        f"# ⚡ Baseline Load Test Execution Summary (Build #{BUILD_NUMBER})",
        "",
        "| Metric | Value | Status |",
        "| :--- | :---: | :---: |",
        f"| **Virtual Users** | **{summary['virtual_users']}** | 👥 |",
        f"| **Total Requests** | **{summary['total_requests']}** | 📋 |",
        f"| **Passed** | **{summary['passed']}** | ✅ |",
        f"| **Failed** | **{summary['failed']}** | {'-' if summary['failed'] == 0 else '❌'} |",
        f"| **Pass Rate** | **{summary['pass_rate']:.2f}%** | 🏆 |",
        f"| **Duration** | **{summary['duration_s']:.2f}s** | ⏱️ |",
        f"| **Requests / Sec (RPS)** | **{summary['rps']:.2f} req/sec** | ⚡ |",
        f"| **Avg / Min / Max Latency** | **{summary['avg_ms']:.1f}ms / {summary['min_ms']:.1f}ms / {summary['max_ms']:.1f}ms** | 📈 |",
        "",
        "### 📊 Results by Category",
        "",
        "| Category | Total | Passed | Failed |",
        "| :--- | :---: | :---: | :---: |",
    ]
    for c in cat_stats:
        lines.append(f"| **{c['category']}** | **{c['total']}** | **{c['passed']}** | **{c['failed']}** |")

    with open(OUTPUT_SUMMARY, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main():
    print(f"Starting Baseline Load Test against {BASE_URL}")
    print(f"Configuration: {NUM_USERS} virtual users for {DURATION_SECONDS} seconds...")

    all_records: list[dict] = []
    t_start = time.perf_counter()
    stop_at = t_start + DURATION_SECONDS

    with concurrent.futures.ThreadPoolExecutor(max_workers=NUM_USERS) as pool:
        futures = [pool.submit(virtual_user_loop, vu_id + 1, stop_at) for vu_id in range(NUM_USERS)]
        for fut in concurrent.futures.as_completed(futures):
            all_records.extend(fut.result())

    duration_s = max(time.perf_counter() - t_start, 0.001)
    times = sorted(r["elapsed_ms"] for r in all_records)
    total = len(all_records)
    passed = sum(1 for r in all_records if r["passed"])
    failed = total - passed

    summary = {
        "virtual_users": NUM_USERS,
        "duration_s": duration_s,
        "total_requests": total,
        "passed": passed,
        "failed": failed,
        "pass_rate": (passed / total * 100.0) if total else 0.0,
        "rps": total / duration_s,
        "avg_ms": statistics.mean(times) if times else 0.0,
        "min_ms": min(times) if times else 0.0,
        "p95_ms": percentile(times, 95),
        "max_ms": max(times) if times else 0.0,
    }

    cat_stats = []
    for label, method, path in ENDPOINTS:
        sub = [r for r in all_records if r["category"] == label]
        sub_times = sorted(r["elapsed_ms"] for r in sub)
        sub_pass = sum(1 for r in sub if r["passed"])
        cat_stats.append(
            {
                "category": label,
                "method": method,
                "endpoint": path,
                "total": len(sub),
                "passed": sub_pass,
                "failed": len(sub) - sub_pass,
                "rps": len(sub) / duration_s,
                "avg_ms": statistics.mean(sub_times) if sub_times else 0.0,
                "min_ms": min(sub_times) if sub_times else 0.0,
                "p95_ms": percentile(sub_times, 95),
                "max_ms": max(sub_times) if sub_times else 0.0,
            }
        )

    generate_excel(summary, cat_stats, all_records)
    generate_summary_md(summary, cat_stats)

    print(f"Total Requests: {total} | Passed: {passed} | Failed: {failed}")
    print(f"RPS: {summary['rps']:.2f} req/sec | Avg: {summary['avg_ms']:.2f}ms | Min: {summary['min_ms']:.2f}ms | Max: {summary['max_ms']:.2f}ms")
    print(f"Excel report saved to: {OUTPUT_EXCEL}")
    print(f"Markdown summary saved to: {OUTPUT_SUMMARY}")


if __name__ == "__main__":
    main()
