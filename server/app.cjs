// Start file for hosts whose Node.js runner loads the app with require() (Hostinger / LiteSpeed lsnode).
// The server is an ES module with top-level await, which require() cannot load, so import it instead.
import('./src/index.js').catch((e) => { console.error(e); process.exit(1); });
