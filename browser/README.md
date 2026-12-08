# 브라우저에서 통장 정리

`dist/`를 정적 웹 호스팅에 배포하면 별도의 API 서버 없이 사용할 수 있다.
통장 사진과 거래 내역은 브라우저에서 처리된다. 사진을 처음 읽을 때 같은 사이트에서
Tesseract.js와 한국어 모델을 받아 실행한다.

저장소 루트에서 다음을 실행한다.

```sh
npm --prefix browser ci
npm --prefix browser run build
python3 -m http.server 8002 --directory browser/dist
```

로컬 확인 주소는 `http://127.0.0.1:8002/`다. 위 파일 서버는 확인용이다.
배포 파일을 만드는 데 필요한 것은 Node.js와 npm이며, 이용자는 브라우저에서 주소를 연다.

`ledger.ts`에는 페이지 병합, 검산, 검토, 정산 규칙이 있다. `ocr-text.ts`는
OCR 단어의 위치를 거래 줄로 묶고 금액과 날짜를 파싱한다. 기존 FastAPI·EasyOCR
실행 경로를 성능과 결과를 비교하는 데 사용할 수 있다.

빌드 후 `npm --prefix browser test`를 실행하면 합성 OCR 데이터로 TypeScript의
동작을 Python과 비교한다. Python은 이 비교 테스트의 기준 구현을 실행할 때 쓰인다.
