const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Declares the mail apps "Open my email" may launch, so Android 11+ lets us see them.
 *
 * Why this exists: the sign-in screen opens the customer's inbox by launching their mail
 * app (`getLaunchIntentForPackage`), picked from the domain of the address they typed.
 * Android 11 hides other packages unless the app declares them, and a hidden package makes
 * `getLaunchIntentForPackage` return null — the button would fall back to `mailto:` and put
 * the customer on a blank draft, which is the behaviour this whole change exists to remove.
 *
 * android/AndroidManifest.xml is generated and mobile/.gitignore ignores the whole /android
 * directory, so this has to live in config that `expo prebuild` re-applies.
 */

const MAIL_APP_PACKAGES = [
  // Gmail
  'com.google.android.gm',
  // Yahoo Mail
  'com.yahoo.mobile.client.android.mail',
  // Outlook
  'com.microsoft.office.outlook',
  // Samsung Email
  'com.samsung.android.email.provider',
];

module.exports = function withMailAppQueries(config) {
  return withAndroidManifest(config, (configWithMod) => {
    const manifest = configWithMod.modResults.manifest;
    if (!Array.isArray(manifest.queries)) manifest.queries = [];
    // A single <queries> element holds every entry; a second one is ignored by some tools.
    if (manifest.queries.length === 0) manifest.queries.push({});
    const queries = manifest.queries[0];

    const declared = queries.package ?? [];
    const names = new Set(declared.map((entry) => entry.$?.['android:name']));
    for (const packageName of MAIL_APP_PACKAGES) {
      if (!names.has(packageName)) {
        declared.push({ $: { 'android:name': packageName } });
      }
    }
    queries.package = declared;

    return configWithMod;
  });
};

// Exposed for tests; Expo only uses the default callable export.
module.exports.MAIL_APP_PACKAGES = MAIL_APP_PACKAGES;
