/**
 * Syncs cms-data/ with the private insight repository. The website repository
 * is public, so drafts never go there. GitHub Actions in the private
 * repository rebuild the public site when the iPad publishes.
 *
 *   node cms/cli.js github-init   create the private repo and upload everything
 *   node cms/cli.js github-sync   pull iPad edits, then push local edits
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const store = require("./store");

const API = "https://api.github.com";
const OWNER = "terranovastrategy-star";
const REPO = "TerraNova-CMS";
const SITE_REPOSITORY = "terranovastrategy-star/TerraNova-Website";
const SYNC_FILE = path.join(store.DATA, ".sync.json");

function token() {
  const env = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (env) return env.trim();
  return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
}

async function gh(auth, method, apiPath, body) {
  const response = await fetch(API + apiPath, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + auth,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      "User-Agent": "terranova-insights-cms",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (err) { data = { message: text.slice(0, 300) }; }
  }
  if (!response.ok) {
    const extra = data && data.errors ? " " + JSON.stringify(data.errors).slice(0, 800) : "";
    const error = new Error(((data && data.message) || response.statusText) + extra + " (" + method + " " + apiPath + ")");
    error.status = response.status;
    throw error;
  }
  return data;
}

function blobSha(buffer) {
  const body = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  return crypto.createHash("sha1").update(Buffer.concat([
    Buffer.from("blob " + body.length + "\0"),
    body,
  ])).digest("hex");
}

function readSync() {
  try {
    return JSON.parse(fs.readFileSync(SYNC_FILE, "utf8"));
  } catch (err) {
    return { shas: {} };
  }
}

function writeSync(state) {
  fs.mkdirSync(store.DATA, { recursive: true });
  fs.writeFileSync(SYNC_FILE, JSON.stringify(state, null, 2) + "\n");
}

function walk(dir, prefix, out) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name === "auth.json" || name === ".sync.json" || name.endsWith(".tmp")) continue;
    const abs = path.join(dir, name);
    const rel = prefix ? prefix + "/" + name : name;
    if (fs.statSync(abs).isDirectory()) walk(abs, rel, out);
    else out.push({ abs, repoPath: "data/" + rel });
  }
}

function dataFiles() {
  const out = [];
  walk(store.DATA, "", out);
  return out;
}

function engineFiles() {
  const root = path.resolve(__dirname, "..", "..");
  const out = [];
  const lib = path.join(root, "cms", "lib");
  for (const name of fs.readdirSync(lib)) {
    if (name.endsWith(".js")) out.push({ abs: path.join(lib, name), repoPath: "cms/lib/" + name });
  }
  out.push({ abs: path.join(root, "cms", "cli.js"), repoPath: "cms/cli.js" });
  out.push({ abs: path.join(root, "cms", "github", "publish.yml"), repoPath: ".github/workflows/publish.yml" });
  out.push({ abs: path.join(root, "cms", "github", "README.md"), repoPath: "README.md" });
  return out;
}

async function remoteTree(auth) {
  try {
    const ref = await gh(auth, "GET", "/repos/" + OWNER + "/" + REPO + "/git/ref/heads/main");
    const commit = await gh(auth, "GET", "/repos/" + OWNER + "/" + REPO + "/git/commits/" + ref.object.sha);
    const treeSha = commit.tree && commit.tree.sha;
    if (!treeSha) throw new Error("Unexpected commit payload: " + JSON.stringify(commit).slice(0, 300));
    const tree = await gh(auth, "GET", "/repos/" + OWNER + "/" + REPO + "/git/trees/" + treeSha + "?recursive=1");
    return { parent: ref.object.sha, base: treeSha, files: new Map((tree.tree || []).filter((item) => item.type === "blob").map((item) => [item.path, item.sha])) };
  } catch (err) {
    if (err.status === 404 || err.status === 409) return { parent: null, base: null, files: new Map() };
    throw err;
  }
}

async function commit(auth, remote, files, message) {
  if (!files.length) return null;
  if (!remote.base) throw new Error("No base tree (parent " + remote.parent + ", remote files " + remote.files.size + ")");
  const tree = [];
  for (const file of files) {
    if (file.delete) {
      tree.push({ path: file.repoPath, mode: "100644", type: "blob", sha: null });
      continue;
    }
    const blob = await gh(auth, "POST", "/repos/" + OWNER + "/" + REPO + "/git/blobs", {
      content: file.content.toString("base64"),
      encoding: "base64",
    });
    file.sha = blob.sha;
    tree.push({ path: file.repoPath, mode: "100644", type: "blob", sha: blob.sha });
  }
  const madeTree = await gh(auth, "POST", "/repos/" + OWNER + "/" + REPO + "/git/trees", {
    tree,
    base_tree: remote.base || undefined,
  });
  const made = await gh(auth, "POST", "/repos/" + OWNER + "/" + REPO + "/git/commits", {
    message,
    tree: madeTree.sha,
    parents: remote.parent ? [remote.parent] : [],
  });
  if (remote.parent) {
    await gh(auth, "PATCH", "/repos/" + OWNER + "/" + REPO + "/git/refs/heads/main", { sha: made.sha });
  } else {
    await gh(auth, "POST", "/repos/" + OWNER + "/" + REPO + "/git/refs", { ref: "refs/heads/main", sha: made.sha });
  }
  return made.sha;
}

async function putWorkflow(auth, file) {
  const apiPath = "/repos/" + OWNER + "/" + REPO + "/contents/" + file.repoPath;
  let currentSha = null;
  try {
    const current = await gh(auth, "GET", apiPath);
    currentSha = current.sha;
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  if (currentSha && currentSha === blobSha(file.content)) return;
  try {
    const saved = await gh(auth, "PUT", apiPath, {
      message: "Add the website publish workflow.",
      content: file.content.toString("base64"),
      sha: currentSha || undefined,
    });
    file.sha = saved.content.sha;
  } catch (err) {
    if (err.status === 404 || err.status === 403) {
      throw new Error("GitHub refused the publish workflow. This login can edit the repository but cannot add GitHub Actions files. In a terminal, run: gh auth refresh -s workflow");
    }
    throw err;
  }
}

function localPath(repoPath) {
  if (!repoPath.startsWith("data/")) return null;
  return path.join(store.DATA, repoPath.slice("data/".length));
}

async function ensureRepo(auth) {
  try {
    await gh(auth, "GET", "/repos/" + OWNER + "/" + REPO);
    return false;
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  await gh(auth, "POST", "/user/repos", {
    name: REPO,
    private: true,
    description: "Private insight drafts for " + SITE_REPOSITORY + ". The website is published from here; drafts are not public.",
  });
  return true;
}

/**
 * Pulls remote insight files that this computer has not changed, then pushes
 * local insight files that differ. Engine files (the publisher) are uploaded
 * only when `engine` is set.
 */
