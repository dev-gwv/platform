// The app's own test settings, so vitest never climbs to the website's
// vitest.config.ts (whose packages are not installed in the Mobile app job).
// Plain object, no imports: npx runs vitest without it being a dependency here.
export default {
  test: { include: ['src/**/*.test.ts'] },
}
