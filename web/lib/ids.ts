/** Random lowercase hex, for client-only keys (React list keys, run ids). Real ids come from the API. */
export function hex(len: number) {
  let s = "";
  for (let i = 0; i < len; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
  return s;
}
