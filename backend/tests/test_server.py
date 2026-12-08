"""server.py — FastAPI 엔드포인트 회귀 테스트.

fastapi/httpx가 없는 환경에서는 통째로 건너뛴다(핵심 파이프라인 테스트는
그대로 돌아간다). 설치되어 있으면 세 엔드포인트의 계약을 확인한다.
"""

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

import server  # noqa: E402
from data.noisy_ocr_lines import NOISY_OCR_LINES  # noqa: E402
from ocr.denoise import normalize_lines  # noqa: E402
from passbook.lines import parse_lines  # noqa: E402
from passbook.review import review_transactions  # noqa: E402

client = TestClient(server.app)


def _synthetic_review_items():
    return review_transactions(parse_lines(normalize_lines(NOISY_OCR_LINES)))["items"]


def test_index_serves_html():
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]


def test_index_assets_are_served():
    """index.html이 부르는 스타일 · 스크립트가 맞는 종류로 나가야 화면이 그려진다."""
    page = client.get("/").text
    for path, kind in (("/app.css", "text/css"), ("/app.js", "text/javascript")):
        assert f'"{path[1:]}"' in page
        r = client.get(path)
        assert r.status_code == 200
        assert kind in r.headers["content-type"]


def test_post_merges_and_reviews():
    # mock 엔진은 이미지 내용을 무시하고 fixture를 돌려준다 -> 파이프라인 전 구간 확인
    files = [("files", ("a.jpg", b"x", "image/jpeg"))]
    r = client.post("/api/review", files=files, data={"engine": "mock"})
    assert r.status_code == 200
    body = r.json()
    assert body["items"]                       # 거래가 인식됐다
    assert body["summary"]["전체"] == len(body["items"])
    assert "병합" in body and "order" in body["병합"]


def test_post_rejects_unknown_engine():
    files = [("files", ("a.jpg", b"x", "image/jpeg"))]
    r = client.post("/api/review", files=files, data={"engine": "nope"})
    assert r.status_code == 400


def test_settlement_from_synthetic_review():
    # 합성 OCR 검토 데이터(부식비 통장)를 그대로 정산에 넘긴다.
    items = _synthetic_review_items()
    body = {"통장": "부식비", "연도": 2026, "반기": "상반기", "items": items}
    r = client.post("/api/settlement", json=body)
    assert r.status_code == 200
    result = r.json()
    assert [m["월"] for m in result["월별"]] == [1, 2, 3, 4, 5, 6]
    assert result["총괄"]["예산액"] == 736_000 * 2          # OCR이 '3분기'의 숫자를 잃어도 보조금
    assert result["총괄"]["이자"] == 17                     # '결산이 자'로 읽혀도 이자
    assert [p["사용내역"] for p in result["미정"]] == ["취소-주식"]
    # 잔액오독·거래누락을 고치지 않은 데이터이므로 완료가 아니다
    assert result["검산"]["잔액연쇄"] is False
    assert result["완료"] is False


@pytest.mark.parametrize("include_first_half", [True, False])
def test_second_half_uses_the_balance_before_its_first_transaction(include_first_half):
    items = [{"date": "20260701", "지출": 100, "잔액": 800}]
    opening_balance = 900
    if include_first_half:
        items.insert(0, {"date": "20260630", "지출": 100, "잔액": 900})
        opening_balance = 1000

    r = client.post("/api/settlement", json={
        "통장": "부식비", "연도": 2026, "반기": "하반기",
        "items": items, "시작잔액": opening_balance,
    })

    assert r.status_code == 200
    result = r.json()
    assert result["총괄"]["이월금"] == 900
    assert result["합계"]["집행액"] == 100
    assert result["검산"]["통장잔액"] == 800
    assert result["완료"] is True


def test_settlement_rejects_unknown_account():
    body = {"통장": "간식비", "연도": 2026, "반기": "상반기", "items": []}
    r = client.post("/api/settlement", json=body)
    assert r.status_code == 400


def test_post_review_infers_opening_balance():
    files = [("files", ("a.jpg", b"x", "image/jpeg"))]
    r = client.post("/api/review", files=files, data={"engine": "mock"})
    assert r.json()["시작잔액"] == 0          # mock fixture는 '신규'부터 찍은 통장


