/**
 * The shell's local database (spec §8.2). Workspace records, including their
 * bearer tokens, live only in IndexedDB; nothing here touches localStorage.
 * The page and the service workers share it, so this module uses no DOM
 * globals (only `indexedDB`, which a worker has too).
 */
export type Workspace = {
  host: string;
  origin: string;
  name: string;
  iconUrl: string | null;
  order: number;
  muted: boolean;
  token: string | null;
  pushSubscriptionId: string | null;
  contract: { version: number; min: number };
  lastPath: string;
  lastSeen: string;
};

export type AppSettings = {
  notifyDevice: boolean;
  stripDismissedAt: string | null;
  stripDismissals: number;
};

export type Store = {
  list(): Promise<Workspace[]>;
  get(host: string): Promise<Workspace | undefined>;
  put(w: Workspace): Promise<void>;
  remove(host: string): Promise<void>;
  nextOrder(): Promise<number>;
  app(): Promise<AppSettings>;
  setApp(patch: Partial<AppSettings>): Promise<void>;
  /**
   * The workspace's unread count, the one source of the badge (spec §8.5): written by its worker on a push and by the
   * page for every count it learns (a frame's report, a poll). Stored as a whole number from 0 to MAX_UNREAD, and
   * only while the workspace is stored: a count for a host that isn't (removed, or never added) drops its row.
   */
  setUnread(host: string, count: number): Promise<void>;
  /** Every stored unread count, by host. */
  unreadAll(): Promise<Record<string, number>>;
  /** Closes the connection (a worker opens the store per event and closes it after). */
  close(): void;
};

const DB_NAME = "brownie-shell";
const WORKSPACES = "workspaces";
const APP = "app";
const APP_KEY = "app";
const UNREAD = "unread";
/** The most an unread count can be (as the shell contract's `unread`). */
const MAX_UNREAD = 1_000_000;

/** A count as stored: a whole number from 0 to MAX_UNREAD (anything else is 0). */
function clampCount(n: number): number {
  return Number.isFinite(n) ? Math.min(MAX_UNREAD, Math.max(0, Math.floor(n))) : 0;
}
/** 2 added the `unread` store. */
const DB_VERSION = 2;

const DEFAULT_APP: AppSettings = {
  notifyDevice: false,
  stripDismissedAt: null,
  stripDismissals: 0,
};

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      // Each store is created once, so an upgrade keeps the ones an older version made (and their records).
      const db = req.result;
      if (!db.objectStoreNames.contains(WORKSPACES))
        db.createObjectStore(WORKSPACES, { keyPath: "host" });
      if (!db.objectStoreNames.contains(APP)) db.createObjectStore(APP);
      if (!db.objectStoreNames.contains(UNREAD)) db.createObjectStore(UNREAD, { keyPath: "host" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Let a deleteDatabase or a newer version proceed instead of blocking.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function openStore(): Promise<Store> {
  const db = await open();

  async function list(): Promise<Workspace[]> {
    const all = await wrap<Workspace[]>(
      db.transaction(WORKSPACES).objectStore(WORKSPACES).getAll(),
    );
    return all.sort((a, b) => a.order - b.order);
  }

  async function app(): Promise<AppSettings> {
    const saved = await wrap<Partial<AppSettings> | undefined>(
      db.transaction(APP).objectStore(APP).get(APP_KEY),
    );
    return { ...DEFAULT_APP, ...saved };
  }

  return {
    list,
    get: (host) =>
      wrap<Workspace | undefined>(db.transaction(WORKSPACES).objectStore(WORKSPACES).get(host)),
    async put(w) {
      const tx = db.transaction(WORKSPACES, "readwrite");
      tx.objectStore(WORKSPACES).put(w);
      await done(tx);
    },
    async remove(host) {
      const tx = db.transaction([WORKSPACES, UNREAD], "readwrite");
      tx.objectStore(WORKSPACES).delete(host);
      tx.objectStore(UNREAD).delete(host);
      await done(tx);
    },
    async nextOrder() {
      const all = await list();
      return all.length === 0 ? 0 : Math.max(...all.map((w) => w.order)) + 1;
    },
    app,
    async setApp(patch) {
      // One readwrite transaction so concurrent patches don't lose updates.
      const tx = db.transaction(APP, "readwrite");
      const os = tx.objectStore(APP);
      const saved = await wrap<Partial<AppSettings> | undefined>(os.get(APP_KEY));
      os.put({ ...DEFAULT_APP, ...saved, ...patch }, APP_KEY);
      await done(tx);
    },
    async setUnread(host, count) {
      // One transaction over both stores, so a remove can't land between the check and the write.
      const tx = db.transaction([WORKSPACES, UNREAD], "readwrite");
      const stored = await wrap(tx.objectStore(WORKSPACES).getKey(host));
      if (stored === undefined) tx.objectStore(UNREAD).delete(host);
      else tx.objectStore(UNREAD).put({ host, count: clampCount(count) });
      await done(tx);
    },
    async unreadAll() {
      const all = await wrap<{ host: string; count: number }[]>(
        db.transaction(UNREAD).objectStore(UNREAD).getAll(),
      );
      return Object.fromEntries(all.map((r) => [r.host, r.count]));
    },
    close: () => db.close(),
  };
}
