"""브라우저 정산 화면과 OCR API만 제공하는 배포용 앱."""

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from server import ROOT, lifespan, ocr_words

app = FastAPI(title="통장 정리 도우미", lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)
app.add_api_route("/api/ocr-words", ocr_words, methods=["POST"])
app.mount("/", StaticFiles(directory=ROOT / "browser" / "server-dist", html=True))
