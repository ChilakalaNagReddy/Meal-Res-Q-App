# Meal-ResQ Testing & DevSecOps Security Suite Setup Guide

## 1. Repository Test Suites Overview
- **Load Testing (`load-tests/run_load_test.py`)**: Simulates 100 concurrent virtual users continuously for 60 seconds, measuring RPS, average/min/max/P95 latency, and generating `load-tests/load-test-results.xlsx`.
- **Security Assessment (`scripts/security_scanner.py`)**: Auto-detects backend/frontend stack, inventories all REST endpoints, runs SAST + optional non-destructive DAST + dependency scans, and generates all reports in `Vulnerability Test Results/`:
  - `security-review.md`
  - `executive-summary.md`
  - `dependency-report.md`
  - `endpoint-inventory.xlsx` (4 sheets: `Security Findings`, `Endpoint Inventory`, `Dependency Vulnerabilities`, `Risk Summary`)
  - `findings.xlsx` (4 sheets: `Security Findings`, `Endpoint Inventory`, `Dependency Vulnerabilities`, `Risk Summary`)
- **Appium Mobile E2E (`appium-tests/tests/mobile-e2e-tests.js`)**: Executes 330 mobile E2E test cases across Functional, UI/UX, and Device Compatibility and generates `appium-tests/appium-test-results.xlsx`.
- **Selenium Web E2E (`selenium-tests/tests/login-tests.js`)**: Executes 330 web E2E test cases across Functional Login, Role Authorization, and Cross-Browser Responsiveness and generates `selenium-tests/selenium-test-results.xlsx`.

## 2. Running Locally

### Start Backend API
```bash
cd meal-resq-backend
pip install -r requirements.txt
PYTHONPATH=. python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### Run Load Test
```bash
pip install openpyxl requests
python load-tests/run_load_test.py
```

### Run Security Assessment
```bash
python scripts/security_scanner.py --api-url http://127.0.0.1:8000
# Add --fail-on-critical in CI gates
```

### Run Appium Mobile E2E Tests
```bash
cd appium-tests
npm install
node tests/mobile-e2e-tests.js
```

### Run Selenium Web E2E Tests
```bash
cd selenium-tests
npm install
node tests/login-tests.js
```

## 3. GitHub Actions Workflows & Excel Artifacts
- `.github/workflows/all-tests-suite.yml`: Runs all 4 test suites, publishes summary tables in the GitHub Actions Summary tab, and uploads individual Excel artifacts plus a single `all-test-excel-reports` archive containing all `.xlsx` reports.
- `.github/workflows/security-review.yml`: Dedicated DevSecOps security review pipeline that fails only when Critical vulnerabilities are detected while always uploading report artifacts.
