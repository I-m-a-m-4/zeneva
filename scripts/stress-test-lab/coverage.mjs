export const UNTESTED_RELEASE_AREAS = Object.freeze([
  'Older signed installers, Microsoft Store/NSIS handoff, and interrupted installer upgrades',
  'Other Windows/WebView2 versions, antivirus/proxy configurations, and physical power loss',
  'macOS/mobile native runtimes and real printer/scanner hardware',
  'Google OAuth, real hosted Firebase services, email delivery, and payment providers',
  'Full Smart Import, stocktake, variant/unit conversion, and customer-ledger UI journeys',
  'Full reports/audit reconciliation, AI approval/credits, subscriptions, storefront, and backup recovery',
]);

export function releaseReport({ run, version, results, sourceUnchanged, environment = {}, limitations = [] }) {
  const status = results.length > 0 && results.every(result => result.status === 'passed') && sourceUnchanged ? 'passed' : 'failed';
  return {
    name: 'Stress Test Lab', run, version, status, sourceUnchanged, environment,
    releaseCertified: false,
    summary: {
      passed: results.filter(result => result.status === 'passed').length,
      failed: results.filter(result => result.status === 'failed').length,
      blocked: results.filter(result => result.status === 'blocked').length,
    },
    results,
    limitations: [
      'Desktop journeys use real application pages and providers in an isolated Tauri/WebView2 shell with the actual SQL plugin, not the complete production plugin graph or installer.',
      'Auth and Firestore use local emulators and synthetic accounts; optional external services are blocked, not certified.',
      'Passing the implemented checks is evidence for those scenarios, not universal release approval.',
      ...limitations,
    ],
    notCovered: [...UNTESTED_RELEASE_AREAS],
  };
}
