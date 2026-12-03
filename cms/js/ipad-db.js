/** IndexedDB store for the iPad app. Shared by the page and the service worker. */

const DB = "terranova-cms";

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("docs")) db.createObjectStore("docs");
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let dbPromise = null;
function db() {
  if (!dbPromise) dbPromise = open();
  return dbPromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getDoc(key) {
  const database = await db();
  return requestToPromise(database.transaction("docs").objectStore("docs").get(key));
}

export async function putDoc(key, value) {
  const database = await db();
  return requestToPromise(database.transaction("docs", "readwrite").objectStore("docs").put(value, key));
}

export async function deleteDoc(key) {
  const database = await db();
  return requestToPromise(database.transaction("docs", "readwrite").objectStore("docs").delete(key));
}

export async function docsWithPrefix(prefix) {
  const database = await db();
  const store = database.transaction("docs").objectStore("docs");
  return new Promise((resolve, reject) => {
    const out = [];
    const request = store.openCursor();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(out);
      if (String(cursor.key).startsWith(prefix)) out.push({ key: cursor.key, value: cursor.value });
      cursor.continue();
    };
  });
}

export async function putBlob(key, blob) {
  const database = await db();
  return requestToPromise(database.transaction("blobs", "readwrite").objectStore("blobs").put(blob, key));
}

export async function getBlob(key) {
  const database = await db();
  return requestToPromise(database.transaction("blobs").objectStore("blobs").get(key));
}

export const recordKey = (id) => "record:" + id;
export const versionKey = (id, vid) => "version:" + id + "/" + vid;
export const trashKey = (id) => "trash:" + id;
export const uploadKey = (src) => "upload:" + src;