def test_settlement_rejects_item_without_balance():
    body = {"통장": "부식비", "연도": 2026, "반기": "상반기",
            "items": [{"date": "20260312", "입금": 736000}]}
    r = client.post("/api/settlement", json=body)
    assert r.status_code == 422


def test_settlement_rejects_decision_on_non_pending_row():
    items = _synthetic_review_items()
    body = {"통장": "부식비", "연도": 2026, "반기": "상반기", "items": items,
            "결정": {"0": "수입"}}        # 0번은 보조금 입금이다
    r = client.post("/api/settlement", json=body)
    assert r.status_code == 400


def test_recheck_matches_original_review():
    """고치지 않은 목록을 다시 판정하면 처음 판정과 같아야 한다."""
    items = _synthetic_review_items()
    r = client.post("/api/recheck", json={"items": items, "시작잔액": 0})
    assert r.status_code == 200
    again = r.json()["items"]
    assert [(x["상태"], x["기대잔액"]) for x in again] == \
           [(x["상태"], x["기대잔액"]) for x in items]


def test_recheck_marks_confirmed_rows():
    items = _synthetic_review_items()
    틀린줄 = next(x["index"] for x in items if x["상태"] != "정상")
    r = client.post("/api/recheck", json={"items": items, "확인함": [틀린줄]})
    assert r.json()["items"][틀린줄]["상태"] == "확인함"


def test_recheck_rejects_item_without_balance():
    r = client.post("/api/recheck", json={"items": [{"date": "20260101"}]})
    assert r.status_code == 422


def _wait_job(job_id, seconds=10):
    import time
    deadline = time.time() + seconds
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["상태"] in ("완료", "실패"):
            return job
        time.sleep(0.05)
    raise AssertionError("작업이 끝나지 않았습니다")


def test_job_reports_progress_and_result():
    files = [("files", ("a.jpg", b"page-a", "image/jpeg")), ("files", ("b.jpg", b"page-b", "image/jpeg"))]
    r = client.post("/api/jobs", files=files, data={"engine": "mock"})
    assert r.status_code == 202
    assert r.json()["전체"] == 2
    job = _wait_job(r.json()["id"])
    assert job["상태"] == "완료" and job["읽음"] == 2
    assert job["결과"]["items"]
    assert len(job["결과"]["사진"]) == 2


def test_job_reuses_same_photo():
    files = [("files", ("a.jpg", b"same-photo", "image/jpeg"))]
    first = _wait_job(client.post("/api/jobs", files=files, data={"engine": "mock"}).json()["id"])
    again = _wait_job(client.post("/api/jobs", files=files, data={"engine": "mock"}).json()["id"])
    assert again["사진"][0]["재사용"] is True
    assert again["결과"]["items"] == first["결과"]["items"]


def test_unknown_job_is_404():
    assert client.get("/api/jobs/nope").status_code == 404


def test_job_rejects_unknown_engine():
    files = [("files", ("a.jpg", b"x", "image/jpeg"))]
    assert client.post("/api/jobs", files=files, data={"engine": "nope"}).status_code == 400


def test_accounts_come_from_one_place():
    from passbook.classify import ACCOUNTS
    body = client.get("/api/accounts").json()
    assert [a["id"] for a in body] == list(ACCOUNTS)
    assert all(a["이름"] for a in body)


def test_ocr_words_returns_recognition_without_settlement(monkeypatch):
    field = {"inferText": "20260101", "boundingPoly": {"vertices": [{"x": 1, "y": 2}]}}
    words = {"images": [{"fields": [field]}]}

    def recognize(photo, original):
        assert photo == b"synthetic photo"
        assert original is True
        return words

    monkeypatch.setattr(server, "_recognize_words", recognize)
    response = client.post("/api/ocr-words?original=true", content=b"synthetic photo",
                           headers={"content-type": "image/png"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == words


@pytest.mark.parametrize(("content_type", "photo", "status"), [
    ("application/json", b"x", 415),
    ("image/png", b"", 400),
    ("image/png", b"12345", 413),
])
def test_ocr_words_rejects_invalid_uploads(monkeypatch, content_type, photo, status):
    monkeypatch.setattr(server, "MAX_OCR_PHOTO_BYTES", 4)
    response = client.post("/api/ocr-words", content=photo, headers={"content-type": content_type})
    assert response.status_code == status
