/** Let a test decide when an in-flight request completes. */
export function deferredPromise<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
