export type Osc52Result =
  | { readonly kind: "write"; readonly text: string }
  | { readonly kind: "read" | "oversize" | "invalid" };

const MAX_BASE64_LENGTH = 1_000_000;

export function decodeOsc52(data: string): Osc52Result {
  const separator = data.indexOf(";");
  if (separator < 0) return { kind: "invalid" };
  const payload = data.slice(separator + 1);
  if (payload === "?") return { kind: "read" };
  if (payload.length > MAX_BASE64_LENGTH) return { kind: "oversize" };
  try {
    const bytes = Uint8Array.from(atob(payload), (character) => character.charCodeAt(0));
    return { kind: "write", text: new TextDecoder().decode(bytes) };
  } catch {
    return { kind: "invalid" };
  }
}
