/** GitHub API used by the iPad. The token stays on the device. */

const API = "https://api.github.com";
export const CONTENT_OWNER = "terranovastrategy-star";
export const CONTENT_REPO = "TerraNova-CMS";
export const SITE_REPO = "terranovastrategy-star/TerraNova-Website";

export async function github(token, method, path, body) {
  let response;
  try {
    response = await fetch(API + path, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + token,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "terranova-insights-cms",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    const error = new Error("No internet connection. Your work is saved on this iPad.");
    error.status = 0;
    throw error;
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (err) { data = { message: text.slice(0, 300) }; }
  }
  if (!response.ok) {
    const error = new Error((data && data.message) || response.statusText);
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function loadTree(token, owner, repo) {
  try {
    const ref = await github(token, "GET", "/repos/" + owner + "/" + repo + "/git/ref/heads/main");
    const commit = await github(token, "GET", "/repos/" + owner + "/" + repo + "/git/commits/" + ref.object.sha);
    const tree = await github(token, "GET", "/repos/" + owner + "/" + repo + "/git/trees/" + commit.tree.sha + "?recursive=1");
    return {
      parent: ref.object.sha,
      base: commit.tree.sha,
      files: new Map((tree.tree || []).filter((item) => item.type === "blob").map((item) => [item.path, item.sha])),
    };
  } catch (err) {
    if (err.status === 404 || err.status === 409) return { parent: null, base: null, files: new Map() };
    throw err;
  }
}

export async function readBlob(token, owner, repo, sha) {
  const blob = await github(token, "GET", "/repos/" + owner + "/" + repo + "/git/blobs/" + sha);
  const binary = atob(blob.content.replace(/\n/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function textOf(bytes) {
  return new TextDecoder().decode(bytes);
}

async function blobSha(token, owner, repo, bytes) {
  let binary = "";
  const chunk = 0x4000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const blob = await github(token, "POST", "/repos/" + owner + "/" + repo + "/git/blobs", {
    content: btoa(binary),
    encoding: "base64",
  });
  return blob.sha;
}

/** files: { repoPath, bytes } or { repoPath, delete: true }. Returns sha by path. */
export async function commitFiles(token, owner, repo, files, message) {
  if (!files.length) return {};
  const remote = await loadTree(token, owner, repo);
  const tree = [];
  const shas = {};
  for (const file of files) {
    if (file.delete) {
      tree.push({ path: file.repoPath, mode: "100644", type: "blob", sha: null });
      continue;
    }
    const sha = await blobSha(token, owner, repo, file.bytes);
    shas[file.repoPath] = sha;
    tree.push({ path: file.repoPath, mode: "100644", type: "blob", sha });
  }
  const madeTree = await github(token, "POST", "/repos/" + owner + "/" + repo + "/git/trees", {
    tree,
    base_tree: remote.base || undefined,
  });
  const made = await github(token, "POST", "/repos/" + owner + "/" + repo + "/git/commits", {
    message,
    tree: madeTree.sha,
    parents: remote.parent ? [remote.parent] : [],
  });
  if (remote.parent) {
    await github(token, "PATCH", "/repos/" + owner + "/" + repo + "/git/refs/heads/main", { sha: made.sha });
  } else {
    await github(token, "POST", "/repos/" + owner + "/" + repo + "/git/refs", { ref: "refs/heads/main", sha: made.sha });
  }
  return shas;
}

export async function dispatchPublish(token, owner, repo, message, slugs) {
  await github(token, "POST", "/repos/" + owner + "/" + repo + "/actions/workflows/publish.yml/dispatches", {
    ref: "main",
    inputs: { message: message || "Publish insights", slugs: (slugs || []).join(",") },
  });
}

/** Image paths already on the public website. No token: the site repository is public. */
export async function websiteAssets() {
  const response = await fetch(API + "/repos/" + SITE_REPO + "/git/trees/main?recursive=1", {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "terranova-insights-cms" },
  });
  if (!response.ok) return [];
  const data = await response.json();
  return (data.tree || [])
    .filter((item) => item.type === "blob" && /^assets\/(images|graphics|uploads)\//.test(item.path) && /\.(webp|jpe?g|png|gif|avif|svg)$/i.test(item.path))
    .map((item) => item.path);
}
