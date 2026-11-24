async function check() {
  try {
    const res = await fetch('http://127.0.0.1:9222/json/list');
    const targets = await res.json();
    console.log('TARGETS FOUND:', targets.length);
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      console.log(`[${i}] TYPE: ${t.type} | TITLE: ${t.title} | URL: ${t.url}`);
    }
  } catch (err) {
    console.error('Fetch error:', err.message);
  }
}
check();

