// oxlint-disable effecttsgo/node-builtin-import -- Electron desktop OAuth requires a loopback listener and profile storage.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Electron from "electron";

import * as NodeOS from "node:os";

import * as Schema from "effect/Schema";
export class DriveError extends Schema.TaggedError<DriveError>()("DriveError", {
  message: Schema.String,
}) {
  static fromMessage(message: string) {
    return new DriveError({ message });
  }
}
const scope = "https://www.googleapis.com/auth/drive";
type Client = { client_id: string; client_secret: string };
type Session = Client & { refresh_token: string; account: string; email: string };
const location = () => NodePath.join(Electron.app.getPath("userData"), "m3-drive.bin");
let session: Session | null | undefined;
let needsSignIn = false;
let access = { token: "", expires: 0 };
export async function currentDrive() {
  if (session !== undefined) return session;
  const bytes = await NodeFSP.readFile(location()).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!bytes) return (session = null);
  try {
    return (session = JSON.parse(Electron.safeStorage.decryptString(bytes)) as Session);
  } catch {
    throw DriveError.fromMessage("Unlock your Mac keychain to reconnect Google Drive.");
  }
}
async function client() {
  const local = NodePath.join(Electron.app.getPath("appData"), "M3 Drive", "desktop-client.json");
  const json = await NodeFSP.readFile(local, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT")
      throw DriveError.fromMessage("M3 cannot read the Google Drive configuration on this Mac.");
    return NodeFSP.readFile(
      NodePath.join(process.resourcesPath, "m3-google-oauth.json"),
      "utf8",
    ).catch(() => null);
  });
  if (!json)
    throw DriveError.fromMessage(
      "Google Drive is not configured on this Mac. You can still use a synced folder.",
    );
  const data = JSON.parse(json).installed as Client | undefined;
  if (!data?.client_secret || !/^[-a-zA-Z0-9]+\.apps\.googleusercontent\.com$/.test(data.client_id))
    throw DriveError.fromMessage("The Google Drive configuration on this Mac is invalid.");
  return { client_id: data.client_id, client_secret: data.client_secret };
}
async function authorize(id: string, verifier: string) {
  const state = NodeCrypto.randomBytes(32).toString("base64url");
  const server = NodeHttp.createServer();
  const result = Promise.withResolvers<string>();
  const timer = AbortSignal.timeout(180000);
  const timeout = () =>
    result.reject(DriveError.fromMessage("Google sign-in timed out. Try again."));
  timer.addEventListener("abort", timeout, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const host = "127.0.0.1:" + address.port;
    const redirect_uri = "http://" + host + "/";
    server.on("request", (req, res) => {
      const params = new URLSearchParams(req.url?.slice(2));
      if (
        req.method !== "GET" ||
        req.headers.host !== host ||
        !req.url?.startsWith("/?") ||
        params.get("state") !== state
      ) {
        res.writeHead(400).end();
        return;
      }
      const code = params.get("code");
      res
        .writeHead(200, {
          "Content-Type": "text/plain",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        })
        .end(
          code
            ? "Return to M3 Code to finish connecting Google Drive."
            : "Sign-in canceled. Return to M3 Code.",
        );
      if (code) result.resolve(code);
      else result.reject(DriveError.fromMessage("Google sign-in was declined."));
    });
    const query = new URLSearchParams({
      state,
      client_id: id,
      redirect_uri,
      response_type: "code",
      access_type: "offline",
      prompt: "select_account consent",
      scope,
      code_challenge_method: "S256",
      code_challenge: NodeCrypto.createHash("sha256").update(verifier).digest("base64url"),
    });
    void Electron.shell
      .openExternal("https://accounts.google.com/o/oauth2/v2/auth?" + query)
      .catch(result.reject);
    return { code: await result.promise, redirect_uri };
  } finally {
    timer.removeEventListener("abort", timeout);
    server.close();
    server.closeIdleConnections();
  }
}
async function exchange(fields: Record<string, string>) {
  const res = await Electron.net.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const failure = (await res.json().catch(() => null)) as { error?: string } | null;
    if (fields.grant_type === "refresh_token" && failure?.error === "invalid_grant")
      needsSignIn = true;
    throw DriveError.fromMessage(
      needsSignIn
        ? "Google sign-in expired. Reconnect Google Drive in Shared with me."
        : "Google could not finish sign-in. Try again.",
    );
  }
  const token = (await res.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
    scope?: string;
  };
  if (!token.access_token) throw DriveError.fromMessage("Unexpected Google Drive permission.");
  if (token.scope && !token.scope.split(/\s+/).includes(scope)) {
    needsSignIn = true;
    throw DriveError.fromMessage(
      "Google Drive sharing permissions were updated. Click Reconnect Google Drive once to see shared folders.",
    );
  }
  access = {
    token: token.access_token,
    expires: performance.now() + 1000 * token.expires_in - 60000,
  };
  return token.refresh_token;
}
export async function driveFetch(path: string, init: RequestInit = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (access.expires <= performance.now()) {
      if (needsSignIn)
        throw DriveError.fromMessage(
          "Google sign-in expired. Reconnect Google Drive in Shared with me.",
        );
      const saved = await currentDrive();
      if (!saved) throw DriveError.fromMessage("Connect Google Drive first.");
      const { client_id, client_secret, refresh_token } = saved;
      await exchange({ client_id, client_secret, refresh_token, grant_type: "refresh_token" });
    }
    const response = await Electron.net.fetch("https://www.googleapis.com" + path, {
      ...init,
      headers: { ...init.headers, Authorization: "Bearer " + access.token },
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(45000),
    });
    if (response.ok) return response;
    if (response.status !== 401)
      throw DriveError.fromMessage(
        "Google Drive request failed (" +
          response.status +
          "). Check Drive API access and sharing permissions.",
      );
    access.expires = 0;
  }
  throw DriveError.fromMessage("Please reconnect Google Drive.");
}
export async function connectDrive() {
  const prior = await currentDrive();
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Only allow Keychain-backed storage in this native Mac adapter.
  if (NodeOS.platform() !== "darwin" || !Electron.safeStorage.isEncryptionAvailable())
    throw DriveError.fromMessage("Google Drive requires macOS Keychain access.");
  const app = prior
    ? { client_id: prior.client_id, client_secret: prior.client_secret }
    : await client();
  const code_verifier = NodeCrypto.randomBytes(48).toString("base64url");
  const grant = await authorize(app.client_id, code_verifier);
  const previousAccess = access;
  try {
    const refresh_token = await exchange({
      ...app,
      ...grant,
      code_verifier,
      grant_type: "authorization_code",
    });
    if (!refresh_token) throw DriveError.fromMessage("Google did not grant offline access.");
    const { user } = (await (
      await driveFetch("/drive/v3/about?fields=user(permissionId,emailAddress)")
    ).json()) as { user: { permissionId: string; emailAddress: string } };
    if (!user.permissionId) throw new Error();
    if (prior && prior.account !== user.permissionId)
      throw DriveError.fromMessage(
        "Choose the same Google account to reconnect. Your previous connection is unchanged.",
      );
    const saved = { ...app, refresh_token, account: user.permissionId, email: user.emailAddress };
    const tmp = location() + "." + NodeCrypto.randomUUID();
    await NodeFSP.writeFile(tmp, Electron.safeStorage.encryptString(JSON.stringify(saved)), {
      mode: 0o600,
      flag: "wx",
    });
    await NodeFSP.rename(tmp, location());
    session = saved;
    needsSignIn = false;
  } catch (error) {
    access = previousAccess;
    throw error;
  }
}
export async function disconnectDrive() {
  const saved = await currentDrive();
  await NodeFSP.rm(location(), { force: true });
  session = null;
  needsSignIn = false;
  access = { expires: 0, token: "" };
  if (!saved) return true;
  return Electron.net
    .fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      body: new URLSearchParams({ token: saved.refresh_token }),
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(8000),
    })
    .then(
      (r) => r.ok,
      () => false,
    );
}