async function sync(options) {
  const engine = options && options.engine;
  const auth = token();
  await ensureRepo(auth);
  const remote = await remoteTree(auth);
  const book = readSync();
  const conflicts = [];
  const pulled = [];
  const uploads = [];

  for (const [repoPath, sha] of remote.files) {
    if (!repoPath.startsWith("data/")) continue;
    const abs = localPath(repoPath);
    const known = book.shas[repoPath];
    const exists = fs.existsSync(abs);
    const localSha = exists ? blobSha(fs.readFileSync(abs)) : null;
    const dirty = exists && known && localSha !== known;
    if (sha === localSha) {
      book.shas[repoPath] = sha;
      continue;
    }
    if (dirty && sha !== known) {
      conflicts.push(repoPath);
      continue;
    }
    if (!dirty) {
      const blob = await gh(auth, "GET", "/repos/" + OWNER + "/" + REPO + "/git/blobs/" + sha);
      const bytes = Buffer.from(blob.content.replace(/\n/g, ""), "base64");
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, bytes);
      book.shas[repoPath] = sha;
      pulled.push(repoPath);
    }
  }

  if (remote.parent) {
    for (const file of dataFiles()) {
      if (remote.files.has(file.repoPath) || !book.shas[file.repoPath]) continue;
      const localSha = blobSha(fs.readFileSync(file.abs));
      if (localSha === book.shas[file.repoPath]) {
        fs.unlinkSync(file.abs);
        delete book.shas[file.repoPath];
        pulled.push(file.repoPath);
      } else {
        conflicts.push(file.repoPath);
      }
    }
  }

  const locals = dataFiles().concat(engine ? engineFiles() : []);
  for (const file of locals) {
    const content = fs.readFileSync(file.abs);
    const sha = blobSha(content);
    if (remote.files.get(file.repoPath) === sha) {
      book.shas[file.repoPath] = sha;
      continue;
    }
    if (conflicts.includes(file.repoPath)) continue;
    uploads.push({ repoPath: file.repoPath, content, sha });
  }

  const workflows = uploads.filter((file) => file.repoPath.startsWith(".github/workflows/"));
  const ordinary = uploads.filter((file) => !file.repoPath.startsWith(".github/workflows/"));
  if (!remote.parent && ordinary.length) {
    // The Git data API refuses blobs until the repository has one commit.
    await gh(auth, "PUT", "/repos/" + OWNER + "/" + REPO + "/contents/README.md", {
      message: "Start the private insight store.",
      content: Buffer.from("# Terranova insights\n\nPrivate drafts for the website. Nothing here is published until the website build runs.\n").toString("base64"),
    });
    Object.assign(remote, await remoteTree(auth));
  }
  if (ordinary.length) {
    await commit(auth, remote, ordinary, engine ? "Set up the private insight store." : "Sync insights from the computer.");
    for (const file of ordinary) book.shas[file.repoPath] = file.sha;
    writeSync(book);
    Object.assign(remote, await remoteTree(auth));
  }
  let workflowError = null;
  try {
    for (const file of workflows) {
      await putWorkflow(auth, file);
      book.shas[file.repoPath] = file.sha;
    }
  } catch (err) {
    workflowError = err.message;
  }
  writeSync(book);
  return { created: false, pulled: pulled.length, pushed: uploads.length - (workflowError ? workflows.length : 0), conflicts, workflowError };
}

async function init() {
  const auth = token();
  const created = await ensureRepo(auth);
  const result = await sync({ engine: true });
  result.created = created;
  console.log((created ? "Created" : "Updated") + " the private repository " + OWNER + "/" + REPO + ".");
  console.log("Uploaded " + result.pushed + " files. Downloaded " + result.pulled + ".");
  if (result.conflicts.length) console.log("Left local files in place: " + result.conflicts.join(", "));
  if (result.workflowError) console.log(result.workflowError);
  console.log("Repository: https://github.com/" + OWNER + "/" + REPO);
  return result;
}

module.exports = { OWNER, REPO, SITE_REPOSITORY, init, sync };
