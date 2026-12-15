// New versions of the app itself: the published app releases on GitHub (tags v0.9.0, v0.10.0 …).
//
// The same repository also has the firmware releases (firmware-v2-2.9.24 …), so GitHub's "latest"
// is not necessarily the app. Drafts are not listed, and pre-releases are skipped: a version is
// announced when its release is published as a normal one (docs/PUBLISHING.md).
// The app only shows the release page; people install the new version themselves.

const { fetchWithTimeout } = require('./firmware-updates');

const REPOSITORY = 'mountainlabs-dev/mountainlabs-app';
const releasesUrl = () => process.env.ODAK_APP_RELEASES || `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`;
const PAGE_PREFIX = `https://github.com/${REPOSITORY}/releases/`;

/** The stores update the app themselves, and their version can be behind GitHub's. */
const fromStore = () => !!process.mas || !!process.windowsStore || !!process.env.SNAP;

/** The published versions: [{ version, url }]. */
async function getAppVersions() {
  const response = await fetchWithTimeout(releasesUrl(), 15000);
  const releases = await response.json();
  if (!Array.isArray(releases)) throw new Error('Unexpected answer from GitHub');
  return releases
    .filter((r) => r && !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(String(r.tag_name)) && String(r.html_url).startsWith(PAGE_PREFIX))
    .map((r) => ({ version: r.tag_name.slice(1), url: r.html_url }));
}

module.exports = { getAppVersions, fromStore };
