import { useUiStore } from "../app/uiStore";

export function Notice() {
  const notice = useUiStore((s) => s.notice);

  if (!notice) return null;
  return <div className="notice">{notice}</div>;
}
