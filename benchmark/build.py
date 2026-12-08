"""Build the isolated static settlement benchmark into the specified directory."""

import argparse
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))

from data.noisy_ocr_lines import NOISY_OCR_LINES
from ocr.denoise import normalize_lines
from passbook.lines import parse_lines
from passbook.settlement import settle

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("output", type=Path)
output = parser.parse_args().output.resolve()
output.mkdir(parents=True, exist_ok=True)

for name in ("index.html", "app.js", "python-worker.js"):
    shutil.copyfile(ROOT / "benchmark" / name, output / name)

with ZipFile(output / "passbook.zip", "w") as archive:
    for path in sorted((BACKEND / "passbook").glob("*.py")):
        archive.write(path, path.relative_to(BACKEND))

verified = [
    {"date": "20260101", "적요": "", "사용내역": "1분기 부식비",
     "맡기신금액": 10000, "찾으신금액": 0, "잔액": 10000},
    {"date": "20260201", "적요": "", "사용내역": "가상 구매",
     "맡기신금액": 0, "찾으신금액": 1000, "잔액": 9000},
]
cases = [
    {"name": "가상 통장", "rows": parse_lines(normalize_lines(NOISY_OCR_LINES)), "opening": 0},
    {"name": "검산 일치", "rows": verified, "opening": 0},
    {"name": "잔액 수정 후 불일치", "rows": [verified[0], {**verified[1], "잔액": 9001}], "opening": 0},
]
for case in cases:
    case["expected"] = settle(case["rows"], "부식비", 2026, "상반기",
                              opening_balance=case["opening"])

(output / "cases.json").write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")
