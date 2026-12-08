# 통장 정리 웹 배포

공개용 구성은 서버에서 EasyOCR를 실행하고 브라우저에서 거래 복원, 검산과 정산을
실행한다. 저장소 루트에서 화면을 빌드하고 서버를 시작한다.

```sh
npm --prefix browser ci
npm --prefix browser run build:server
cd backend
python3 -m pip install -r requirements.txt easyocr
python3 -m uvicorn ocr_server:app --host 127.0.0.1 --port 8004
```

`http://127.0.0.1:8004/`에서 확인한다. 실제 호스팅에서는 이 앱을 HTTPS 뒤에 두고,
서버에 EasyOCR 모델 캐시를 보존한다. 기본 설정은 사용자 요청 전에 모델을 메모리에
불러온다. `server-dist/`에는 브라우저로 전달할 화면과 정산 코드가 들어간다.
통장 사진은 글자 인식을 위해 서버에 전송되고 앱은 메모리에서 처리한다.

## 기기 내 OCR 비교 버전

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

## 서버 OCR과 비교

브라우저를 빌드한 뒤 EasyOCR를 설치한 환경에서 FastAPI를 실행한다.

```sh
cd backend
python3 -m uvicorn server:app --host 127.0.0.1 --port 8003
```

`http://127.0.0.1:8003/hybrid/`에서는 Mac이 사진에서 글자와 위치를 인식한다.
사진은 서버의 메모리에서만 처리하며, 이후 거래 복원과 검산, 정산은 브라우저에서 한다.
위와 같은 내부망 HTTP 주소는 로컬 비교용이다. 호스팅에서 이 방식을 제공할 때는 HTTPS를 사용한다.
