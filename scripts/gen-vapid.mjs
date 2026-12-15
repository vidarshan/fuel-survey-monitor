// Generates a VAPID key pair for push notifications.
// Private JWK -> .vapid-private.json (gitignored; upload with `wrangler secret put VAPID_PRIVATE_JWK`).
// Public key -> VAPID_PUBLIC_KEY in wrangler.toml and worker/wrangler.toml.
import { generateKeyPairSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pub = publicKey.export({ format: "jwk" });
const pubRaw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]).toString("base64url");
writeFileSync(".vapid-private.json", JSON.stringify(privateKey.export({ format: "jwk" })));
for (const f of ["wrangler.toml", "worker/wrangler.toml"]) {
  let t = readFileSync(f, "utf8");
  const line = `VAPID_PUBLIC_KEY = "${pubRaw}"`;
  if (/VAPID_PUBLIC_KEY\s*=/.test(t)) t = t.replace(/VAPID_PUBLIC_KEY\s*=\s*"[^"]*"/, line);
  else if (/^\[vars\]/m.test(t)) t = t.replace(/^\[vars\]\s*$/m, `[vars]\n${line}`); // never add a second [vars] table
  else t += `\n[vars]\n${line}\n`;
  writeFileSync(f, t);
}
console.log("Public key:", pubRaw, "\nPrivate key saved to .vapid-private.json (do not commit).");
