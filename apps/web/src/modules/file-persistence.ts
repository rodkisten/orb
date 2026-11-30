import Dexie, { type Table } from "dexie";
import {
  useEffect,
  useState,
  useRef,
  useCallback,
  type SetStateAction,
} from "react";
type RecordValue = { key: string; value: unknown };
class FileStateDatabase extends Dexie {
  values!: Table<RecordValue, string>;
  constructor() {
    super("orb-file-explorer");
    this.version(1).stores({ values: "key" });
  }
}
const db = new FileStateDatabase();
export function fileStateKey(
  repo: string,
  ref: string,
  kind: string,
  path = "",
) {
  return JSON.stringify([repo, ref, kind, path]);
}
export function useFileState<T>(key: string, initial: T) {
  const [value, setValue] = useState(initial);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const current = useRef(initial);
  const changed = useRef(false);
  useEffect(() => {
    let live = true;
    changed.current = false;
    current.current = initial;
    setValue(initial);
    void db.values
      .get(key)
      .then((row) => {
        if (live && !changed.current && row) {
          current.current = row.value as T;
          setValue(current.current);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (live) setHydratedKey(key);
      });
    return () => {
      live = false;
    };
    // Initial value is a mount-time fallback; key defines the scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = useCallback(
    (action: SetStateAction<T>) => {
      changed.current = true;
      const next =
        typeof action === "function"
          ? (action as (old: T) => T)(current.current)
          : action;
      current.current = next;
      setValue(next);
      void db.values.put({ key, value: next }).catch(() => {});
    },
    [key],
  );
  return [value, update, hydratedKey === key] as const;
}
export async function readScroll(key: string) {
  const row = await db.values.get(key).catch(() => undefined);
  return typeof row?.value === "number" ? row.value : 0;
}
export function saveScroll(key: string, value: number) {
  void db.values.put({ key, value }).catch(() => {});
}
