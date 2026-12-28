(async () => {
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const refresh = document.getElementById('refresh');
  if (!globalThis.inlay) {
    status.textContent = 'Open this package through Inlay to connect to Epicor.';
    return;
  }
  try {
    const epicor = await inlay.ready();
    async function readContext() {
      refresh.disabled = true;
      status.textContent = 'Reading context…';
      try {
        const company = await epicor.dataViews.get('Constant').call('get', 'CurrentCompany');
        const region = await inlay.application.region();
        result.textContent = JSON.stringify({ company, region }, null, 2);
        status.textContent = 'Connected. Context read successfully.';
      } catch (error) {
        status.textContent = error.message || 'Unable to read the native context.';
      } finally { refresh.disabled = false; }
    }
    refresh.addEventListener('click', readContext);
    await readContext();
  } catch (error) { status.textContent = error.message || 'Unable to connect to Inlay.'; }
})();
