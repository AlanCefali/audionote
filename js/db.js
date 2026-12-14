/* AudioNote storage — everything lives in this browser's IndexedDB. */
(function () {
  'use strict';

  const NAME = 'audionote';
  const VERSION = 2;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('audios')) db.createObjectStore('audios', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        if (!db.objectStoreNames.contains('peaks')) db.createObjectStore('peaks');
        if (!db.objectStoreNames.contains('notes')) {
          const notes = db.createObjectStore('notes', { keyPath: 'id' });
          notes.createIndex('audioId', 'audioId');
        }
        if (!db.objectStoreNames.contains('transcripts')) db.createObjectStore('transcripts', { keyPath: 'audioId' });
        if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  const done = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  async function store(name, mode) {
    const db = await open();
    return db.transaction(name, mode || 'readonly').objectStore(name);
  }

  const DB = {
    async get(name, key) { return done((await store(name)).get(key)); },
    async all(name) { return done((await store(name)).getAll()); },
    async put(name, value, key) {
      const s = await store(name, 'readwrite');
      return done(key === undefined ? s.put(value) : s.put(value, key));
    },
    async del(name, key) { return done((await store(name, 'readwrite')).delete(key)); },

    async notesFor(audioId) {
      const s = await store('notes');
      return done(s.index('audioId').getAll(audioId));
    },

    /** Remove a recording and everything attached to it in one transaction. */
    async deleteAudio(id) {
      const db = await open();
      const tx = db.transaction(['audios', 'blobs', 'peaks', 'notes', 'transcripts'], 'readwrite');
      tx.objectStore('audios').delete(id);
      tx.objectStore('blobs').delete(id);
      tx.objectStore('peaks').delete(id);
      tx.objectStore('transcripts').delete(id);
      const idx = tx.objectStore('notes').index('audioId');
      idx.openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
        const cur = e.target.result;
        if (cur) { tx.objectStore('notes').delete(cur.primaryKey); cur.continue(); }
      };
      return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    /** Ask the browser not to evict our data when disk space runs low. */
    async persist() {
      try {
        if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
      } catch (e) { /* ignore */ }
      return false;
    },
  };

  window.DB = DB;
})();
