/**
 * "Go live": commit the files publishing produces and push to GitHub,
 * which Cloudflare Pages deploys. Only paths written by publishing are
 * ever staged; other work in the repository is left alone.
 */
const { execFile } = require("child_process");
const { ROOT } = require("./catalog");
const { StoreError } = require("./store");

const PUBLISHED_PATHS = [
  /^js\/insights-data\.js$/,
  /^insights\.html$/,
  /^insights\//,
  /^index\.html$/,
  /^sitemap\.xml$/,
  /^_redirects$/,
  /^assets\/uploads\//,
  /^(about|contact|exposure-assessment|disruption-response|territorial-recovery|privacy|legal)\/index\.html$/,
  /^studies\/flood-exposure\/index\.html$/,
];

function git(args, options) {
  return new Promise((resolve, reject) => {
    execFile("git", args, Object.assign({
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120000,
      env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: "0" }),
    }, options), (err, stdout, stderr) => {
      if (err) {
        err.output = (stderr || stdout || err.message).trim();
        reject(err);
      } else {
        resolve(stdout);
      }
    });
  });
}

function lines(text) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** Files with real content changes (line-ending-only differences are ignored). */
async function changedFiles() {
  const [unstaged, staged, untracked] = await Promise.all([
    git(["diff", "--ignore-cr-at-eol", "--name-only"]),
    git(["diff", "--cached", "--name-only"]),
    git(["ls-files", "--others", "--exclude-standard"]),
  ]);
  const tracked = new Set(lines(unstaged).concat(lines(staged)));
  const fresh = lines(untracked);
  const deleted = new Set(lines(await git(["ls-files", "--deleted"])));
  const all = Array.from(new Set(Array.from(tracked).concat(fresh))).sort();
  return all.map((file) => ({
    path: file,
    change: deleted.has(file) ? "deleted" : fresh.includes(file) ? "added" : "modified",
    publishable: PUBLISHED_PATHS.some((re) => re.test(file)),
    untracked: fresh.includes(file),
  }));
}

async function status() {
  const files = await changedFiles();
  let branch = "";
  let upstream = "";
  let unpushed = [];
  try {
    branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    upstream = (await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).trim();
    unpushed = lines(await git(["log", "--format=%h %s", "@{u}..HEAD"]));
  } catch (err) {
    // No upstream configured; reported below.
  }
  return {
    branch,
    upstream,
    unpushed,
    publishable: files.filter((file) => file.publishable),
    other: files.filter((file) => !file.publishable && !file.untracked),
  };
}

/**
 * Commits exactly the confirmed publishable files, then pushes.
 * `confirmed` must match what status() reports, so nothing unexpected ships.
 */
async function goLive(message, confirmed) {
  const current = await status();
  if (!current.upstream) throw new StoreError(409, "This branch has no upstream on GitHub to push to.");
  const paths = current.publishable.map((file) => file.path);
  const expected = Array.isArray(confirmed) ? confirmed.slice().sort() : [];
  if (JSON.stringify(paths) !== JSON.stringify(expected)) {
    throw new StoreError(409, "The list of changed files has changed. Review it again before going live.");
  }
  const result = { committed: false, pushed: false, output: [] };
  if (paths.length) {
    await git(["add", "--all", "--"].concat(paths));
    const summary = String(message || "").trim() || "Publish insights from the CMS.";
    const staged = lines(await git(["diff", "--cached", "--name-only"]));
    if (staged.length) {
      result.output.push((await git(["commit", "-m", summary, "--"].concat(paths))).trim());
      result.committed = true;
    }
  }
  const ahead = lines(await git(["log", "--format=%h", "@{u}..HEAD"]));
  if (!ahead.length) {
    result.output.push("Nothing to push: GitHub is already up to date.");
    return result;
  }
  try {
    result.output.push((await git(["push"], { timeout: 180000 })).trim() || "Pushed to " + current.upstream + ".");
    result.pushed = true;
  } catch (err) {
    throw new StoreError(502, "The changes were committed locally but the push to GitHub failed: " + err.output, result);
  }
  return result;
}

module.exports = { goLive, status };
