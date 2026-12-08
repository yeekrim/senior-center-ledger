# 브라우저 정산 비교

합성 통장 거래와 가상 거래 두 사례를 사용한다. Python 정산 함수의 결과를 기준으로
두 Worker의 전체 결과를 비교한다. 비교 범위는 2026년 상반기 부식비 계좌, 시작 잔액이
주어진 정수 거래, 미정 입금의 결정 전 상태다.

저장소 루트에서 빌드한다.

```sh
out="$(mktemp -d)"
python3 benchmark/build.py "$out"
npx --yes --package typescript@5.9.3 tsc --strict --target ES2022 \
  --lib ES2022,WebWorker --module ES2022 --outDir "$out" benchmark/settlement-worker.ts
mkdir -p "$out/pyodide"
for asset in pyodide.mjs pyodide.asm.js pyodide.asm.wasm pyodide-lock.json python_stdlib.zip; do
  curl --fail --silent --show-error --location \
    "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/$asset" -o "$out/pyodide/$asset" || exit 1
done
python3 -m http.server 8001 --bind 127.0.0.1 --directory "$out"
```

같은 Wi-Fi에 있는 휴대폰에서 보려면 바인드 주소에 컴퓨터의 Wi-Fi IPv4 주소를 준다.
두 엔진에서 첫 준비 시간과 재계산 시간을 읽는다. 브라우저 캐시가 비어 있는 경우를
비교하려면 사이트 데이터를 지운 후 같은 기기에서 각각 측정한다. 전송량은 개발자
도구의 네트워크 탭에서 확인한다. Worker 내 계산 시간에는 각 구현의 메시지 변환 비용이
일부 포함되므로 화면에 표시된 왕복 시간도 함께 비교한다.
