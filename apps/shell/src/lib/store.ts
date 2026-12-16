/**
 * The shell's local database (spec §8.2). Workspace records, including their
 * bearer tokens, live only in IndexedDB; nothing here touches localStorage.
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
};

const DB_NAME = "brownie-shell";
const WORKSPACES = "workspaces";
const APP = "app";
const APP_KEY = "app";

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
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(WORKSPACES, { keyPath: "host" });
      req.result.createObjectStore(APP);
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
      const tx = db.transaction(WORKSPACES, "readwrite");
      tx.objectStore(WORKSPACES).delete(host);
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
  };
}
