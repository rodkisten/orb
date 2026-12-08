declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    constructor();
    getStore(): T | undefined;
    run<R, A extends unknown[]>(
      store: T,
      callback: (...args: A) => R,
      ...args: A
    ): R;
  }
}
