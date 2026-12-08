const cases = fetch('./cases.json').then(response => {
  if (!response.ok) throw new Error('テストデータを取得できませんでした。');
  return response.json();
});
cases.catch(() => {});

function equal(actual, expected) {
  if (actual === expected) return true;
  if (actual === null || expected === null ||
      typeof actual !== 'object' || typeof expected !== 'object') return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length &&
    keys.every(key => Object.hasOwn(actual, key) && equal(actual[key], expected[key]));
}

for (const engine of ['python', 'settlement']) {
  const button = document.getElementById(engine);
  const output = document.getElementById(engine + '-result');
  let worker;
  let startup;

  function waitForMessage(send) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(reject, new Error('応答がタイムアウトしました。')), 60000);
      function finish(callback, value) {
        clearTimeout(timeout);
        worker.onmessage = null;
        worker.onerror = null;
        callback(value);
      }
      worker.onerror = event => finish(reject, new Error(event.message));
      worker.onmessage = ({ data }) => data.error
        ? finish(reject, new Error(data.error))
        : finish(resolve, data);
      send?.();
    });
  }

  button.onclick = async () => {
    button.disabled = true;
    output.textContent = '準備中…';
    try {
      const scenarios = await cases;
      const firstRun = !worker;
      if (firstRun) {
        const start = performance.now();
        worker = new Worker('./' + engine + '-worker.js', { type: 'module' });
        await waitForMessage();
        startup = performance.now() - start;
      }
      const start = performance.now();
      const { results, elapsed } = await waitForMessage(() =>
        worker.postMessage(scenarios.map(({ rows, opening }) => ({ rows, opening }))));
      const roundTrip = performance.now() - start;
      const ms = value => value.toFixed(1) + ' ms';
      output.textContent = [
        '初回の準備: ' + ms(startup),
        (firstRun ? '初回計算' : '再計算') + '（画面から結果取得まで）: ' + ms(roundTrip),
        'Worker内の処理: ' + ms(elapsed),
        ...scenarios.map(({ name, expected }, index) =>
          name + ': ' + (equal(results[index], expected) ? '既存版と一致' : '既存版と不一致')),
      ].join('\n');
    } catch (error) {
      worker?.terminate();
      worker = undefined;
      output.textContent = '実行できませんでした。' + error.message;
    } finally {
      button.disabled = false;
    }
  };
}
