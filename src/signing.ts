const encoder = new TextEncoder();

const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[\w-]{43}$/.test(text)) return null;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function importKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new Error("SIGNING_SECRET must be set to at least 32 characters");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

/** `purpose` keeps a signature made for one thing from being accepted for another. */
export async function sign(secret: string, purpose: string, value: string): Promise<string> {
  return toBase64Url(await crypto.subtle.sign("HMAC", await importKey(secret), encoder.encode(`${purpose}\n${value}`)));
}

export async function verify(secret: string, purpose: string, value: string, signature: string): Promise<boolean> {
  const bytes = fromBase64Url(signature);
  if (!bytes) return false;
  return crypto.subtle.verify("HMAC", await importKey(secret), bytes, encoder.encode(`${purpose}\n${value}`));
}
