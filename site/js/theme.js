(() => {
  const key = 'line-emoji-studio:theme';
  const options = ['system', 'light', 'dark'];
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (options.includes(saved)) preference = saved;
  } catch {
    // The current tab can still change its display if storage is unavailable.
  }
  function apply() {
    const dark = preference === 'system' ? system.matches : preference === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#18221e' : '#db6719';
  }
  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    const picker = document.querySelector('#display-theme');
    picker.value = preference;
    picker.addEventListener('change', () => {
      preference = picker.value;
      apply();
      const status = document.querySelector('#theme-status');
      try {
        localStorage.setItem(key, preference);
        status.textContent = '';
      } catch {
        status.textContent = '表示テーマを端末に保存できませんでした。このタブには反映されています。';
      }
    });
  }, { once: true });
})();
