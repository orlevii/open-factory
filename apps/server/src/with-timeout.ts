/**
 * `p`, or a rejection with `message` once `ms` passed without it settling (the late answer is dropped). The timer never
 * keeps the process alive: a Docker daemon or a browser that stops answering can't hang its caller or shutdown.
 */
export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    t.unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (err: unknown) => {
        clearTimeout(t);
        reject(err);
      },
    );
  });
}
