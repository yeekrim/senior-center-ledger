const runtimeURL = new URL('./pyodide/', import.meta.url).href;

try {
  const { loadPyodide } = await import(runtimeURL + 'pyodide.mjs');
  const python = await loadPyodide({ indexURL: runtimeURL });
  const archive = await fetch('./passbook.zip');
  if (!archive.ok) throw new Error('Python modules: HTTP ' + archive.status);
  python.unpackArchive(await archive.arrayBuffer(), 'zip');
  python.runPython('import json\nfrom passbook.settlement import settle');

  self.onmessage = ({ data }) => {
    try {
      python.globals.set('cases_json', JSON.stringify(data));
      const start = performance.now();
      const results = python.runPython(
        'json.dumps([settle(case["rows"], "부식비", 2026, "상반기", opening_balance=case["opening"]) for case in json.loads(cases_json)])'
      );
      self.postMessage({ results: JSON.parse(results), elapsed: performance.now() - start });
    } catch (error) {
      self.postMessage({ error: String(error) });
    }
  };
  self.postMessage({ ready: true });
} catch (error) {
  self.postMessage({ error: String(error) });
}
